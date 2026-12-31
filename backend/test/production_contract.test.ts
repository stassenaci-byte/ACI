import test from "node:test";
import assert from "node:assert/strict";
import { validateProductionProject, type ProductionProject } from "../src/ai/production-contract.js";

function fixture(): ProductionProject {
  return {
    schema_version: "1.0",
    id: "project-demo",
    title: "Demo short film",
    studio: "film",
    created_at: "2026-12-31T00:00:00.000Z",
    updated_at: "2026-12-31T00:00:00.000Z",
    duration_ms: 10000,
    frame_rate: 24,
    width: 1920,
    height: 1080,
    scenes: [{ id: "scene-1", title: "Opening", order: 0, shot_ids: ["shot-1"] }],
    shots: [{ id: "shot-1", scene_id: "scene-1", order: 0, start_ms: 0, duration_ms: 10000, description: "Opening shot", asset_ids: [], audio_cue_ids: [] }],
    assets: [],
    tasks: [{ id: "task-1", engine_id: "scene.plan", depends_on: [], status: "pending", idempotency_key: "project-demo:task-1", attempt: 0, max_attempts: 2 }],
    quality_checks: [{ id: "manifest", status: "passed", message: "Manifest validated." }],
    excluded_capabilities: ["google_drive"],
    provenance: { created_by: "user", provider_ids: [], notes: [] },
  };
}

test("accepts a valid project manifest and reports quality checks", () => {
  const report = validateProductionProject(fixture());
  assert.equal(report.valid, true);
  assert.equal(report.passed_quality_checks, 1);
  assert.equal(report.failed_quality_checks, 0);
});

test("rejects unknown scene and asset references and invalid shot timing", () => {
  const project = fixture();
  project.shots[0]!.scene_id = "missing-scene";
  project.shots[0]!.asset_ids = ["missing-asset"];
  project.shots[0]!.duration_ms = 20000;
  const report = validateProductionProject(project);
  assert.equal(report.valid, false);
  assert.ok(report.issues.some((issue) => issue.code === "SHOT_SCENE_MISSING"));
  assert.ok(report.issues.some((issue) => issue.code === "SHOT_ASSET_MISSING"));
  assert.ok(report.issues.some((issue) => issue.code === "SHOT_TIMING_INVALID"));
});

test("rejects cyclic task dependencies and bounds retry attempts", () => {
  const project = fixture();
  project.tasks.push({ id: "task-2", engine_id: "audio.plan", depends_on: ["task-1"], status: "pending", idempotency_key: "task-2", attempt: 0, max_attempts: 2 });
  project.tasks[0]!.depends_on = ["task-2"];
  project.tasks[0]!.max_attempts = 9;
  const report = validateProductionProject(project);
  assert.equal(report.valid, false);
  assert.ok(report.issues.some((issue) => issue.code === "TASK_DEPENDENCY_CYCLE"));
  assert.ok(report.issues.some((issue) => issue.code === "TASK_RETRY_BOUNDS_INVALID"));
});

test("requires explicit consent for identity, voice and motion reference assets", () => {
  const project = fixture();
  project.assets.push({ id: "face-ref", kind: "identity_reference", uri: "local://face/front", source: "user", consent: "unknown" });
  const report = validateProductionProject(project);
  assert.equal(report.valid, false);
  assert.ok(report.issues.some((issue) => issue.code === "REFERENCE_CONSENT_REQUIRED"));
});

test("a failed quality gate prevents valid completion", () => {
  const project = fixture();
  project.quality_checks[0]!.status = "failed";
  const report = validateProductionProject(project);
  assert.equal(report.valid, false);
  assert.equal(report.failed_quality_checks, 1);
});
