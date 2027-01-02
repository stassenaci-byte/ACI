import type { Env } from "../env.js";
import { createTask } from "../db/tasks.js";
import {
  assertOpenAiBudgetAllowed,
  recordAiUsageEvent,
  type VisionDetailLevel,
} from "../db/ai-usage.js";
import {
  classifyPromptTaskType,
  recordProviderFailure,
  recordProviderSuccess,
  selectRouteForTask,
  type RouteDecision,
  type RoutingTaskType,
} from "./model-router.js";
import {
  listProviderDescriptors,
  resolveInferenceProvider,
} from "./provider-registry.js";
import {
  ProviderError,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
} from "./provider.js";

export interface RoutedInferenceMetadata {
  task_type: RoutingTaskType;
  selected_provider: string;
  selected_model: string;
  attempted_providers: Array<{
    provider_id: string;
    model: string | null;
    outcome: "succeeded" | "failed" | "skipped";
    error_code?: string;
    error_message?: string;
  }>;
  fallback_used: boolean;
  reason: string;
}

export interface RoutedInferenceResult {
  response: InferenceResponse;
  routing: RoutedInferenceMetadata;
}

export interface RoutedInferenceOptions {
  ownerId: string;
  promptText: string;
  taskType?: RoutingTaskType;
  requiresMultimodal?: boolean;
  requiresJson?: boolean;
  preferLowCost?: boolean;
  allowPaidProviders?: boolean;
  preferredProviderId?: string | null;
  imageDetail?: VisionDetailLevel | null;
  operation?: "chat" | "vision" | "image_analyze";
  queueOnOutage?: boolean;
  nowMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  requireFunctionCalling?: boolean;
}

export class RoutedOutageError extends Error {
  readonly httpStatus = 503;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly decision: RouteDecision;
  readonly attempted: RoutedInferenceMetadata["attempted_providers"];
  readonly queuedTaskId: string | null;

  constructor(input: {
    code: string;
    message: string;
    retryAfterSeconds?: number;
    decision: RouteDecision;
    attempted: RoutedInferenceMetadata["attempted_providers"];
    queuedTaskId: string | null;
  }) {
    super(input.message);
    this.name = "RoutedOutageError";
    this.code = input.code;
    this.retryAfterSeconds = input.retryAfterSeconds;
    this.decision = input.decision;
    this.attempted = input.attempted;
    this.queuedTaskId = input.queuedTaskId;
  }
}

function isFailoverEligibleError(err: unknown): err is ProviderError {
  if (!(err instanceof ProviderError)) return false;
  return (
    err.code === "AI_RATE_LIMITED" ||
    err.code === "AI_QUOTA_EXHAUSTED" ||
    err.code === "AI_UPSTREAM_ERROR" ||
    err.code === "AI_TIMEOUT" ||
    err.code === "AI_NOT_CONFIGURED"
  );
}

function requestHasBinaryMedia(req: InferenceRequest): boolean {
  return req.messages.some((msg) =>
    msg.parts.some((p) => p.type === "inline_binary")
  );
}

async function queuePromptForRetry(
  env: Env,
  ownerId: string,
  promptText: string,
  taskType: RoutingTaskType,
  reason: string,
  nowMs: number
): Promise<string | null> {
  if (!env.DB || typeof env.DB.prepare !== "function") return null;
  try {
    const task = await createTask(env.DB, {
      ownerId,
      title: `Queued AI Request: ${promptText.slice(0, 60)}`,
      description: promptText.slice(0, 4000),
      taskType: taskType === "coding" || taskType === "document" || taskType === "reasoning"
        ? "research"
        : "general",
      priority: 65,
      requiresApproval: false,
      nextRunAt: nowMs + 60_000,
      maxRetries: 3,
      metadata: {
        queued_from_router: true,
        routing_task_type: taskType,
        outage_reason: reason,
      },
      now: nowMs,
    });
    return task.id;
  } catch {
    return null;
  }
}

export function resolveEffectiveRoutingDecision(
  env: Env,
  req: InferenceRequest,
  options: Omit<RoutedInferenceOptions, "ownerId" | "fetchImpl" | "signal">
): { taskType: RoutingTaskType; decision: RouteDecision } {
  const hasBinary = Boolean(options.requiresMultimodal || requestHasBinaryMedia(req));
  const taskType =
    options.taskType ??
    classifyPromptTaskType(options.promptText, { hasBinaryMedia: hasBinary });
  const requiresJson = Boolean(
    options.requiresJson || req.responseMimeType === "application/json"
  );
  const decision = selectRouteForTask({
    taskType,
    requiresMultimodal: hasBinary,
    requiresJson,
    preferLowCost: options.preferLowCost,
    allowPaidProviders: options.allowPaidProviders,
    preferredProviderId: options.preferredProviderId,
    availableProviders: listProviderDescriptors(env).filter((provider) =>
      !options.requireFunctionCalling || provider.id === "gemini"
    ),
    nowMs: options.nowMs,
  });
  return { taskType, decision };
}

