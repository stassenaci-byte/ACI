import type { Env } from "../env.js";
import { getGitHubToken } from "../env.js";

export interface AndroidBuildDispatchResult {
  queued: boolean;
  workflowUrl: string;
  reason: string;
}

function encodeBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let output = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1]! : 0;
    const c = hasC ? bytes[i + 2]! : 0;
    output += alphabet[a >> 2]!;
    output += alphabet[((a & 3) << 4) | (b >> 4)]!;
    output += hasB ? alphabet[((b & 15) << 2) | (c >> 6)]! : "=";
    output += hasC ? alphabet[c & 63]! : "=";
  }
  return output;
}

export async function dispatchGeneratedAndroidBuild(
  env: Env,
  params: {
    projectName: string;
    projectSlug: string;
    creationId: string;
    archiveBytes: Uint8Array;
  },
  fetchImpl: typeof fetch = fetch
): Promise<AndroidBuildDispatchResult> {
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const token = getGitHubToken(env);
  const workflowUrl = repo
    ? `https://github.com/${repo}/actions/workflows/aci-build-generated-android.yml`
    : "https://github.com/actions";
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || !token) {
    return { queued: false, workflowUrl, reason: "GitHub Actions dispatch is not configured (GITHUB_REPO and ACI_GH_TOKEN/GITHUB_TOKEN are required)." };
  }

  // Keep this in sync with the generated-Android workflow extraction guard.
  // GitHub dispatch accepts a base64 string, but the workflow rejects decoded ZIPs over 40 KB.
  if (params.archiveBytes.byteLength > 40_000) {
    return { queued: false, workflowUrl, reason: "Generated source archive exceeds the Android workflow 40 KB decoded archive limit; source archive remains available for download." };
  }
  const encoded = encodeBase64(params.archiveBytes);
  if (encoded.length > 55_000) {
    return { queued: false, workflowUrl, reason: "Generated source archive exceeds the safe GitHub workflow-dispatch input limit; source archive remains available for download." };
  }

  let response: Response;
  try {
    response = await fetchImpl(
      `https://api.github.com/repos/${repo}/actions/workflows/aci-build-generated-android.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: env.GITHUB_BASE_BRANCH?.trim() || "main",
          inputs: {
            project_name: params.projectName.slice(0, 80),
            project_slug: params.projectSlug,
            creation_id: params.creationId,
            source_archive_base64: encoded,
          },
        }),
      }
    );
  } catch (error) {
    return {
      queued: false,
      workflowUrl,
      reason: `GitHub Actions dispatch could not reach GitHub: ${error instanceof Error ? error.message : "network error"}`,
    };
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    return {
      queued: false,
      workflowUrl,
      reason: `GitHub Actions rejected the build dispatch (HTTP ${response.status}): ${detail}`,
    };
  }
  return {
    queued: true,
    workflowUrl,
    reason: "GitHub Actions accepted the generated Android build request. Compilation and APK verification are pending.",
  };
}


export interface AndroidBuildStatus {
  found: boolean;
  status: "not_found" | "queued" | "in_progress" | "completed";
  conclusion: string | null;
  runId: number | null;
  workflowUrl: string;
  runUrl: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  artifactAvailable: boolean;
  artifactExpired: boolean;
  artifactId: number | null;
  message: string;
}

/**
 * Resolve a dispatched Android build by its unguessable ACI creation ID.
 * The caller must authenticate the owner and verify ownership of the creation
 * before invoking this function. The GitHub token never leaves the Worker.
 */
export async function getGeneratedAndroidBuildStatus(
  env: Env,
  creationId: string,
  fetchImpl: typeof fetch = fetch
): Promise<AndroidBuildStatus> {
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const token = getGitHubToken(env);
  const workflowUrl = repo
    ? `https://github.com/${repo}/actions/workflows/aci-build-generated-android.yml`
    : "https://github.com/actions";
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || !token) {
    return {
      found: false, status: "not_found", conclusion: null, runId: null,
      workflowUrl, runUrl: null, startedAt: null, updatedAt: null,
      artifactAvailable: false, artifactExpired: false, artifactId: null,
      message: "Build status lookup is unavailable because GitHub Actions is not configured.",
    };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const endpoint = `https://api.github.com/repos/${repo}/actions/workflows/aci-build-generated-android.yml/runs?branch=${encodeURIComponent(env.GITHUB_BASE_BRANCH?.trim() || "main")}&event=workflow_dispatch&per_page=100`;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, { headers });
  } catch {
    return {
      found: false, status: "not_found", conclusion: null, runId: null,
      workflowUrl, runUrl: null, startedAt: null, updatedAt: null,
      artifactAvailable: false, artifactExpired: false, artifactId: null,
      message: "GitHub could not be reached while checking build status. Retry shortly.",
    };
  }
  if (!response.ok) {
    return {
      found: false, status: "not_found", conclusion: null, runId: null,
      workflowUrl, runUrl: null, startedAt: null, updatedAt: null,
      artifactAvailable: false, artifactExpired: false, artifactId: null,
      message: `GitHub build status lookup failed (HTTP ${response.status}).`,
    };
  }

  const payload = await response.json() as {
    workflow_runs?: Array<{
      id?: number;
      name?: string;
      display_title?: string;
      status?: string;
      conclusion?: string | null;
      html_url?: string;
      run_started_at?: string;
      updated_at?: string;
    }>;
  };
  const suffix = `(${creationId})`;
  const run = (payload.workflow_runs ?? []).find((candidate) =>
    typeof candidate.id === "number" &&
    (candidate.display_title?.endsWith(suffix) === true || candidate.name?.endsWith(suffix) === true)
  );
  if (!run?.id) {
    return {
      found: false, status: "not_found", conclusion: null, runId: null,
      workflowUrl, runUrl: null, startedAt: null, updatedAt: null,
      artifactAvailable: false, artifactExpired: false, artifactId: null,
      message: "No GitHub Actions run is visible for this creation yet. The dispatch may still be starting.",
    };
  }

  let artifactAvailable = false;
  let artifactExpired = false;
  let artifactId: number | null = null;
  try {
    const artifactResponse = await fetchImpl(
      `https://api.github.com/repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`,
      { headers }
    );
    if (artifactResponse.ok) {
      const artifactPayload = await artifactResponse.json() as {
        artifacts?: Array<{ id?: number; name?: string; expired?: boolean }>;
      };
      const artifact = (artifactPayload.artifacts ?? []).find((item) =>
        item.name?.startsWith(`ACI-Android-`) === true &&
        item.name.endsWith(`-${creationId}`)
      );
      artifactAvailable = Boolean(artifact && !artifact.expired);
      artifactExpired = Boolean(artifact?.expired);
      artifactId = typeof artifact?.id === "number" ? artifact.id : null;
    }
  } catch {
    // Status remains useful even if artifact metadata cannot be read.
  }

  const status = run.status === "completed"
    ? "completed"
    : run.status === "in_progress" || run.status === "waiting" || run.status === "pending"
      ? "in_progress"
      : "queued";
  const passed = status === "completed" && run.conclusion === "success";
  return {
    found: true,
    status,
    conclusion: run.conclusion ?? null,
    runId: run.id,
    workflowUrl,
    runUrl: run.html_url ?? null,
    startedAt: run.run_started_at ?? null,
    updatedAt: run.updated_at ?? null,
    artifactAvailable,
    artifactExpired,
    artifactId,
    message: passed
      ? artifactAvailable
        ? "Android build and verification passed. A GitHub artifact exists; private in-app APK delivery is not yet enabled."
        : "Android build and verification passed, but no downloadable APK artifact is available. The public repository keeps APK artifacts withheld by default."
      : status === "completed"
        ? `Android build finished with conclusion: ${run.conclusion ?? "unknown"}.`
        : "Android build is still running; compilation and verification are not yet complete.",
  };
}


