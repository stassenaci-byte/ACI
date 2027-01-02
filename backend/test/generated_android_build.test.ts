import assert from "node:assert/strict";
import test from "node:test";
import { scaffoldSoftwareProject } from "../src/ai/project-scaffolder.js";
import { executeTaskById } from "../src/ai/task-executor.js";
import { createTask, getTaskById } from "../src/db/tasks.js";
import { getCreationArtifactD1 } from "../src/db/creation-artifacts.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";
import { dispatchGeneratedAndroidBuild } from "../src/creations/github-android-build.js";
import type { Env } from "../src/env.js";

test("Android scaffold includes a complete Gradle Compose project and executable unit test", () => {
  const project = scaffoldSoftwareProject({
    name: "Field Notes",
    goal: "Capture and organize field observations.",
    template: "android_compose",
  });
  const files = new Map(project.files.map((file) => [file.path, file.content]));
  assert.ok(files.has("settings.gradle.kts"));
  assert.ok(files.has("build.gradle.kts"));
  assert.ok(files.has("app/build.gradle.kts"));
  assert.ok(files.has("app/src/main/AndroidManifest.xml"));
  assert.ok([...files.keys()].some((path) => path.endsWith("/MainActivity.kt")));
  assert.ok([...files.keys()].some((path) => path.endsWith("/FieldNotesStateTest.kt")));
  assert.ok(files.get("app/build.gradle.kts")?.includes("com.android.application"));
  assert.ok(files.get("app/build.gradle.kts")?.includes("testImplementation"));
  assert.match(project.verificationSteps.join(" "), /assembleDebug/);

  const numericName = scaffoldSoftwareProject({
    name: "123 Field Notes",
    goal: "Capture observations.",
    template: "android_compose",
  });
  assert.ok(numericName.files.some((file) => file.path.includes("/com/aistudio/app123fieldnotes/")));
  assert.ok(numericName.files.some((file) => file.path.endsWith("/Aci123FieldNotesState.kt")));
});

test("Android build dispatch sends bounded source archive to the configured private repository workflow", async () => {
  const env = {
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
    GITHUB_BASE_BRANCH: "main",
  } as Env;
  const captured: { url: string; body?: Record<string, unknown> } = { url: "" };
  const result = await dispatchGeneratedAndroidBuild(
    env,
    {
      projectName: "Field Notes",
      projectSlug: "field-notes",
      creationId: "creation-123",
      archiveBytes: new Uint8Array([80, 75, 3, 4, 1, 2, 3]),
    },
    async (input, init) => {
      captured.url = String(input);
      captured.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-token");
      return new Response(null, { status: 204 });
    }
  );
  assert.equal(result.queued, true);
  assert.match(captured.url, /actions\/workflows\/aci-build-generated-android\.yml\/dispatches$/);
  assert.equal(captured.body?.ref, "main");
  const inputs = captured.body?.inputs as Record<string, string>;
  assert.equal(inputs.project_name, "Field Notes");
  assert.equal(inputs.creation_id, "creation-123");
  assert.equal(inputs.source_archive_base64, "UEsDBAECAw==");
});

test("Android build dispatch fails closed when GitHub Actions credentials are missing", async () => {
  const result = await dispatchGeneratedAndroidBuild(
    {} as Env,
    {
      projectName: "No Credentials",
      projectSlug: "no-credentials",
      creationId: "creation-456",
      archiveBytes: new Uint8Array([1, 2, 3]),
    },
    async () => {
      throw new Error("Fetch must not be called without credentials.");
    }
  );
  assert.equal(result.queued, false);
  assert.match(result.reason, /not configured/);
});


test("creation task saves owner-scoped Android source and dispatches the build workflow", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
  });
  const bootstrap = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "android-build-owner@aci.local",
        display_name: "Android Build Owner",
        password: "StrongPassword!12345",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(bootstrap.status, 201);
  const owner = (await bootstrap.json()) as { owner: { id: string } };
  const task = await createTask(env.DB, {
    ownerId: owner.owner.id,
    title: "Create Field Notes",
    description: "Create an Android app for capturing field observations.",
    taskType: "creation",
    metadata: { template: "android_compose", project_name: "Field Notes" },
  });

  let dispatched = false;
  const result = await executeTaskById(env, owner.owner.id, task.id, {
    fetchImpl: async (url, init) => {
      dispatched = String(url).includes("/actions/workflows/aci-build-generated-android.yml/dispatches");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-token");
      const payload = JSON.parse(String(init?.body)) as { inputs: Record<string, string> };
      assert.equal(payload.inputs.project_name, "Field Notes");
      assert.equal(payload.inputs.project_slug, "fieldnotes");
      assert.ok(payload.inputs.creation_id);
      return new Response(null, { status: 204 });
    },
  });

  assert.equal(dispatched, true);
  assert.equal(result.status, "retry_scheduled");
  assert.match(result.reason, /queued for CI verification/);
  assert.ok(result.linked_creation_id);
  assert.match(result.verification_evidence ?? "", /"kind":"project_source_archive"/);
  assert.match(result.verification_evidence ?? "", /"build_status":"queued"/);
  const storedTask = await getTaskById(env.DB, owner.owner.id, task.id);
  assert.equal(storedTask?.status, "pending");
  assert.equal(storedTask?.completed_at, null);
  assert.equal(JSON.parse(storedTask!.metadata_json).android_build_creation_id, result.linked_creation_id);
  assert.equal(storedTask?.linked_creation_id, result.linked_creation_id);
  const artifact = await getCreationArtifactD1(env.DB, owner.owner.id, result.linked_creation_id!, 1);
  assert.ok(artifact);
  assert.equal(artifact?.meta.mime_type, "application/zip");
  assert.equal(artifact?.meta.filename, "field-notes-source.zip");
});

test("successful Android build without a downloadable APK does not complete the creation task", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
  });
  const ownerId = "android-artifact-owner";
  const creationId = "creation-withheld-apk";
  const task = await createTask(env.DB, {
    ownerId,
    title: "Create an app with verified delivery",
    description: "Build and deliver an Android app.",
    taskType: "creation",
    maxRetries: 2,
    metadata: {
      template: "android_compose",
      android_build_creation_id: creationId,
      android_build_poll_attempts: 1,
    },
    linkedCreationId: creationId,
  });

  const result = await executeTaskById(env, ownerId, task.id, {
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.includes("/actions/workflows/aci-build-generated-android.yml/runs")) {
        return Response.json({
          workflow_runs: [{
            id: 987654321,
            name: "ACI Android build — Field Notes (" + creationId + ")",
            display_title: "ACI Android build — Field Notes (" + creationId + ")",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/987654321",
          }],
        });
      }
      if (target.includes("/actions/runs/987654321/artifacts")) {
        return Response.json({ artifacts: [] });
      }
      throw new Error("Unexpected GitHub endpoint: " + target);
    },
  });

  assert.equal(result.status, "retry_scheduled");
  assert.match(result.reason, /no downloadable APK artifact is available/);
  const stored = await getTaskById(env.DB, ownerId, task.id);
  assert.equal(stored?.status, "pending");
  assert.equal(stored?.completed_at, null);
  assert.match(stored?.last_error ?? "", /downloadable APK/);
});
