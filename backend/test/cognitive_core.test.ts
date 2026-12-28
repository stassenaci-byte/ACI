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
    { id: "second", engineId: "e", input: {} },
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
