import test from "node:test";
import assert from "node:assert/strict";
import { buildProductionCognitivePlan, runProductionTasks } from "../src/ai/production-orchestrator.js";
import type { ProductionProject } from "../src/ai/production-contract.js";
import type { CognitiveEngine } from "../src/ai/cognitive-core.js";

function project(): ProductionProject {
  return {
    schema_version: "1.0", id: "prod-1", title: "Short film", studio: "film",
    created_at: "2026-12-31T00:00:00.000Z", updated_at: "2026-12-31T00:00:00.000Z",
    duration_ms: 5000, frame_rate: 24, width: 1280, height: 720,
    scenes: [{ id: "scene-1", title: "Opening", order: 0, shot_ids: ["shot-1"] }],
    shots: [{ id: "shot-1", scene_id: "scene-1", order: 0, start_ms: 0, duration_ms: 5000, description: "Opening", asset_ids: [], audio_cue_ids: [] }],
    assets: [],
    tasks: [
      { id: "plan", engine_id: "scene.plan", depends_on: [], status: "pending", idempotency_key: "prod-1:plan", attempt: 0, max_attempts: 2, input: { prompt: "plan" } },
      { id: "inspect", engine_id: "quality.inspect", depends_on: ["plan"], status: "pending", idempotency_key: "prod-1:inspect", attempt: 0, max_attempts: 2 },
    ],
    quality_checks: [{ id: "manifest", status: "passed", message: "ok" }],
    excluded_capabilities: ["google_drive"],
    provenance: { created_by: "user", provider_ids: [], notes: [] },
  };
}

test("builds a dependency-preserving cognitive plan", () => {
  const plan = buildProductionCognitivePlan(project(), "owner-1");
  assert.equal(plan.steps.length, 2);
  assert.deepEqual(plan.steps[1]!.dependsOn, ["plan"]);
  assert.equal(plan.steps[0]!.input.project_id, "prod-1");
});

test("runs pending production tasks through Cognitive Core and persists checkpoints", async () => {
  const calls: string[] = [];
  const saved: string[] = [];
  const engines: CognitiveEngine[] = [
    { descriptor: { id: "scene.plan", version: "1", capabilities: [], status: "ready" }, async execute(input) {
      calls.push("plan");
      assert.equal(input.project_id, "prod-1");
      return { plan_ready: true };
    } },
    { descriptor: { id: "quality.inspect", version: "1", capabilities: [], status: "ready" }, async execute(_input, context) {
      calls.push("inspect");
      assert.ok(context.dependencyOutputs.plan);
      return { passed: true };
    } },
  ];
  const result = await runProductionTasks(project(), engines, {
    ownerId: "owner-1",
    persistCheckpoint: (updated) => { saved.push(updated.tasks.map((task) => task.status).join(",")); },
  });
  assert.deepEqual(calls, ["plan", "inspect"]);
  assert.equal(result.execution.status, "completed");
  assert.ok(saved.length >= 1);
  assert.ok(result.project.tasks.every((task) => task.status === "completed"));
});

test("does not invoke engines when a task requires owner approval", async () => {
  const value = project();
  value.tasks[0]!.requires_owner_approval = true;
  let called = false;
  const engine: CognitiveEngine = {
    descriptor: { id: "scene.plan", version: "1", capabilities: [], status: "ready" },
    async execute() { called = true; return {}; },
  };
  const result = await runProductionTasks(value, [engine], { ownerId: "owner-1" });
  assert.equal(called, false);
  assert.equal(result.execution.status, "blocked");
});

test("returns failed execution evidence and persists the failed checkpoint", async () => {
  const value = project();
  const saves: string[] = [];
  const engine: CognitiveEngine = {
    descriptor: { id: "scene.plan", version: "1", capabilities: [], status: "ready" },
    async execute() { throw new Error("render provider unavailable"); },
  };
  const result = await runProductionTasks(value, [engine], {
    ownerId: "owner-1",
    persistCheckpoint: (_project, report) => { saves.push(report.status); },
  });
  assert.equal(result.execution.status, "failed");
  assert.equal(result.project.tasks[0]!.status, "failed");
  assert.ok(saves.includes("failed"));
});

test("does not run a task whose prerequisite was cancelled", () => {
  const value = project();
  value.tasks[0]!.status = "cancelled";
  assert.throws(() => buildProductionCognitivePlan(value, "owner-1"), /cancelled or blocked/);
});


test("rejects production task graphs larger than the Cognitive Core step limit", () => {
  const value = project();
  for (let index = 0; index < 19; index += 1) {
    value.tasks.push({
      id: `extra-${index}`, engine_id: "scene.plan", depends_on: [],
      status: "pending", idempotency_key: `prod-1:extra-${index}`,
      attempt: 0, max_attempts: 1,
    });
  }
  assert.throws(() => buildProductionCognitivePlan(value, "owner-1"), /scheduler limit is 20/);
});

test("does not retry a failed production task after its retry budget is exhausted", () => {
  const value = project();
  value.tasks[0]!.status = "failed";
  value.tasks[0]!.attempt = value.tasks[0]!.max_attempts;
  assert.throws(() => buildProductionCognitivePlan(value, "owner-1"), /exhausted its retry limit/);
});
