import assert from "node:assert/strict";
import test from "node:test";
import { scaffoldSoftwareProject } from "../src/ai/project-scaffolder.js";
import { executeTaskById } from "../src/ai/task-executor.js";
import { createTask, getTaskById } from "../src/db/tasks.js";
import { getCreationArtifactD1 } from "../src/db/creation-artifacts.js";
import { createCreationWithVersion } from "../src/db/creations.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";
import { dispatchGeneratedAndroidBuild, fetchGeneratedAndroidBuildArtifact, fetchLatestVerifiedAciReleaseArtifact } from "../src/creations/github-android-build.js";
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

test("verified Android artifact download resolves the exact creation artifact and streams its ZIP", async () => {
  const env = {
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
    GITHUB_BASE_BRANCH: "main",
  } as Env;
  const calls: string[] = [];
  const result = await fetchGeneratedAndroidBuildArtifact(
    env,
    "creation-123",
    async (input, init) => {
      const url = String(input);
      calls.push(url);
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-token");
      if (url.includes("/actions/workflows/aci-build-generated-android.yml/runs?")) {
        return Response.json({
          workflow_runs: [{
            id: 42,
            display_title: "ACI Android build — Field Notes (creation-123)",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/42",
          }],
        });
      }
      if (url.endsWith("/actions/runs/42/artifacts?per_page=100")) {
        return Response.json({
          artifacts: [{ id: 77, name: "ACI-Android-fieldnotes-creation-123", expired: false }],
        });
      }
      if (url.endsWith("/actions/artifacts/77/zip")) {
        return new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        });
      }
      throw new Error("Unexpected GitHub API request: " + url);
    },
  );
  assert.equal(result.artifactId, 77);
  assert.equal(calls.length, 3);
  assert.match(calls[2]!, /actions\/artifacts\/77\/zip$/);
  assert.deepEqual(new Uint8Array(await result.response.arrayBuffer()), new Uint8Array([80, 75, 3, 4]));
});

test("owner-authenticated Android artifact route streams only the verified creation artifact", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
  });
  const bootstrap = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "android-artifact-owner@aci.local",
        display_name: "Android Artifact Owner",
        password: "StrongPassword!12345",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env,
  );
  assert.equal(bootstrap.status, 201);
  const owner = await bootstrap.json() as { owner: { id: string }; session_token: string };
  assert.ok(owner.session_token);
  await createCreationWithVersion(env.DB, {
    id: "creation-123",
    ownerId: owner.owner.id,
    title: "Field Notes",
    category: "code",
    summary: "Generated Android project",
  });

  let githubCalls = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    githubCalls += 1;
    const url = String(input);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-token");
    if (url.includes("/actions/workflows/aci-build-generated-android.yml/runs?")) {
      return Response.json({
        workflow_runs: [{
          id: 42,
          display_title: "ACI Android build — Field Notes (creation-123)",
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/42",
        }],
      });
    }
    if (url.endsWith("/actions/runs/42/artifacts?per_page=100")) {
      return Response.json({
        artifacts: [{ id: 77, name: "ACI-Android-fieldnotes-creation-123", expired: false }],
      });
    }
    if (url.endsWith("/actions/artifacts/77/zip")) {
      return new Response(new Uint8Array([80, 75, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "application/zip" },
      });
    }
    throw new Error("Unexpected GitHub API request: " + url);
  };

  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/creations/creation-123/download-apk", {
      headers: { Authorization: `Bearer ${owner.session_token}` },
    }),
    env,
    fetchImpl,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/zip");
  assert.match(response.headers.get("Content-Disposition") ?? "", /aci-android-build-creation-123\.zip/);
  assert.equal(response.headers.get("X-ACI-GitHub-Artifact-ID"), "77");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([80, 75, 3, 4]));
  assert.equal(githubCalls, 3);

  githubCalls = 0;
  const denied = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/creations/creation-123/download-apk"),
    env,
    fetchImpl,
  );
  assert.equal(denied.status, 401);
  assert.equal(githubCalls, 0, "Unauthenticated requests must not reach GitHub artifact APIs.");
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


test("latest ACI release download selects only a successful main run and the exact verified artifact", async () => {
  const env = {
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
  } as Env;
  const calls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/actions/workflows/aci-android-release-verify.yml/runs?")) {
      return new Response(JSON.stringify({
        workflow_runs: [
          { id: 91, status: "completed", conclusion: "failure", head_branch: "main" },
          { id: 92, status: "completed", conclusion: "success", head_branch: "feature/untrusted" },
          { id: 93, status: "completed", conclusion: "success", head_branch: "main", html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/93" },
        ],
      }), { status: 200 });
    }
    if (url.endsWith("/actions/runs/93/artifacts?per_page=100")) {
      return new Response(JSON.stringify({
        artifacts: [
          { id: 700, name: "other-artifact", expired: false },
          { id: 701, name: "ACI-Android-Release-Verified", expired: true },
          { id: 702, name: "ACI-Android-Release-Verified", expired: false },
        ],
      }), { status: 200 });
    }
    if (url.endsWith("/actions/artifacts/702/zip")) {
      return new Response(new Uint8Array([80, 75, 3, 4]), { status: 200 });
    }
    return new Response("unexpected request", { status: 404 });
  };

  const result = await fetchLatestVerifiedAciReleaseArtifact(env, mockFetch);
  assert.equal(result.artifactId, 702);
  assert.equal(result.runId, 93);
  assert.equal(result.runUrl, "https://github.com/stassenaci-byte/ACI/actions/runs/93");
  assert.deepEqual([...new Uint8Array(await result.response.arrayBuffer())], [80, 75, 3, 4]);
  assert.equal(calls.length, 3);
  assert.ok(calls[0]?.includes("branch=main"));
  assert.ok(calls[2]?.endsWith("/actions/artifacts/702/zip"));
});

test("latest ACI release download fails closed when no successful main release exists", async () => {
  const env = {
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "test-token",
  } as Env;
  const mockFetch: typeof fetch = async () => new Response(JSON.stringify({
    workflow_runs: [
      { id: 44, status: "completed", conclusion: "success", head_branch: "other" },
      { id: 45, status: "completed", conclusion: "failure", head_branch: "main" },
    ],
  }), { status: 200 });
  await assert.rejects(
    () => fetchLatestVerifiedAciReleaseArtifact(env, mockFetch),
    /No successful signed ACI release build was found on main/
  );
});
