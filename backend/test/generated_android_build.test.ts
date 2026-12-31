import assert from "node:assert/strict";
import test from "node:test";
import { scaffoldSoftwareProject } from "../src/ai/project-scaffolder.js";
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
  assert.match(capturedUrl, /actions\/workflows\/aci-build-generated-android\.yml\/dispatches$/);
  assert.equal(capturedBody?.ref, "main");
  const inputs = capturedBody?.inputs as Record<string, string>;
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
