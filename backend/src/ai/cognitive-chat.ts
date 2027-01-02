import type { Env } from "../env.js";
import type { InferenceRequest } from "./provider.js";
import {
  executeCognitivePlan,
  type CognitiveGoal,
  type CognitiveEngine,
  type CognitiveExecutionReport,
} from "./cognitive-core.js";
import {
  executeRoutedInference,
  type RoutedInferenceOptions,
  type RoutedInferenceResult,
} from "./routed-inference.js";
import { evaluateResponseQuality } from "./self-evaluator.js";
import { appendAuditEvent } from "../db/improvements.js";
import { getToolDetail, recordExecutionAudit, sanitizeForAudit } from "../db/composio.js";
import { assessComposioSessionToolCall } from "./composio-session-policy.js";
import type { ComposioSdkSession } from "../integrations/composio-sdk.js";


/** Allowlisted checkpoint fields; response text and raw engine payloads never enter audit metadata. */
export function toCognitiveCheckpointAuditMetadata(checkpoint: CognitiveExecutionReport) {
  return {
    schema_version: 1,
    goal_id: checkpoint.goalId,
    status: checkpoint.status,
    completed_step_ids: checkpoint.completedStepIds,
    steps: checkpoint.evidence.map((item) => ({
      step_id: item.stepId,
      engine_id: item.engineId,
      engine_version: item.engineVersion,
      status: item.status,
    })),
  };
}

export interface CognitiveChatOptions extends RoutedInferenceOptions {
  sourceCount?: number;
  retrievedMemoryCount?: number;
  composioSession?: ComposioSdkSession;
}

export type CognitiveChatResult = RoutedInferenceResult & {
  qualityEvaluation: ReturnType<typeof evaluateResponseQuality>;
};

/** Pure pre-delivery quality and secret-echo check used by the Cognitive Core evaluator engine. */
export function evaluateCognitiveChatOutput(input: {
  prompt: string;
  reply: string;
  finishReason?: string | null;
  sourceCount: number;
  retrievedMemoryCount: number;
}): ReturnType<typeof evaluateResponseQuality> {
  return evaluateResponseQuality(input);
}

/**
 * Runs provider inference and response-quality evaluation as two dependent specialist
 * engines. The persisted evaluator in the route still records the final turn and any
 * owner-review proposal; this preflight runs before the response can be delivered.
 */
async function executeComposioSessionCall(
  env: Env,
  ownerId: string,
  session: ComposioSdkSession,
  call: { name: string; args: Record<string, unknown> }
): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const policy = await assessComposioSessionToolCall(
    call.name,
    call.args,
    (slug) => getToolDetail(env.DB, slug)
  );
  const toolSlug = call.name.trim().toUpperCase();
  const riskLevel = policy.riskLevel;
  const toolkitSlug = policy.toolkitSlug;
  const requestSummary = { arguments: sanitizeForAudit(call.args, env.COMPOSIO_API_KEY) };

  if (!policy.allowed) {
    await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug,
      toolkitSlug,
      riskLevel,
      approvalRequired: true,
      approvalGranted: false,
      status: call.name === "COMPOSIO_MANAGE_CONNECTIONS" ? "blocked_auth" : "blocked_approval",
      requestSummary,
      errorCode: "OWNER_APPROVAL_REQUIRED",
      errorMessage: policy.reason,
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    }).catch(() => undefined);
    return { result_type: "blocked", error: policy.reason, approval_required: true };
  }

  try {
    const result = await session.execute(call.name, call.args);
    const succeeded = result.resultType === "completed";
    const safeData = sanitizeForAudit(result.data, env.COMPOSIO_API_KEY);
    const safeError = typeof result.error === "string"
      ? String(sanitizeForAudit(result.error, env.COMPOSIO_API_KEY))
      : null;
    await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug,
      toolkitSlug,
      riskLevel,
      approvalRequired: false,
      approvalGranted: false,
      status: succeeded ? "ok" : result.resultType === "blocked" ? "blocked_approval" : "error",
      requestSummary,
      responseSummary: { result_type: result.resultType, log_id: result.logId ?? null, data: safeData },
      errorCode: succeeded ? null : "COMPOSIO_SESSION_EXECUTION_FAILED",
      errorMessage: safeError,
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    }).catch(() => undefined);

    const serialized = JSON.stringify(safeData ?? null);
    const boundedData = serialized.length > 12_000
      ? { preview: serialized.slice(0, 12_000), truncated: true }
      : safeData;
    return {
      result_type: result.resultType,
      data: boundedData as Record<string, unknown>,
      error: safeError,
      log_id: result.logId ?? null,
    };
  } catch (error) {
    const message = String(sanitizeForAudit(
      error instanceof Error ? error.message : String(error),
      env.COMPOSIO_API_KEY
    ));
    await recordExecutionAudit(env.DB, {
      ownerId,
      toolSlug,
      toolkitSlug,
      riskLevel,
      approvalRequired: false,
      approvalGranted: false,
      status: "error",
      requestSummary,
      errorCode: "COMPOSIO_SESSION_EXECUTION_FAILED",
      errorMessage: message,
      durationMs: Date.now() - startedAt,
      apiKeyForRedaction: env.COMPOSIO_API_KEY,
    }).catch(() => undefined);
    return { result_type: "failed", error: message };
  }
}

