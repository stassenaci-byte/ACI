import assert from "node:assert/strict";
import test from "node:test";
import {
  CognitiveCoreError,
  executeCognitivePlan,
  type CognitiveEngine,
  type CognitivePlan,
} from "../src/ai/cognitive-core.js";

const goal = {
  id: "goal-1", ownerId: "owner-1", objective: "Research and produce a verified artifact",
  constraints: ["zero-cost-first"], createdAt: "2026-12-28T20:00:00.000Z",
};
function plan(steps: CognitivePlan["steps"]): CognitivePlan {
  return { schemaVersion: 1, goal, steps, createdAt: goal.createdAt };
}
function engine(id: string, execute: CognitiveEngine["execute"]): CognitiveEngine {
  return { descriptor: { id, version: "1.0.0", capabilities: [id], status: "ready" }, execute };
}

test("Cognitive Core delegates across engines in dependency order and records provenance", async () => {
  const order: string[] = [];
  const report = await executeCognitivePlan(plan([
    { id: "research", engineId: "research", input: { query: "test" } },
    { id: "create", engineId: "creator", input: { format: "md" }, dependsOn: ["research"] },
  ]), [
    engine("research", async () => { order.push("research"); return { finding: "evidence" }; }),
    engine("creator", async (_input, context) => {
      order.push("creator");
      assert.deepEqual(context.dependencyOutputs.research, { finding: "evidence" });
      return { artifact: "verified.md" };
    }),
  ]);
  assert.deepEqual(order, ["research", "creator"]);
  assert.equal(report.status, "completed");
  assert.deepEqual(report.completedStepIds, ["research", "create"]);
  assert.equal(report.evidence[1]?.engineVersion, "1.0.0");
});

test("Cognitive Core rejects dependency cycles before invoking engines", async () => {
  let invoked = false;
  await assert.rejects(() => executeCognitivePlan(plan([
    { id: "a", engineId: "e", input: {}, dependsOn: ["b"] },
    { id: "b", engineId: "e", input: {}, dependsOn: ["a"] },
  ]), [engine("e", async () => { invoked = true; return null; })]),
  (error: unknown) => error instanceof CognitiveCoreError && error.code === "INVALID_PLAN");
  assert.equal(invoked, false);
});

test("Cognitive Core blocks unavailable engines and approval-gated actions", async () => {
  const blockedEngine = await executeCognitivePlan(plan([
    { id: "x", engineId: "missing", input: {} },
  ]), []);
  assert.equal(blockedEngine.status, "blocked");

  const protectedPlan = await executeCognitivePlan(plan([
    { id: "publish", engineId: "publisher", input: {}, requiresOwnerApproval: true },
  ]), [engine("publisher", async () => "published")]);
  assert.equal(protectedPlan.status, "blocked");
  assert.match(protectedPlan.evidence[0]?.error ?? "", /approval/i);
});

test("Cognitive Core enforces step limits and cancellation", async () => {
  await assert.rejects(() => executeCognitivePlan(plan([
    { id: "a", engineId: "e", input: {} },
    { id: "b", engineId: "e", input: {} },
  ]), [engine("e", async () => null)], { maxSteps: 1 }),
  (error: unknown) => error instanceof CognitiveCoreError && error.code === "STEP_LIMIT_EXCEEDED");

  const controller = new AbortController();
  controller.abort();
  const cancelled = await executeCognitivePlan(plan([
    { id: "a", engineId: "e", input: {} },
  ]), [engine("e", async () => "never")], { signal: controller.signal });
  assert.equal(cancelled.status, "cancelled");
});


test("Cognitive Core persists a terminal completed checkpoint after the final step", async () => {
  const checkpoints: string[] = [];
  const report = await executeCognitivePlan(plan([
    { id: "finish", engineId: "e", input: {} },
  ]), [engine("e", async () => "done")], {
    onCheckpoint: (checkpoint) => { checkpoints.push(checkpoint.status); },
  });
  assert.equal(report.status, "completed");
  assert.deepEqual(checkpoints, ["running", "completed"]);
});


test("Cognitive Core persists cancellation detected between steps", async () => {
  const controller = new AbortController();
  const checkpoints: string[] = [];
  const report = await executeCognitivePlan(plan([
    { id: "first", engineId: "e", input: {} },
    { id: "second", engineId: "e", input: {}, dependsOn: ["first"] },
  ]), [engine("e", async () => "first done")], {
    signal: controller.signal,
    onCheckpoint: (checkpoint) => {
      checkpoints.push(checkpoint.status);
      if (checkpoint.status === "running") controller.abort();
    },
  });
  assert.equal(report.status, "cancelled");
  assert.deepEqual(checkpoints, ["running", "cancelled"]);
});


