import assert from "node:assert/strict";
import test from "node:test";
import { executeTaskById } from "../src/ai/task-executor.js";
import { getCreationArtifactD1 } from "../src/db/creation-artifacts.js";
import { createTask } from "../src/db/tasks.js";
import type { Env } from "../src/env.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: Env): Promise<string> {
  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "creation-owner@aci.local",
        display_name: "Creation Owner",
        password: "StrongPassword!12345",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(response.status, 201);
  const body = (await response.json()) as { owner: { id: string } };
  return body.owner.id;
}

test("creation task generates and persists an owner-scoped Android source ZIP", async () => {
  const { env } = createTestEnv();
  const ownerId = await bootstrapOwner(env);
  const task = await createTask(env.DB, {
    ownerId,
    title: "Field Notes Android App",
    description: "Create an Android app for capturing and reviewing field observations.",
    taskType: "creation",
    metadata: { template: "android_compose", project_name: "Field Notes" },
    maxRetries: 0,
  });

  const result = await executeTaskById(env, ownerId, task.id, { now: 1_800_000_000_000 });
  assert.equal(result.status, "completed");
  assert.ok(result.linked_creation_id);
  assert.ok(result.verification_evidence?.includes('"build_status":"not_built"'));

  const artifact = await getCreationArtifactD1(env.DB, ownerId, result.linked_creation_id!, 1);
  assert.ok(artifact);
  assert.equal(artifact.meta.filename, "field-notes-source.zip");
  assert.equal(artifact.meta.mime_type, "application/zip");
  assert.equal(artifact.bytes[0], 0x50);
  assert.equal(artifact.bytes[1], 0x4b);
  assert.equal(artifact.bytes[2], 0x03);
  assert.equal(artifact.bytes[3], 0x04);
});

test("improvement task executes the autonomous assessment engine instead of a provider-readiness placeholder", async () => {
  const { env } = createTestEnv();
  const ownerId = await bootstrapOwner(env);
  const task = await createTask(env.DB, {
    ownerId,
    title: "Run autonomous self-assessment",
    description: "Inspect the supplied repository source and schedule safe improvements.",
    taskType: "improvement",
    metadata: {
      force: true,
      use_ai: false,
      source_files: [
        {
          path: "backend/src/demo.ts",
          content: "export function demo(): boolean { return true; }",
        },
      ],
    },
    maxRetries: 0,
  });

  const result = await executeTaskById(env, ownerId, task.id, { now: 1_800_000_000_000 });
  assert.equal(result.status, "completed");
  assert.match(result.reason, /Autonomous self-assessment/);
  assert.ok(result.verification_evidence?.includes('"kind":"autonomous_self_improvement_cycle"'));
  assert.ok(result.verification_evidence?.includes('"ran_analysis":true'));

  const persisted = await env.DB
    .prepare("SELECT result_summary, verification_evidence FROM aci_tasks WHERE id = ? AND owner_id = ?")
    .bind(task.id, ownerId)
    .first<{ result_summary: string; verification_evidence: string }>();
  assert.ok(persisted?.result_summary.includes("Autonomous self-assessment completed"));
  assert.ok(persisted?.verification_evidence.includes('"proposals_created"'));
});
