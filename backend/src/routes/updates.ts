import { getGitHubToken, inspectGitHubConfig, type Env } from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

const API = "https://api.github.com";
const EXPECTED_APPLICATION_ID = "com.aistudio.aci.k7m4xp";
const MANIFEST_ASSET_NAME = "aci-update-manifest.json";
const REQUEST_TIMEOUT_MS = 25_000;
const TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const APK_FILENAME_PATTERN = /^[A-Za-z0-9._-]{1,120}\.apk$/;

interface GitHubReleaseAsset {
  id: number;
  name: string;
  size: number;
  content_type?: string;
  url: string;
}

interface GitHubRelease {
  id: number;
  tag_name: string;
  name?: string | null;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  assets?: GitHubReleaseAsset[];
}

export interface ValidatedUpdateManifest {
  schema_version: 1;
  application_id: string;
  version_name: string;
  version_code: number;
  tag_name: string;
  release_notes: string;
  apk_filename: string;
  apk_size_bytes: number;
  apk_sha256: string;
  signing_cert_sha256: string | null;
  published_at: string | null;
  download_path: string;
}

class UpdateGitHubError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "UpdateGitHubError";
  }
}

function redactToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[REDACTED]");
}

function parseRetryAfter(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 3600) : undefined;
}

async function classifyUpstreamError(
  response: Response,
  token: string,
  context: string
): Promise<UpdateGitHubError> {
  const rawText = await response.text().catch(() => "");
  let detail = "";
  try {
    const parsed = JSON.parse(rawText) as { message?: unknown };
    if (typeof parsed.message === "string") {
      detail = parsed.message;
    }
  } catch {
    detail = rawText;
  }
  const safeDetail = redactToken(detail, token).replace(/\s+/g, " ").trim().slice(0, 180);
  const suffix = safeDetail ? ` (${safeDetail})` : "";

  if (response.status === 401) {
    return new UpdateGitHubError(
      401,
      "GITHUB_UNAUTHORIZED",
      "GitHub rejected the Worker's ACI_GH_TOKEN during update check. Verify or rotate the secret."
    );
  }
  const rateLimited =
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" ||
        /rate limit/i.test(safeDetail)));
  if (rateLimited) {
    return new UpdateGitHubError(
      429,
      "GITHUB_RATE_LIMITED",
      "GitHub API rate limit reached while checking updates. Please retry shortly.",
      parseRetryAfter(response.headers)
    );
  }
  if (response.status === 403) {
    return new UpdateGitHubError(
      403,
      "GITHUB_FORBIDDEN",
      `GitHub denied release access during ${context}${suffix}. Ensure ACI_GH_TOKEN has read access to repository contents/releases.`
    );
  }
  if (response.status === 404) {
    return new UpdateGitHubError(
      404,
      "UPDATE_NOT_FOUND",
      `Requested ACI release was not found during ${context}.`
    );
  }
  return new UpdateGitHubError(
    502,
    "GITHUB_UPSTREAM_ERROR",
    `GitHub release API failed during ${context} (HTTP ${response.status})${suffix}.`
  );
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  token: string,
  context: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new UpdateGitHubError(502, "GITHUB_TIMEOUT", `GitHub timed out during ${context}.`);
    }
    const msg = err instanceof Error ? redactToken(err.message, token) : "network error";
    throw new UpdateGitHubError(
      502,
      "GITHUB_NETWORK_ERROR",
      `Unable to reach GitHub during ${context} (${msg.slice(0, 120)}).`
    );
  } finally {
    clearTimeout(timer);
  }
}

function githubHeaders(token: string, accept: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "User-Agent": "ACI-Cloudflare-Worker",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/**
 * Fetches a private GitHub release asset stream safely.
 * GitHub returns HTTP 302 pointing to a short-lived signed URL on another host;
 * we follow that single HTTPS redirect manually WITHOUT forwarding the Authorization header.
 */
async function fetchPrivateReleaseAsset(
  fetchImpl: typeof fetch,
  assetUrl: string,
  token: string,
  context: string
): Promise<Response> {
  const first = await fetchWithTimeout(
    fetchImpl,
    assetUrl,
    {
      method: "GET",
      headers: githubHeaders(token, "application/octet-stream"),
      redirect: "manual",
    },
    token,
    context
  );
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get("location")?.trim() ?? "";
    let parsed: URL;
    try {
      parsed = new URL(location);
    } catch {
      throw new UpdateGitHubError(
        502,
        "GITHUB_UPSTREAM_ERROR",
        `Invalid redirect location received from GitHub during ${context}.`
      );
    }
    if (parsed.protocol !== "https:") {
      throw new UpdateGitHubError(
        502,
        "GITHUB_UPSTREAM_ERROR",
        `Refused non-HTTPS asset redirect during ${context}.`
      );
    }
    const redirected = await fetchWithTimeout(
      fetchImpl,
      parsed.toString(),
      {
        method: "GET",
        headers: {
          Accept: "application/octet-stream",
          "User-Agent": "ACI-Cloudflare-Worker",
        },
        redirect: "error",
      },
      token,
      `${context} download`
    );
    if (!redirected.ok) {
      throw await classifyUpstreamError(redirected, token, `${context} download`);
    }
    return redirected;
  }
  if (!first.ok) {
    throw await classifyUpstreamError(first, token, context);
  }
  return first;
}