test("Cognitive Core runs independent steps concurrently and waits for the full dependency wave", async () => {
  const events: string[] = [];
  let active = 0;
  let peak = 0;
  const slow = (name: string) => async () => {
    active += 1;
    peak = Math.max(peak, active);
    events.push(`${name}:start`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    events.push(`${name}:end`);
    active -= 1;
    return name;
  };
  const report = await executeCognitivePlan(plan([
    { id: "research-a", engineId: "a", input: {} },
    { id: "research-b", engineId: "b", input: {} },
    { id: "synthesis", engineId: "c", input: {}, dependsOn: ["research-a", "research-b"] },
  ]), [
    engine("a", slow("a")),
    engine("b", slow("b")),
    engine("c", async (_input, context) => {
      assert.equal(context.dependencyOutputs["research-a"], "a");
      assert.equal(context.dependencyOutputs["research-b"], "b");
      events.push("synthesis:start");
      return "combined";
    }),
  ], { maxConcurrency: 2 });

  assert.equal(report.status, "completed");
  assert.equal(peak, 2);
  assert.ok(events.indexOf("a:end") < events.indexOf("synthesis:start"));
  assert.ok(events.indexOf("b:end") < events.indexOf("synthesis:start"));
  assert.equal(report.outputs.synthesis, "combined");
});

test("Cognitive Core respects the concurrency ceiling across ready steps", async () => {
  let active = 0;
  let peak = 0;
  const worker = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    return true;
  };
  const report = await executeCognitivePlan(plan(
    ["a", "b", "c", "d", "e"].map((id) => ({ id, engineId: "worker", input: {} }))
  ), [engine("worker", worker)], { maxConcurrency: 2 });
  assert.equal(report.status, "completed");
  assert.equal(peak, 2);
});

test("Cognitive Core records parallel failures and does not run dependent steps", async () => {
  let dependentRan = false;
  await assert.rejects(() => executeCognitivePlan(plan([
    { id: "good", engineId: "good", input: {} },
    { id: "bad", engineId: "bad", input: {} },
    { id: "dependent", engineId: "dependent", input: {}, dependsOn: ["good", "bad"] },
  ]), [
    engine("good", async () => "ok"),
    engine("bad", async () => { throw new Error("specialist failed"); }),
    engine("dependent", async () => { dependentRan = true; return "should not run"; }),
  ], { maxConcurrency: 2 }), (error: unknown) =>
    error instanceof CognitiveCoreError && error.code === "STEP_FAILED");
  assert.equal(dependentRan, false);
});

test("Cognitive Core preflights approval gates before starting parallel siblings", async () => {
  let siblingRan = false;
  const report = await executeCognitivePlan(plan([
    { id: "ordinary", engineId: "ordinary", input: {} },
    { id: "publish", engineId: "publisher", input: {}, requiresOwnerApproval: true },
  ]), [
    engine("ordinary", async () => { siblingRan = true; return "done"; }),
    engine("publisher", async () => "published"),
  ], { maxConcurrency: 2 });
  assert.equal(report.status, "blocked");
  assert.equal(siblingRan, false);
});


test("Cognitive Core passes through a caller-provided idempotency key", async () => {
  let observed = "";
  const report = await executeCognitivePlan(plan([
    { id: "retryable", engineId: "e", input: {}, idempotencyKey: "project:stable-operation:v1" },
  ]), [engine("e", async (_input, context) => {
    observed = context.idempotencyKey;
    return "done";
  })]);
  assert.equal(report.status, "completed");
  assert.equal(observed, "project:stable-operation:v1");
});

test("Cognitive Core rejects malformed caller-provided idempotency keys", async () => {
  await assert.rejects(() => executeCognitivePlan(plan([
    { id: "bad-key", engineId: "e", input: {}, idempotencyKey: " ".repeat(161) },
  ]), [engine("e", async () => "should not run")]),
  (error: unknown) => error instanceof CognitiveCoreError && error.code === "INVALID_PLAN");
});

test("Cognitive Core enforces AI spending limits and disabled paid OpenAI states", async () => {
  const spendingExceededPlan = plan([
    { id: "expensive", engineId: "openai", input: { prompt: "hello" } },
  ]);
  const reportExceeded = await executeCognitivePlan(spendingExceededPlan, [engine("openai", async () => "response")], {
    spendingSettings: { dailyCostLimitUsd: 0, monthlyCostLimitUsd: 10, openaiPaidEnabled: true },
  } as any);
  assert.equal(reportExceeded.status, "blocked");

  const paidDisabledPlan = plan([
    { id: "paid-openai", engineId: "openai", input: { prompt: "hello" } },
  ]);
  const reportDisabled = await executeCognitivePlan(paidDisabledPlan, [engine("openai", async () => "response")], {
    spendingSettings: { dailyCostLimitUsd: 50, monthlyCostLimitUsd: 100, openaiPaidEnabled: false },
  } as any);
  assert.equal(reportDisabled.status, "blocked");
});
