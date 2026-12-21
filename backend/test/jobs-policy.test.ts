import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRetryDelayMs,
  decideJobFailure,
  isExecutionLeaseExpired,
} from "../src/ai/jobs-policy.js";

test("retry delay grows exponentially and remains within configured bounds", () => {
  const policy = { baseDelayMs: 5_000, maxDelayMs: 20_000, jitterRatio: 0 };
  assert.equal(calculateRetryDelayMs(1, "job-a", policy), 5_000);
  assert.equal(calculateRetryDelayMs(2, "job-a", policy), 10_000);
  assert.equal(calculateRetryDelayMs(3, "job-a", policy), 20_000);
  assert.equal(calculateRetryDelayMs(8, "job-a", policy), 20_000);
});

test("retry jitter is deterministic for a job and attempt", () => {
  const first = calculateRetryDelayMs(3, "stable-job");
  assert.equal(first, calculateRetryDelayMs(3, "stable-job"));
  assert.notEqual(first, calculateRetryDelayMs(3, "another-job"));
});

test("permanent failures are never retried", () => {
  const decision = decideJobFailure({
    attemptCount: 1,
    maxAttempts: 5,
    retryable: false,
    now: 100_000,
    seed: "job",
  });
  assert.equal(decision.retry, false);
  assert.equal(decision.status, "failed_exhausted");
  assert.equal(decision.nextRetryAt, null);
});

test("retryable failures schedule bounded retries until the attempt limit", () => {
  const decision = decideJobFailure({
    attemptCount: 2,
    maxAttempts: 4,
    retryable: true,
    now: 100_000,
    seed: "job",
    policy: { baseDelayMs: 2_000, maxDelayMs: 8_000, jitterRatio: 0 },
  });
  assert.equal(decision.retry, true);
  assert.equal(decision.status, "retry_scheduled");
  assert.equal(decision.nextRetryAt, 104_000);
});

test("maximum attempts prevent further retries", () => {
  const decision = decideJobFailure({
    attemptCount: 3,
    maxAttempts: 3,
    retryable: true,
    now: 100_000,
    seed: "job",
  });
  assert.equal(decision.retry, false);
  assert.equal(decision.nextRetryAt, null);
});

test("expired lease detection is explicit and handles absent leases", () => {
  assert.equal(isExecutionLeaseExpired(10_000, 10_000), true);
  assert.equal(isExecutionLeaseExpired(10_001, 10_000), false);
  assert.equal(isExecutionLeaseExpired(null, 10_000), false);
});