export async function executeRoutedInference(
  env: Env,
  req: InferenceRequest,
  options: RoutedInferenceOptions
): Promise<RoutedInferenceResult> {
  const nowMs = options.nowMs ?? Date.now();
  const { taskType, decision } = resolveEffectiveRoutingDecision(env, req, options);
  const descriptors = listProviderDescriptors(env);
  const descriptorMap = new Map(descriptors.map((d) => [d.id, d]));

  const attempted: RoutedInferenceMetadata["attempted_providers"] = [];
  let candidateEntries = decision.fallback_chain.filter((c) => c.status === "ready");

  // If no provider is "ready" solely because the only configured/capable provider is in
  // cooldown and the caller did not ask to queue, retry it directly so transient errors
  // never lock out a single-provider deployment.
  if (candidateEntries.length === 0 && !options.queueOnOutage) {
    const cooldownEligible = decision.fallback_chain.filter((c) =>
      c.status.startsWith("cooldown_")
    );
    if (cooldownEligible.length > 0) {
      candidateEntries = cooldownEligible;
    }
  }

  if (candidateEntries.length === 0) {
    const anyConfigured = descriptors.some((d) => d.configured);
    const queuedTaskId = options.queueOnOutage
      ? await queuePromptForRetry(
          env,
          options.ownerId,
          options.promptText,
          taskType,
          decision.queued_reason ?? decision.reason,
          nowMs
        )
      : null;

    throw new RoutedOutageError({
      code: anyConfigured ? "AI_RATE_LIMITED" : "AI_NOT_CONFIGURED",
      message: queuedTaskId
        ? `${decision.queued_reason ?? decision.reason} Queued as task ${queuedTaskId}.`
        : decision.queued_reason ?? decision.reason,
      retryAfterSeconds: decision.cooldown_providers[0]?.retry_after_seconds,
      decision,
      attempted,
      queuedTaskId,
    });
  }

  let lastError: unknown = null;
  for (let i = 0; i < candidateEntries.length; i++) {
    const entry = candidateEntries[i];
    if (!entry) continue;
    const descriptor = descriptorMap.get(entry.provider_id);
    const normalizedPreferred = options.preferredProviderId?.trim().toLowerCase() || null;
    const canUseRequestedModel =
      Boolean(req.model?.trim()) &&
      (normalizedPreferred
        ? entry.provider_id === normalizedPreferred
        : i === 0);
    const effectiveModel = canUseRequestedModel
      ? req.model!.trim()
      : descriptor?.default_model ?? entry.model ?? "";

    const provider = resolveInferenceProvider(env, entry.provider_id);
    const attemptReq: InferenceRequest = {
      ...req,
      model: effectiveModel,
    };

    try {
      if (
        entry.provider_id === "openai" &&
        env.DB &&
        typeof env.DB.prepare === "function" &&
        options.ownerId
      ) {
        await assertOpenAiBudgetAllowed(env.DB, options.ownerId, env, nowMs);
      }

      const response = await provider.generate(attemptReq, {
        fetchImpl: options.fetchImpl,
        signal: options.signal,
      });
      recordProviderSuccess(response.provider);
      if (env.DB && typeof env.DB.prepare === "function" && options.ownerId) {
        await recordAiUsageEvent(env.DB, {
          ownerId: options.ownerId,
          provider: response.provider,
          model: response.model,
          operation: options.operation ?? "chat",
          promptTokens: response.usage.promptTokens,
          completionTokens: response.usage.candidatesTokens,
          totalTokens: response.usage.totalTokens,
          imageDetail: options.imageDetail ?? null,
          status: "ok",
          latencyMs: response.latencyMs,
          nowMs,
        }).catch(() => undefined);
      }
      attempted.push({
        provider_id: entry.provider_id,
        model: response.model,
        outcome: "succeeded",
      });

      const fallbackUsed = i > 0 || decision.cooldown_providers.length > 0;
      return {
        response,
        routing: {
          task_type: taskType,
          selected_provider: response.provider,
          selected_model: response.model,
          attempted_providers: attempted,
          fallback_used: fallbackUsed,
          reason:
            i > 0
              ? `Failover succeeded on "${response.provider}" (${response.model}) after ${i} prior failure(s).`
              : decision.reason,
        },
      };
    } catch (err) {
      lastError = err;
      const errorCode = err instanceof ProviderError ? err.code : "AI_UPSTREAM_ERROR";
      const errorMessage = err instanceof Error ? err.message : "Provider request failed";
      const retryAfterSeconds =
        err instanceof ProviderError ? err.options?.retryAfterSeconds : undefined;

      const isBudgetBlock =
        errorCode === "AI_PAID_USAGE_DISABLED" || errorCode === "AI_SPENDING_LIMIT_REACHED";

      if (
        err instanceof ProviderError &&
        err.code !== "AI_NOT_CONFIGURED" &&
        !isBudgetBlock
      ) {
        recordProviderFailure(entry.provider_id, err.code, {
          retryAfterSeconds,
          nowMs,
        });
      }

      if (
        !isBudgetBlock &&
        env.DB &&
        typeof env.DB.prepare === "function" &&
        options.ownerId
      ) {
        await recordAiUsageEvent(env.DB, {
          ownerId: options.ownerId,
          provider: entry.provider_id,
          model: effectiveModel || "unknown",
          operation: options.operation ?? "chat",
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          imageDetail: options.imageDetail ?? null,
          status: "error",
          errorCode,
          latencyMs: 0,
          nowMs,
        }).catch(() => undefined);
      }

      attempted.push({
        provider_id: entry.provider_id,
        model: effectiveModel || null,
        outcome: isBudgetBlock ? "skipped" : "failed",
        error_code: errorCode,
        error_message: errorMessage.slice(0, 240),
      });

      const canFailoverFromBudget =
        isBudgetBlock &&
        options.preferredProviderId?.trim().toLowerCase() !== entry.provider_id;
      if (!isFailoverEligibleError(err) && !canFailoverFromBudget) {
        throw err;
      }
    }
  }

  const lastProviderErr = lastError instanceof ProviderError ? lastError : null;
  if (lastProviderErr && !options.queueOnOutage) {
    throw lastProviderErr;
  }

  const outageMessage = lastProviderErr
    ? `All ready AI providers failed (${attempted.map((a) => `${a.provider_id}:${a.error_code}`).join(", ")}). Last error: ${lastProviderErr.message}`
    : "All ready AI providers failed during routed inference.";

  const queuedTaskId = options.queueOnOutage
    ? await queuePromptForRetry(
        env,
        options.ownerId,
        options.promptText,
        taskType,
        outageMessage,
        nowMs
      )
    : null;

  throw new RoutedOutageError({
    code: lastProviderErr?.code ?? "AI_UPSTREAM_ERROR",
    message: queuedTaskId ? `${outageMessage} Queued as task ${queuedTaskId}.` : outageMessage,
    retryAfterSeconds: lastProviderErr?.options?.retryAfterSeconds,
    decision,
    attempted,
    queuedTaskId,
  });
}