/**
 * Stream the verified GitHub Actions artifact for an owner-authenticated creation.
 * The caller must verify creation ownership before calling this function.
 */
export async function fetchGeneratedAndroidBuildArtifact(
  env: Env,
  creationId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ response: Response; artifactId: number }> {
  const status = await getGeneratedAndroidBuildStatus(env, creationId, fetchImpl);
  if (!status.found || status.status !== "completed" || status.conclusion !== "success") {
    throw new Error(status.message || "Android build has not passed verification.");
  }
  if (!status.artifactAvailable || !status.artifactId) {
    throw new Error("The verified APK artifact is not available. Public-repository artifact upload remains disabled unless explicitly authorized in the workflow.");
  }
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const token = getGitHubToken(env);
  const repoParts = repo.split("/");
  if (repoParts.length !== 2 || repoParts.some((part) => !/^[A-Za-z0-9_.-]{1,100}$/.test(part)) || !token) {
    throw new Error("GitHub Actions artifact download is not configured.");
  }
  const response = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/artifacts/${status.artifactId}/zip`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    }
  );
  if (!response.ok) {
    throw new Error(`GitHub artifact download failed (HTTP ${response.status}).`);
  }
  return { response, artifactId: status.artifactId };
}


/**
 * Download the latest successful signed ACI app release artifact from the
 * protected main-branch release workflow. This is a GitHub Actions artifact
 * (owner-authenticated through the Worker), not a public GitHub Release.
 */
export async function fetchLatestVerifiedAciReleaseArtifact(
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<{ response: Response; artifactId: number; runId: number; runUrl: string | null }> {
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const token = getGitHubToken(env);
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || !token) {
    throw new Error("GitHub Actions release artifact download is not configured.");
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const runsResponse = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/workflows/aci-android-release-verify.yml/runs?branch=main&status=success&per_page=20`,
    { headers }
  );
  if (!runsResponse.ok) throw new Error(`Unable to inspect verified ACI release runs (HTTP ${runsResponse.status}).`);
  const runsBody = await runsResponse.json() as {
    workflow_runs?: Array<{
      id?: number;
      name?: string;
      status?: string;
      conclusion?: string | null;
      head_branch?: string;
      html_url?: string;
    }>;
  };
  const run = (runsBody.workflow_runs ?? []).find((item) =>
    Number.isSafeInteger(item.id) &&
    item.status === "completed" &&
    item.conclusion === "success" &&
    item.head_branch === "main"
  );
  if (!run?.id) throw new Error("No successful signed ACI release build was found on main.");
  const artifactsResponse = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`,
    { headers }
  );
  if (!artifactsResponse.ok) throw new Error(`Unable to inspect ACI release artifacts (HTTP ${artifactsResponse.status}).`);
  const artifactsBody = await artifactsResponse.json() as {
    artifacts?: Array<{ id?: number; name?: string; expired?: boolean }>;
  };
  const artifact = (artifactsBody.artifacts ?? []).find((item) =>
    item.name === "ACI-Android-Release-Verified" &&
    Number.isSafeInteger(item.id) &&
    item.expired !== true
  );
  if (!artifact?.id) throw new Error("The latest successful ACI release has no retained verified APK artifact.");
  const downloadResponse = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/artifacts/${artifact.id}/zip`,
    { headers }
  );
  if (!downloadResponse.ok) throw new Error(`Verified ACI release artifact download failed (HTTP ${downloadResponse.status}).`);
  return {
    response: downloadResponse,
    artifactId: artifact.id,
    runId: run.id,
    runUrl: run.html_url ?? null,
  };
}
