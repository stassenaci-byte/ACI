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