export interface PreparedRoutedStream {
  providerId: string;
  model: string;
  routing: RoutedInferenceMetadata;
  stream: AsyncGenerator<InferenceStreamEvent>;
}

export async function prepareRoutedStream(
  env: Env,
  req: InferenceRequest,
  options: RoutedInferenceOptions
): Promise<PreparedRoutedStream> {
  const nowMs = options.nowMs ?? Date.now();
  const { taskType, decision } = resolveEffectiveRoutingDecision(env, req, options);
  const descriptors = listProviderDescriptors(env);
  const descriptorMap = new Map(descriptors.map((d) => [d.id, d]));

  let streamingCandidate = decision.fallback_chain.find((c) => {
    if (c.status !== "ready") return false;
    return descriptorMap.get(c.provider_id)?.streaming_supported === true;
  });

  if (!streamingCandidate && !options.queueOnOutage) {
    streamingCandidate = decision.fallback_chain.find((c) => {
      if (!c.status.startsWith("cooldown_")) return false;
      return descriptorMap.get(c.provider_id)?.streaming_supported === true;
    });
  }

  if (!streamingCandidate) {
    const hasConfigured = descriptors.some((d) => d.configured);
    throw new RoutedOutageError({
      code: hasConfigured ? "AI_STREAM_UNSUPPORTED" : "AI_NOT_CONFIGURED",
      message: hasConfigured
        ? "No healthy streaming-capable AI provider is currently available. Retry without streaming to use fallback adapters."
        : decision.queued_reason ?? decision.reason,
      retryAfterSeconds: decision.cooldown_providers[0]?.retry_after_seconds,
      decision,
      attempted: [],
      queuedTaskId: null,
    });
  }

  if (
    streamingCandidate.provider_id === "openai" &&
    env.DB &&
    typeof env.DB.prepare === "function" &&
    options.ownerId
  ) {
    await assertOpenAiBudgetAllowed(env.DB, options.ownerId, env, nowMs);
  }

  const descriptor = descriptorMap.get(streamingCandidate.provider_id);
  const effectiveModel =
    req.model?.trim() &&
    (streamingCandidate.provider_id === "gemini" || streamingCandidate.provider_id === "openai")
      ? req.model.trim()
      : descriptor?.default_model ?? streamingCandidate.model ?? "";

  const provider = resolveInferenceProvider(env, streamingCandidate.provider_id);
  const stream = provider.stream(
    { ...req, model: effectiveModel },
    {
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    }
  );

  return {
    providerId: streamingCandidate.provider_id,
    model: effectiveModel,
    routing: {
      task_type: taskType,
      selected_provider: streamingCandidate.provider_id,
      selected_model: effectiveModel,
      attempted_providers: [],
      fallback_used: decision.cooldown_providers.length > 0,
      reason: decision.reason,
    },
    stream,
  };
}
