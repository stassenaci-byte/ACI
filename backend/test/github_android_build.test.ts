import assert from "node:assert/strict";
import test from "node:test";
import { dispatchGeneratedAndroidBuild, getGeneratedAndroidBuildStatus } from "../src/creations/github-android-build.js";
import type { Env } from "../src/env.js";

function buildEnv(): Env {
  return {
    DB: {} as D1Database,
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_BASE_BRANCH: "main",
    ACI_GH_TOKEN: "test-token",
  };
}

test("Android build status matches the exact creation ID and reports a running build", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return new Response(JSON.stringify({
      workflow_runs: [{
        id: 77,
        display_title: "ACI Android build — Field Notes (creation-123)",
        status: "in_progress",
        conclusion: null,
        html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/77",
        run_started_at: "2026-12-31T06:00:00Z",
        updated_at: "2026-12-31T06:01:00Z",
      }],
    }), { status: 200 });
  }) as typeof fetch;

  const result = await getGeneratedAndroidBuildStatus(buildEnv(), "creation-123", fetchImpl);
  assert.equal(result.found, true);
  assert.equal(result.status, "in_progress");
  assert.equal(result.runId, 77);
  assert.equal(result.artifactAvailable, false);
  assert.equal(calls.length, 2);
});

test("Android build status reports verified success without claiming an APK is downloadable", async () => {
  let call = 0;
  const fetchImpl = (async () => {
    call += 1;
    if (call === 1) {
      return new Response(JSON.stringify({
        workflow_runs: [{
          id: 88,
          name: "ACI Android build — Demo (creation-456)",
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/stassenaci-byte/ACI/actions/runs/88",
        }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      artifacts: [
        { name: "ACI-Android-demo-other-creation", expired: false },
        { name: "ACI-Android-demo-creation-456", expired: false },
      ],
    }), { status: 200 });
  }) as typeof fetch;

  const result = await getGeneratedAndroidBuildStatus(buildEnv(), "creation-456", fetchImpl);
  assert.equal(result.status, "completed");
  assert.equal(result.conclusion, "success");
  assert.equal(result.artifactAvailable, true);
  assert.match(result.message, /private in-app APK delivery is not yet enabled/);
  assert.equal(call, 2);
});

test("Android build status never matches another creation's run", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({
    workflow_runs: [{
      id: 99,
      display_title: "ACI Android build — Demo (different-creation)",
      status: "completed",
      conclusion: "success",
    }],
  }), { status: 200 })) as typeof fetch;

  const result = await getGeneratedAndroidBuildStatus(buildEnv(), "creation-789", fetchImpl);
  assert.equal(result.found, false);
  assert.equal(result.status, "not_found");
});

test("Android build status fails closed when GitHub configuration is missing", async () => {
  const result = await getGeneratedAndroidBuildStatus({
    DB: {} as D1Database,
  }, "creation-000");
  assert.equal(result.found, false);
  assert.match(result.message, /not configured/);
});

test("Android build status reports GitHub API errors without leaking response bodies", async () => {
  const fetchImpl = (async () => new Response("sensitive upstream detail", { status: 403 })) as typeof fetch;
  const result = await getGeneratedAndroidBuildStatus(buildEnv(), "creation-denied", fetchImpl);
  assert.equal(result.found, false);
  assert.match(result.message, /HTTP 403/);
  assert.equal(result.message.includes("sensitive upstream detail"), false);
});


test("Android dispatch rejects archives above the workflow's decoded 40 KB limit before calling GitHub", async () => {
  let called = false;
  const result = await dispatchGeneratedAndroidBuild(buildEnv(), {
    projectName: "Oversized project",
    projectSlug: "oversizedproject",
    creationId: "creation-large",
    archiveBytes: new Uint8Array(40_001),
  }, (async () => {
    called = true;
    return new Response(null, { status: 204 });
  }) as typeof fetch);

  assert.equal(result.queued, false);
  assert.match(result.reason, /40 KB decoded archive limit/);
  assert.equal(called, false);
});

test("Android dispatch accepts an archive at the workflow's exact 40 KB boundary", async () => {
  const requestBodies: Record<string, unknown>[] = [];
  const result = await dispatchGeneratedAndroidBuild(buildEnv(), {
    projectName: "Boundary project",
    projectSlug: "boundaryproject",
    creationId: "creation-boundary",
    archiveBytes: new Uint8Array(40_000),
  }, (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(null, { status: 204 });
  }) as typeof fetch);

  assert.equal(result.queued, true);
  const inputs = (requestBodies[0]?.inputs ?? {}) as Record<string, unknown>;
  assert.equal(inputs.creation_id, "creation-boundary");
  assert.equal(typeof inputs.source_archive_base64, "string");
  assert.equal((inputs.source_archive_base64 as string).length, 53_336);
});
