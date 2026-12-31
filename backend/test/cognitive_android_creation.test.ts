import assert from "node:assert/strict";
import test from "node:test";
import {
  decomposeGoalIntoCognitivePlan,
  executeEcosystemGoal,
} from "../src/ai/cognitive-ecosystem.js";
import { getCreationArtifactD1 } from "../src/db/creation-artifacts.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";

async function createOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "cognitive-android-owner@aci.local",
        display_name: "Cognitive Android Owner",
        password: "StrongPassword!12345",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(response.status, 201);
  const body = await response.json() as { owner: { id: string } };
  return body.owner.id;
}

test("natural-language Android creation goals route to the executable Android build engine", () => {
  const plan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-1",
    objective: "Build an Android app that records garden watering and reminders.",
  });
  const creationStep = plan.steps.find((step) => step.id === "project_scaffold");
  assert.ok(creationStep);
  assert.equal(creationStep.engineId, "creation.android_build");
  assert.equal(creationStep.input.template, "android_compose");
});

test("Cognitive Core Android creation saves a source ZIP and dispatches a real GitHub Actions build", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_BASE_BRANCH: "main",
    ACI_GH_TOKEN: "test-token",
  });
  const ownerId = await createOwner(env);
  let dispatchCount = 0;
  let dispatchInputs: Record<string, string> | undefined;

  const result = await executeEcosystemGoal(env, ownerId, {
    objective: "Build a garden watering Android app.",
    explicitSteps: [{
      id: "create_android",
      engineId: "creation.android_build",
      input: {
        name: "Garden Watering",
        goal: "Track watering events and show the next reminder.",
      },
    }],
    fetchImpl: async (input, init) => {
      dispatchCount += 1;
      assert.match(String(input), /actions\/workflows\/aci-build-generated-android\.yml\/dispatches$/);
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-token");
      const body = JSON.parse(String(init?.body)) as { ref: string; inputs: Record<string, string> };
      assert.equal(body.ref, "main");
      dispatchInputs = body.inputs;
      return new Response(null, { status: 204 });
    },
  });

  assert.equal(result.report.status, "completed");
  assert.equal(dispatchCount, 1);
  const output = result.report.outputs.create_android as {
    creation_id: string;
    project_name: string;
    source_file_count: number;
    source_artifact: { filename: string; size_bytes: number; sha256_hex: string; download_url: string };
    build: { status: string; workflow_url: string };
    honest_disclosure: string;
  };
  assert.equal(output.project_name, "Garden Watering");
  assert.ok(output.source_file_count >= 8);
  assert.equal(output.source_artifact.filename, "garden-watering-source.zip");
  assert.ok(output.source_artifact.size_bytes > 0);
  assert.equal(output.source_artifact.download_url, `/v1/creations/${output.creation_id}/download?version=1`);
  assert.equal(output.build.status, "queued");
  assert.match(output.honest_disclosure, /compilation, tests, APK verification and private APK delivery remain pending/);
  assert.equal(dispatchInputs?.creation_id, output.creation_id);
  assert.equal(dispatchInputs?.project_slug, "garden-watering");

  const saved = await getCreationArtifactD1(env.DB, ownerId, output.creation_id, 1);
  assert.ok(saved);
  assert.equal(saved.meta.filename, output.source_artifact.filename);
  assert.equal(saved.meta.sha256_hex, output.source_artifact.sha256_hex);
  assert.equal(saved.bytes[0], 0x50);
  assert.equal(saved.bytes[1], 0x4b);
});

test("Android source creation remains available when GitHub build dispatch is not configured", async () => {
  const { env } = createTestEnv();
  const ownerId = await createOwner(env);
  const result = await executeEcosystemGoal(env, ownerId, {
    objective: "Create an Android app.",
    explicitSteps: [{
      id: "create_android",
      engineId: "creation.android_build",
      input: { name: "Offline Notes", goal: "Write and save notes locally." },
    }],
    fetchImpl: async () => {
      throw new Error("GitHub must not be called without credentials.");
    },
  });
  const output = result.report.outputs.create_android as {
    creation_id: string;
    build: { status: string };
    source_artifact: { filename: string };
  };
  assert.equal(output.build.status, "not_queued");
  assert.equal(output.source_artifact.filename, "offline-notes-source.zip");
  assert.ok(await getCreationArtifactD1(env.DB, ownerId, output.creation_id, 1));
});
