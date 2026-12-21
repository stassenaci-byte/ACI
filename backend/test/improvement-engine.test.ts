import assert from "node:assert/strict";
import test from "node:test";
import { buildImprovementPlan } from "../src/ai/improvement-engine.js";
import { listCapabilities } from "../src/ai/capabilities.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("improvement plan prioritizes high-impact capability gaps and remains assessment-only", () => {
  const plan = buildImprovementPlan(listCapabilities());
  assert.equal(plan.mode, "assessment_only");
  assert.ok(plan.tasks.length > 0);
  assert.equal(plan.tasks[0]?.capabilityId, "knowledge_memory");
  assert.equal(plan.tasks[0]?.ownerApprovalRequired, true);
  assert.equal(plan.tasks[0]?.executionAllowed, false);
  assert.equal(plan.safeguards.sourceModificationEnabled, false);
  assert.equal(plan.safeguards.automaticMergeEnabled, false);
  assert.equal(plan.safeguards.productionDeploymentEnabled, false);
  assert.ok(plan.summary.provisionalCoveragePercent >= 0);
  assert.ok(plan.summary.provisionalCoveragePercent <= 100);
});

test("improvement plan is deterministic apart from its generated timestamp", () => {
  const capabilities = listCapabilities();
  const first = buildImprovementPlan(capabilities);
  const second = buildImprovementPlan(capabilities);
  assert.deepEqual(first.tasks, second.tasks);
  assert.deepEqual(first.summary, second.summary);
});

test("improvement plan and proposal endpoints require owner authentication", async () => {
  const { env } = createTestEnv();
  for (const [path, method] of [
    ["/v1/improvements/plan", "GET"],
    ["/v1/improvements/proposals", "GET"],
    ["/v1/improvements/proposals", "POST"],
    ["/v1/improvements/proposals/00000000-0000-4000-8000-000000000000", "PATCH"],
  ] as const) {
    const response = await handleWorkerRequest(
      new Request(`https://aci.example.workers.dev${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "POST" || method === "PATCH" ? JSON.stringify({ capability_id: "knowledge_memory", decision: "approve" }) : undefined,
      }),
      env
    );
    assert.equal(response.status, 401, `${method} ${path}`);
  }
});
