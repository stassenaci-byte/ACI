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

export interface CognitiveChatOptions extends RoutedInferenceOptions {
  sourceCount?: number;
  retrievedMemoryCount?: number;
}

export type CognitiveChatResult = RoutedInferenceResult & {
  qualityEvaluation: ReturnType<typeof evaluateResponseQuality>;
};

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
          result: await executeRoutedInference(env, request, {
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
      // Persist only execution metadata: never include prompts, generated text, provider
      // payloads, or raw engine errors in the long-lived audit trail.
      try {
        await appendAuditEvent(env.DB, {
          ownerId: options.ownerId,
          eventType: "cognitive_execution_checkpoint",
          actor: "engine",
          entityType: "cognitive_goal",
          entityId: goal.id,
          severity:
            checkpoint.status === "failed" ||
            checkpoint.status === "blocked" ||
            checkpoint.status === "cancelled"
              ? "warning"
              : "info",
          summary: `Cognitive chat execution checkpoint: ${checkpoint.status}.`,
          metadata: toCognitiveCheckpointAuditMetadata(checkpoint),
        });
      } catch {
        // Observability must not make otherwise-valid chat unavailable.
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