async function executeInferenceWithComposioSession(
  env: Env,
  request: InferenceRequest,
  options: CognitiveChatOptions
): Promise<RoutedInferenceResult> {
  const messages = [...request.messages];
  const maxToolRounds = 5;

  for (let round = 0; round <= maxToolRounds; round++) {
    const result = await executeRoutedInference(
      env,
      { ...request, messages },
      {
        ...options,
        requireFunctionCalling: Boolean(options.composioSession),
      }
    );
    const calls = result.response.toolCalls ?? [];
    if (calls.length === 0) return result;
    if (!options.composioSession) {
      throw new Error("Gemini requested Composio tools but no authenticated Composio session is available.");
    }
    if (round === maxToolRounds) {
      throw new Error("Composio tool loop reached its five-round safety limit; no further actions were executed.");
    }

    const modelParts = [
      ...(result.response.text.trim() ? [{ type: "text" as const, text: result.response.text }] : []),
      ...calls.map((call) => ({
        type: "function_call" as const,
        name: call.name,
        args: call.args,
        thoughtSignature: call.thoughtSignature,
      })),
    ];
    messages.push({ role: "model", parts: modelParts });

    for (const call of calls) {
      const response = await executeComposioSessionCall(
        env,
        options.ownerId,
        options.composioSession,
        call
      );
      messages.push({
        role: "user",
        parts: [{
          type: "function_response",
          name: call.name,
          response,
        }],
      });
    }
  }

  throw new Error("Composio tool loop terminated without a final model response.");
}

export async function executeCognitiveChatTurn(
  env: Env,
  request: InferenceRequest,
  options: CognitiveChatOptions
): Promise<CognitiveChatResult> {
  const now = new Date().toISOString();
  const goal: CognitiveGoal = {
    id: crypto.randomUUID(),
    ownerId: options.ownerId,
    objective: options.promptText.slice(0, 2_000),
    constraints: [
      "Respect owner authorization and configured provider budgets.",
      "Use existing provider failover and outage policy.",
      "Do not claim external actions that were not verified.",
      "Evaluate generated output for quality and credential-like secret leakage before delivery.",
    ],
    createdAt: now,
  };
  type InferenceOutcome =
    | { ok: true; result: RoutedInferenceResult }
    | { ok: false; error: unknown };
  type EvaluationOutcome =
    | { ok: true; result: RoutedInferenceResult; evaluation: ReturnType<typeof evaluateResponseQuality> }
    | { ok: false; error: unknown };

  const routerEngine: CognitiveEngine<InferenceOutcome> = {
    descriptor: {
      id: "inference.router",
      version: "1.1.0",
      capabilities: ["text-inference", "provider-selection", "provider-failover"],
      status: "ready",
    },
    execute: async (_input, context) => {
      try {
        return {
          ok: true,
          result: await executeInferenceWithComposioSession(env, request, {
            ...options,
            ownerId: context.ownerId,
          }),
        };
      } catch (error) {
        return { ok: false, error };
      }
    },
  };

  const evaluatorEngine: CognitiveEngine<EvaluationOutcome> = {
    descriptor: {
      id: "response.quality",
      version: "1.0.0",
      capabilities: ["response-quality-scoring", "secret-echo-detection", "evidence-coverage"],
      status: "ready",
    },
    execute: async (_input, context) => {
      const inference = context.dependencyOutputs.inference as InferenceOutcome | undefined;
      if (!inference) throw new Error("Response evaluator did not receive inference output.");
      if (!inference.ok) return inference;
      return {
        ok: true,
        result: inference.result,
        evaluation: evaluateCognitiveChatOutput({
          prompt: options.promptText,
          reply: inference.result.response.text,
          finishReason: inference.result.response.finishReason,
          sourceCount: options.sourceCount ?? 0,
          retrievedMemoryCount: options.retrievedMemoryCount ?? 0,
        }),
      };
    },
  };

  const report = await executeCognitivePlan({
    schemaVersion: 1,
    goal,
    createdAt: now,
    steps: [
      {
        id: "inference",
        engineId: routerEngine.descriptor.id,
        input: { promptLength: options.promptText.length },
      },
      {
        id: "quality",
        engineId: evaluatorEngine.descriptor.id,
        input: {},
        dependsOn: ["inference"],
      },
    ],
  }, [routerEngine, evaluatorEngine], {
    signal: options.signal,
    maxSteps: 2,
    onCheckpoint: async (checkpoint) => {
      try {
        await appendAuditEvent(env.DB, {
          ownerId: options.ownerId,
          eventType: "cognitive_execution_checkpoint",
          actor: "engine",
          entityType: "cognitive_goal",
          entityId: goal.id,
          severity: checkpoint.status === "failed" || checkpoint.status === "blocked" || checkpoint.status === "cancelled" ? "warning" : "info",
          summary: `Cognitive chat execution checkpoint: ${checkpoint.status}.`,
          metadata: toCognitiveCheckpointAuditMetadata(checkpoint),
        });
      } catch {
        // Audit observability must not make otherwise-valid chat unavailable.
      }
    },
  });

  if (report.status !== "completed") {
    throw new Error(`Cognitive Core chat execution ended with status: ${report.status}`);
  }
  const outcome = report.outputs.quality as EvaluationOutcome | undefined;
  if (!outcome) throw new Error("Cognitive Core did not produce a quality evaluation outcome.");
  if (!outcome.ok) throw outcome.error;
  if (!outcome.result.response || !outcome.result.routing || !outcome.evaluation) {
    throw new Error("Cognitive Core did not produce a valid evaluated inference result.");
  }
  return { ...outcome.result, qualityEvaluation: outcome.evaluation };
}
