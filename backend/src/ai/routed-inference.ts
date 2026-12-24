import type { Env } from "../env.js";
import { listProviderDescriptors, resolveInferenceProvider } from "./provider-registry.js";
import {
  recordProviderFailure,
  recordProviderSuccess,
  selectRouteForTask,
  type RoutingTaskType,
} from "./model-router.js";
import { ProviderError, type InferenceRequest } from "./provider.js";

export interface RoutedInferenceResult {
  response: Awaited<ReturnType<ReturnType<typeof resolveInferenceProvider>["generate"]>>;
  routing: {
    selected_provider: string;
    fallback_used: boolean;
    reason: string;
  };
}

/**
 * Selects only configured, capability-compatible providers. A failed provider is
 * recorded for cooldown-based routing on the next attempt; this function never
 * silently bypasses the caller's queue policy.
 */
export async function executeRoutedInference(
  env: Env,
  request: InferenceRequest,
  options: {
    ownerId: string;
    promptText: string;
    taskType: RoutingTaskType;
    queueOnOutage: boolean;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  }
): Promise<RoutedInferenceResult> {
  const decision = selectRouteForTask({
    taskType: options.taskType,
    requiresMultimodal: request.messages.some((message) =>
      message.parts.some((part) => part.type === "inline_binary")
    ),
    requiresJson: request.responseMimeType === "application/json",
    preferLowCost: true,
    availableProviders: listProviderDescriptors(env),
    nowMs: options.nowMs,
  });

  if (!decision.selected_provider) {
    if (options.queueOnOutage) {
      throw new ProviderError(503, "AI_NOT_CONFIGURED", decision.queued_reason ?? decision.reason, { retryable: true });
    }
    throw new ProviderError(503, "AI_NOT_CONFIGURED", decision.queued_reason ?? decision.reason, { retryable: true });
  }

  const provider = resolveInferenceProvider(env, decision.selected_provider);
  try {
    const response = await provider.generate(
      { ...request, model: decision.selected_model ?? request.model },
      { fetchImpl: options.fetchImpl }
    );
    recordProviderSuccess(provider.name);
    return {
      response,
      routing: {
        selected_provider: provider.name,
        fallback_used: provider.name !== "gemini",
        reason: decision.reason,
      },
    };
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : "AI_UPSTREAM_ERROR";
    recordProviderFailure(provider.name, code, { nowMs: options.nowMs });
    throw error;
  }
}
