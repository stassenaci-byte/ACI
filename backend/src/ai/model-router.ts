import type { Env } from "../env.js";
import { listProviderDescriptors, type ProviderDescriptor } from "./provider-registry.js";

export type RoutingTaskType =
  | "fast_qa"
  | "reasoning"
  | "coding"
  | "creative"
  | "document"
  | "multimodal";

export interface ProviderHealthState {
  providerId: string;
  consecutiveFailures: number;
  cooldownUntilMs: number;
  lastErrorCode: string | null;
  lastFailureAtMs: number | null;
}

export interface RouteDecision {
  task_type: RoutingTaskType;
  selected_provider: string | null;
  selected_model: string | null;
  reason: string;
  fallback_chain: Array<{ provider_id: string; model: string | null; status: string }>;
  should_queue: boolean;
  queued_reason: string | null;
  cooldown_providers: Array<{ provider_id: string; retry_after_seconds: number; last_error_code: string | null }>;
}

const DEFAULT_COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 5 * 60_000;

const healthRegistry = new Map<string, ProviderHealthState>();

export function recordProviderSuccess(providerId: string): void {
  const id = providerId.trim().toLowerCase();
  if (!id) return;
  healthRegistry.delete(id);
}

export function recordProviderFailure(
  providerId: string,
  errorCode: string,
  options?: { retryAfterSeconds?: number; nowMs?: number }
): ProviderHealthState {
  const id = providerId.trim().toLowerCase();
  const now = options?.nowMs ?? Date.now();
  const prev = healthRegistry.get(id);
  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;

  const isRetryableOutage =
    errorCode === "AI_RATE_LIMITED" ||
    errorCode === "AI_QUOTA_EXHAUSTED" ||
    errorCode === "AI_UPSTREAM_ERROR" ||
    errorCode === "AI_TIMEOUT";

  let cooldownMs = 0;
  if (isRetryableOutage) {
    if (options?.retryAfterSeconds && options.retryAfterSeconds > 0) {
      cooldownMs = Math.min(MAX_COOLDOWN_MS, options.retryAfterSeconds * 1000);
    } else {
      cooldownMs = Math.min(
        MAX_COOLDOWN_MS,
        DEFAULT_COOLDOWN_MS * Math.pow(2, Math.min(3, consecutiveFailures - 1))
      );
    }
  }

  const next: ProviderHealthState = {
    providerId: id,
    consecutiveFailures,
    cooldownUntilMs: now + cooldownMs,
    lastErrorCode: errorCode,
    lastFailureAtMs: now,
  };
  healthRegistry.set(id, next);
  return next;
}

export function isProviderInCooldown(providerId: string, nowMs = Date.now()): {
  inCooldown: boolean;
  retryAfterSeconds: number;
  lastErrorCode: string | null;
} {
  const id = providerId.trim().toLowerCase();
  const state = healthRegistry.get(id);
  if (!state || state.cooldownUntilMs <= nowMs) {
    return { inCooldown: false, retryAfterSeconds: 0, lastErrorCode: null };
  }
  return {
    inCooldown: true,
    retryAfterSeconds: Math.max(1, Math.ceil((state.cooldownUntilMs - nowMs) / 1000)),
    lastErrorCode: state.lastErrorCode,
  };
}

export function resetProviderHealthRegistry(): void {
  healthRegistry.clear();
}

export function classifyPromptTaskType(
  prompt: string,
  options?: { hasBinaryMedia?: boolean }
): RoutingTaskType {
  if (options?.hasBinaryMedia) return "multimodal";
  const lower = prompt.toLowerCase();
  if (
    /\b(kotlin|typescript|python|sql|refactor|bug|compile|regex|api|endpoint|gradle|compose|code|function|test)\b/.test(
      lower
    )
  ) {
    return "coding";
  }
  if (
    /\b(storyboard|script|poem|book|chapter|story|design|illustration|poster|campaign|song|lyrics)\b/.test(
      lower
    )
  ) {
    return "creative";
  }
  if (
    /\b(summarize|summary|docx|xlsx|pptx|pdf|spreadsheet|report|document|extract|proposal)\b/.test(
      lower
    )
  ) {
    return "document";
  }
  if (
    prompt.length > 350 ||
    /\b(compare|analyze|architecture|trade-?off|prove|plan|strategy|evaluate|diagnose)\b/.test(
      lower
    )
  ) {
    return "reasoning";
  }
  return "fast_qa";
}

