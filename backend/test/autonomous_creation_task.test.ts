import assert from "node:assert/strict";
import test from "node:test";
import { executeTaskById } from "../src/ai/task-executor.js";
import { getCreationArtifactD1 } from "../src/db/creation-artifacts.js";
import { createTask, getTaskById } from "../src/db/tasks.js";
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

  const persisted = await env.DB
    .prepare("SELECT result_summary, verification_evidence FROM aci_tasks WHERE id = ? AND owner_id = ?")
    .bind(task.id, ownerId)
    .first<{ result_summary: string; verification_evidence: string }>();
  assert.ok(persisted?.result_summary.includes("Autonomous self-assessment"));
  assert.ok(persisted?.verification_evidence.includes('"kind":"autonomous_self_improvement_cycle"'));
  assert.ok(persisted?.verification_evidence.includes('"ran_analysis":true'));
  assert.ok(persisted?.verification_evidence.includes('"proposals_created"'));
});

test("Android creation task remains pending until its exact GitHub build succeeds", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_BASE_BRANCH: "main",
    ACI_GH_TOKEN: "test-token",
  });
  const ownerId = await bootstrapOwner(env);
  const task = await createTask(env.DB, {
    ownerId,
    title: "Verified Android Project",
    description: "Create a small Android project and verify its build.",
    taskType: "creation",
    metadata: { template: "android_compose", project_name: "Verified Android Project" },
    maxRetries: 0,
  });

  let dispatchCalls = 0;
  const dispatchFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    dispatchCalls += 1;
    assert.equal(init?.method, "POST");
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const queued = await executeTaskById(env, ownerId, task.id, {
    now: 1_800_000_000_000,
    fetchImpl: dispatchFetch,
  });
  assert.equal(queued.status, "retry_scheduled");
  assert.ok(queued.linked_creation_id);
  assert.ok(queued.next_run_at);
  assert.match(queued.reason, /queued for CI verification/);
  assert.equal(dispatchCalls, 1);

  const persistedPending = await getTaskById(env.DB, ownerId, task.id);
  assert.equal(persistedPending?.status, "pending");
  assert.equal(persistedPending?.completed_at, null);
  assert.equal(JSON.parse(persistedPending!.metadata_json).android_build_creation_id, queued.linked_creation_id);

  let statusCalls = 0;
  const successfulBuildFetch = (async () => {
    statusCalls += 1;
    if (statusCalls === 1) {
      return new Response(JSON.stringify({
        workflow_runs: [{
          id: 501,
          name: `ACI Android build — Verified Android Project (${queued.linked_creation_id})`,
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/501",
        }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      artifacts: [{ name: `ACI-Android-verified-${queued.linked_creation_id}`, expired: false }],
    }), { status: 200 });
  }) as typeof fetch;

  const verified = await executeTaskById(env, ownerId, task.id, {
    now: 1_800_000_120_000,
    fetchImpl: successfulBuildFetch,
  });
  assert.equal(verified.status, "completed");
  assert.equal(verified.linked_creation_id, queued.linked_creation_id);
  assert.match(verified.reason, /build verification completed successfully/);
  assert.equal(dispatchCalls, 1, "polling must not dispatch or regenerate the project a second time");

  const persistedCompleted = await getTaskById(env.DB, ownerId, task.id);
  assert.equal(persistedCompleted?.status, "completed");
  assert.ok(persistedCompleted?.verification_evidence?.includes('"kind":"android_build_verification"'));
  assert.ok(persistedCompleted?.verification_evidence?.includes('"conclusion":"success"'));
});