export function validateReleaseManifest(
  raw: unknown,
  release: GitHubRelease
): { manifest: ValidatedUpdateManifest; apkAsset: GitHubReleaseAsset } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Release ${release.tag_name} has an invalid update manifest object.`
    );
  }
  const data = raw as Record<string, unknown>;
  const schemaVersion = data.schema_version;
  const applicationId = typeof data.application_id === "string" ? data.application_id.trim() : "";
  const versionName = typeof data.version_name === "string" ? data.version_name.trim() : "";
  const versionCode = data.version_code;
  const tagName = typeof data.tag_name === "string" ? data.tag_name.trim() : release.tag_name;
  const releaseNotes = typeof data.release_notes === "string" ? data.release_notes.trim() : (release.body ?? "").trim();
  const apkFilename = typeof data.apk_filename === "string" ? data.apk_filename.trim() : "";
  const apkSizeBytes = data.apk_size_bytes;
  const apkSha256 = typeof data.apk_sha256 === "string" ? data.apk_sha256.trim().toLowerCase() : "";
  const signingCert =
    typeof data.signing_cert_sha256 === "string" && data.signing_cert_sha256.trim().length > 0
      ? data.signing_cert_sha256.trim().toLowerCase()
      : null;
  const publishedAt =
    typeof data.published_at === "string" && data.published_at.trim().length > 0
      ? data.published_at.trim()
      : (release.published_at ?? null);

  if (schemaVersion !== 1) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Unsupported manifest schema_version in ${release.tag_name}.`);
  }
  if (applicationId !== EXPECTED_APPLICATION_ID) {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Manifest application_id mismatch in ${release.tag_name}.`
    );
  }
  if (!versionName || versionName.length > 40) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Invalid version_name in ${release.tag_name}.`);
  }
  if (typeof versionCode !== "number" || !Number.isInteger(versionCode) || versionCode <= 0) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Invalid version_code in ${release.tag_name}.`);
  }
  if (!TAG_PATTERN.test(tagName) || tagName.includes("..") || tagName !== release.tag_name) {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Manifest tag_name does not match release tag ${release.tag_name}.`
    );
  }
  if (!APK_FILENAME_PATTERN.test(apkFilename) || apkFilename.includes("..")) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Invalid apk_filename in ${release.tag_name}.`);
  }
  if (typeof apkSizeBytes !== "number" || !Number.isInteger(apkSizeBytes) || apkSizeBytes <= 0) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Invalid apk_size_bytes in ${release.tag_name}.`);
  }
  if (!SHA256_PATTERN.test(apkSha256)) {
    throw new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", `Invalid apk_sha256 in ${release.tag_name}.`);
  }
  if (signingCert && !SHA256_PATTERN.test(signingCert)) {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Invalid signing_cert_sha256 in ${release.tag_name}.`
    );
  }

  const apkAsset = (release.assets ?? []).find((asset) => asset.name === apkFilename);
  if (!apkAsset) {
    throw new UpdateGitHubError(
      502,
      "UPDATE_ASSET_MISMATCH",
      `Release ${release.tag_name} manifest references missing APK asset "${apkFilename}".`
    );
  }
  if (apkAsset.size !== apkSizeBytes) {
    throw new UpdateGitHubError(
      502,
      "UPDATE_ASSET_MISMATCH",
      `Release ${release.tag_name} APK asset size does not match manifest.`
    );
  }

  return {
    manifest: {
      schema_version: 1,
      application_id: applicationId,
      version_name: versionName,
      version_code: versionCode,
      tag_name: release.tag_name,
      release_notes: releaseNotes.slice(0, 4000),
      apk_filename: apkFilename,
      apk_size_bytes: apkSizeBytes,
      apk_sha256: apkSha256,
      signing_cert_sha256: signingCert,
      published_at: publishedAt,
      download_path: `/v1/updates/download/${encodeURIComponent(release.tag_name)}`,
    },
    apkAsset,
  };
}

async function fetchReleaseManifest(
  fetchImpl: typeof fetch,
  release: GitHubRelease,
  token: string
): Promise<{ manifest: ValidatedUpdateManifest; apkAsset: GitHubReleaseAsset }> {
  const manifestAsset = (release.assets ?? []).find((a) => a.name === MANIFEST_ASSET_NAME);
  if (!manifestAsset) {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Release ${release.tag_name} is missing ${MANIFEST_ASSET_NAME}.`
    );
  }
  const response = await fetchPrivateReleaseAsset(
    fetchImpl,
    manifestAsset.url,
    token,
    `manifest fetch (${release.tag_name})`
  );
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UpdateGitHubError(
      502,
      "INVALID_UPDATE_MANIFEST",
      `Release ${release.tag_name} contains malformed JSON in ${MANIFEST_ASSET_NAME}.`
    );
  }
  return validateReleaseManifest(parsed, release);
}