function scoreProviderForTask(
  provider: ProviderDescriptor,
  taskType: RoutingTaskType,
  requiresMultimodal: boolean,
  requiresJson: boolean,
  preferLowCost: boolean
): number {
  let score = 0;
  if (provider.configured) score += 100;
  if (preferLowCost && provider.zero_cost_compatible) score += 15;
  if (requiresMultimodal) {
    score += provider.multimodal_supported ? 40 : -200;
  }
  if (requiresJson && provider.structured_output_supported) {
    score += 10;
  }
  // Gemini is the primary configured adapter (streaming, multimodal, structured output, long context)
  if (provider.id === "gemini") {
    score += taskType === "multimodal" || taskType === "document" || taskType === "reasoning" ? 25 : 20;
  }
  // Paid OpenAI API is never silently preferred over zero-cost providers when preferLowCost=true
  if (provider.id === "openai") {
    score += preferLowCost ? -15 : 18;
  }
  // Secondary OpenAI-compatible adapters serve as automatic failover or explicit owner-preferred routes
  if (provider.id === "openai_compatible") {
    score += taskType === "coding" || taskType === "fast_qa" ? 12 : 5;
  }
  // Native Cloudflare Workers AI binding serves as zero-key edge failover
  if (provider.id === "workers_ai") {
    score += taskType === "fast_qa" ? 10 : 4;
  }
  return score;
}

export function selectRouteForTask(input: {
  taskType: RoutingTaskType;
  requiresMultimodal?: boolean;
  requiresJson?: boolean;
  preferLowCost?: boolean;
  allowPaidProviders?: boolean;
  preferredProviderId?: string | null;
  availableProviders: ProviderDescriptor[];
  nowMs?: number;
}): RouteDecision {
  const now = input.nowMs ?? Date.now();
  const requiresMultimodal = Boolean(input.requiresMultimodal || input.taskType === "multimodal");
  const requiresJson = Boolean(input.requiresJson);
  const preferLowCost = input.preferLowCost !== false;
  const preferredId = input.preferredProviderId?.trim().toLowerCase() || null;

  const cooldownProviders: RouteDecision["cooldown_providers"] = [];
  const candidates: Array<{
    provider: ProviderDescriptor;
    score: number;
    eligible: boolean;
    status: string;
  }> = [];

  for (const provider of input.availableProviders) {
    const cooldown = isProviderInCooldown(provider.id, now);
    if (cooldown.inCooldown) {
      cooldownProviders.push({
        provider_id: provider.id,
        retry_after_seconds: cooldown.retryAfterSeconds,
        last_error_code: cooldown.lastErrorCode,
      });
    }

    if (!provider.configured) {
      candidates.push({ provider, score: -1000, eligible: false, status: "not_configured" });
      continue;
    }
    if (
      !provider.zero_cost_compatible &&
      input.allowPaidProviders === false &&
      preferredId !== provider.id
    ) {
      candidates.push({ provider, score: -700, eligible: false, status: "paid_disabled" });
      continue;
    }
    if (requiresMultimodal && !provider.multimodal_supported) {
      candidates.push({ provider, score: -500, eligible: false, status: "unsupported_multimodal" });
      continue;
    }
    if (cooldown.inCooldown) {
      candidates.push({ provider, score: -100, eligible: false, status: `cooldown_${cooldown.retryAfterSeconds}s` });
      continue;
    }

    let score = scoreProviderForTask(provider, input.taskType, requiresMultimodal, requiresJson, preferLowCost);
    if (preferredId && provider.id === preferredId) {
      score += 100;
    }
    candidates.push({ provider, score, eligible: true, status: "ready" });
  }

  candidates.sort((a, b) => b.score - a.score);
  const winner = candidates.find((c) => c.eligible) ?? null;

  const fallbackChain = candidates.map((c) => ({
    provider_id: c.provider.id,
    model: c.provider.default_model,
    status: c.status,
  }));

  if (!winner) {
    const anyConfigured = input.availableProviders.some((p) => p.configured);
    const queuedReason = anyConfigured
      ? cooldownProviders.length > 0
        ? "All eligible AI providers are temporarily in cooldown after rate-limit or upstream failures. Queue task for retry."
        : "No configured AI provider supports the requested capabilities (e.g., multimodal input)."
      : "No AI provider is configured on this deployment. Add GEMINI_API_KEY or OPENAI_COMPATIBLE_BASE_URL.";

    return {
      task_type: input.taskType,
      selected_provider: null,
      selected_model: null,
      reason: queuedReason,
      fallback_chain: fallbackChain,
      should_queue: true,
      queued_reason: queuedReason,
      cooldown_providers: cooldownProviders,
    };
  }

  const reason =
    preferredId && winner.provider.id === preferredId
      ? `Selected owner-preferred provider "${winner.provider.id}" for ${input.taskType}.`
      : cooldownProviders.length > 0
        ? `Routed ${input.taskType} to healthy fallback "${winner.provider.id}" while other provider(s) cool down.`
        : `Selected highest-scoring ready provider "${winner.provider.id}" for ${input.taskType}.`;

  return {
    task_type: input.taskType,
    selected_provider: winner.provider.id,
    selected_model: winner.provider.default_model,
    reason,
    fallback_chain: fallbackChain,
    should_queue: false,
    queued_reason: null,
    cooldown_providers: cooldownProviders,
  };
}

