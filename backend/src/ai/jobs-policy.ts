export interface RetryPolicy {
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly jitterRatio?: number;
}

export interface RetryDecision {
  readonly retry: boolean;
  readonly status: "retry_scheduled" | "failed_exhausted";
  readonly nextRetryAt: number | null;
  readonly delayMs: number | null;
  readonly reason: string;
}

/** Deterministic exponential backoff with bounded, reproducible jitter. */
export function calculateRetryDelayMs(
  attemptNumber: number,
  seed: string,
  policy: RetryPolicy = {}
): number {
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1) {
    throw new Error("attemptNumber must be a positive integer.");
  }
  const base = Math.max(1_000, policy.baseDelayMs ?? 30_000);
  const maximum = Math.max(base, policy.maxDelayMs ?? 15 * 60_000);
  const jitterRatio = Math.min(0.5, Math.max(0, policy.jitterRatio ?? 0.2));
  const exponential = Math.min(maximum, base * 2 ** Math.min(attemptNumber - 1, 20));
  let hash = 2166136261;
  for (const char of `${seed}:${attemptNumber}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const normalized = (hash >>> 0) / 0xffffffff;
  const jitter = 1 - jitterRatio + normalized * jitterRatio * 2;
  return Math.min(maximum, Math.max(1_000, Math.round(exponential * jitter)));
}

export function decideJobFailure(params: {
  attemptCount: number;
  maxAttempts: number;
  retryable: boolean;
  now: number;
  seed: string;
  policy?: RetryPolicy;
}): RetryDecision {
  if (!Number.isInteger(params.attemptCount) || params.attemptCount < 1) {
    throw new Error("attemptCount must be a positive integer.");
  }
  if (!Number.isInteger(params.maxAttempts) || params.maxAttempts < 1) {
    throw new Error("maxAttempts must be a positive integer.");
  }
  if (!Number.isFinite(params.now)) {
    throw new Error("now must be a finite timestamp.");
  }

  if (!params.retryable) {
    return {
      retry: false,
      status: "failed_exhausted",
      nextRetryAt: null,
      delayMs: null,
      reason: "Failure was classified as permanent.",
    };
  }
  if (params.attemptCount >= params.maxAttempts) {
    return {
      retry: false,
      status: "failed_exhausted",
      nextRetryAt: null,
      delayMs: null,
      reason: "Maximum attempt count reached.",
    };
  }

  const delayMs = calculateRetryDelayMs(params.attemptCount, params.seed, params.policy);
  return {
    retry: true,
    status: "retry_scheduled",
    nextRetryAt: params.now + delayMs,
    delayMs,
    reason: "Transient failure will be retried with bounded exponential backoff.",
  };
}

export function isExecutionLeaseExpired(
  lockedUntil: number | null,
  now: number
): boolean {
  return lockedUntil !== null && Number.isFinite(lockedUntil) && lockedUntil <= now;
}