function errorResponse(error: unknown): Response {
  if (error instanceof UpdateGitHubError) {
    const headers =
      error.retryAfterSeconds !== undefined
        ? { "Retry-After": String(error.retryAfterSeconds) }
        : undefined;
    return jsonError(error.statusCode, error.code, error.message, headers);
  }
  return jsonError(502, "GITHUB_UPSTREAM_ERROR", "Update service request failed.");
}

function parseCurrentVersionCode(request: Request): number | null {
  const raw = new URL(request.url).searchParams.get("current_version_code")?.trim();
  if (!raw) return null;
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function handleCheckLatestUpdate(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured || !config.repo) {
    return jsonError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "Self-update service is not configured on the Worker (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  const token = getGitHubToken(ctx.env);
  const currentVersionCode = parseCurrentVersionCode(ctx.request);

  try {
    const res = await fetchWithTimeout(
      ctx.fetchImpl,
      `${API}/repos/${config.repo}/releases?per_page=15`,
      { method: "GET", headers: githubHeaders(token, "application/vnd.github+json") },
      token,
      "releases list"
    );
    if (!res.ok) {
      throw await classifyUpstreamError(res, token, "releases list");
    }
    const releases = (await res.json()) as unknown;
    if (!Array.isArray(releases)) {
      throw new UpdateGitHubError(502, "GITHUB_UPSTREAM_ERROR", "Unexpected releases payload from GitHub.");
    }

    const candidates = (releases as GitHubRelease[]).filter(
      (r) =>
        r &&
        typeof r.tag_name === "string" &&
        !r.draft &&
        !r.prerelease &&
        Array.isArray(r.assets) &&
        r.assets.some((a) => a.name === MANIFEST_ASSET_NAME)
    );

    if (candidates.length === 0) {
      return jsonOk({
        update_available: false,
        current_version_code: currentVersionCode,
        latest: null,
        message: "No published ACI self-update release found yet.",
      });
    }

    let best: ValidatedUpdateManifest | null = null;
    let lastValidationError: UpdateGitHubError | null = null;
    for (const release of candidates) {
      try {
        const { manifest } = await fetchReleaseManifest(ctx.fetchImpl, release, token);
        if (!best || manifest.version_code > best.version_code) {
          best = manifest;
        }
      } catch (err) {
        if (
          err instanceof UpdateGitHubError &&
          (err.code === "INVALID_UPDATE_MANIFEST" || err.code === "UPDATE_ASSET_MISMATCH")
        ) {
          lastValidationError = err;
          continue;
        }
        throw err;
      }
    }

    if (!best) {
      throw lastValidationError ?? new UpdateGitHubError(502, "INVALID_UPDATE_MANIFEST", "No valid update manifest found.");
    }

    const updateAvailable =
      currentVersionCode !== null ? best.version_code > currentVersionCode : false;

    return jsonOk({
      update_available: updateAvailable,
      current_version_code: currentVersionCode,
      latest: best,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleDownloadUpdateApk(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const tag = (ctx.params.tag ?? "").trim();
  if (!TAG_PATTERN.test(tag) || tag.includes("..")) {
    return jsonError(400, "INVALID_RELEASE_TAG", "Release tag parameter is invalid.");
  }

  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured || !config.repo) {
    return jsonError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "Self-update service is not configured on the Worker (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  const token = getGitHubToken(ctx.env);

  try {
    const res = await fetchWithTimeout(
      ctx.fetchImpl,
      `${API}/repos/${config.repo}/releases/tags/${encodeURIComponent(tag)}`,
      { method: "GET", headers: githubHeaders(token, "application/vnd.github+json") },
      token,
      `release lookup (${tag})`
    );
    if (!res.ok) {
      throw await classifyUpstreamError(res, token, `release lookup (${tag})`);
    }
    const release = (await res.json()) as GitHubRelease;
    if (release.draft || release.prerelease) {
      return jsonError(404, "UPDATE_NOT_FOUND", `Release ${tag} is not a published stable release.`);
    }

    const { manifest, apkAsset } = await fetchReleaseManifest(ctx.fetchImpl, release, token);
    const apkResponse = await fetchPrivateReleaseAsset(
      ctx.fetchImpl,
      apkAsset.url,
      token,
      `APK fetch (${tag})`
    );

    const headers = new Headers();
    headers.set("Content-Type", "application/vnd.android.package-archive");
    headers.set("Content-Disposition", `attachment; filename="${manifest.apk_filename}"`);
    headers.set("Content-Length", String(manifest.apk_size_bytes));
    headers.set("X-ACI-APK-SHA256", manifest.apk_sha256);
    headers.set("X-ACI-Version-Code", String(manifest.version_code));
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");

    return new Response(apkResponse.body, {
      status: 200,
      headers,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