export function buildRouterSummary(env: Env, nowMs = Date.now()) {
  const providers = listProviderDescriptors(env);
  const defaultRoute = selectRouteForTask({
    taskType: "fast_qa",
    availableProviders: providers,
    nowMs,
  });
  return {
    strategy: "capability_with_cooldown_fallback",
    configured_count: providers.filter((p) => p.configured).length,
    default_provider: defaultRoute.selected_provider,
    default_model: defaultRoute.selected_model,
    cooldown_providers: defaultRoute.cooldown_providers,
    supported_task_types: [
      "fast_qa",
      "reasoning",
      "coding",
      "creative",
      "document",
      "multimodal",
    ] satisfies RoutingTaskType[],
  };
}

export type PromptComplexity = "simple" | "moderate" | "complex";

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  // Standard conservative approximation (~4 chars per token for English/code).
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimatePromptComplexity(prompt: string): PromptComplexity {
  const lower = prompt.toLowerCase();
  const tokens = estimateTokenCount(prompt);
  const complexHits =
    (lower.match(/\b(architecture|circular|migration|security|audit|concurrency|race|refactor|root cause|distributed|multi-file|benchmark|protocol|compiler)\b/g) ?? []).length;
  if (tokens > 600 || complexHits >= 2) return "complex";
  if (tokens > 120 || complexHits === 1 || /\b(function|test|route|schema|patch|error|debug|design)\b/.test(lower)) {
    return "moderate";
  }
  return "simple";
}

export interface ModelOutputValidationResult {
  valid: boolean;
  issues: string[];
  estimated_tokens: number;
}

export function validateModelOutput(
  output: string,
  options: { expectJson?: boolean; minLength?: number; extraSecrets?: string[] } = {}
): ModelOutputValidationResult {
  const issues: string[] = [];
  const trimmed = (output ?? "").trim();
  const minLength = options.minLength ?? 1;

  if (trimmed.length < minLength) {
    issues.push("Model output is empty or shorter than required minimum length.");
  }

  if (options.expectJson && trimmed.length > 0) {
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      JSON.parse(cleaned);
    } catch {
      issues.push("Expected valid JSON output but JSON.parse failed.");
    }
  }

  const secretRe = /\b(?:AIza[0-9A-Za-z_-]{35}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{22,}|AKIA[0-9A-Z]{16})\b/;
  if (secretRe.test(trimmed)) {
    issues.push("Model output contains a credential-like secret pattern.");
  }
  for (const s of options.extraSecrets ?? []) {
    if (s && s.length >= 6 && trimmed.includes(s)) {
      issues.push("Model output leaked a configured secret value.");
      break;
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    estimated_tokens: estimateTokenCount(trimmed),
  };
}

