import { getGitHubToken, inspectGitHubConfig, type Env } from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const API = "https://api.github.com";
const MAX_DOCUMENT_BYTES = 256 * 1024;
const MAX_LIST_ITEMS = 100;
const REQUEST_TIMEOUT_MS = 20_000;

class KnowledgeGitHubError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "KnowledgeGitHubError";
  }
}

function encodeRef(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

function encodeRepoPath(repoPath: string): string {
  return repoPath.split("/").map(encodeURIComponent).join("/");
}

function knowledgeBranch(env: Env): string {
  const branch = env.GITHUB_KNOWLEDGE_BRANCH?.trim() || "aci-knowledge";
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(branch) ||
    branch.includes("..") ||
    branch.startsWith("/") ||
    branch.endsWith("/")
  ) {
    throw new KnowledgeGitHubError(
      500,
      "GITHUB_KNOWLEDGE_BRANCH_INVALID",
      "Configured GITHUB_KNOWLEDGE_BRANCH name is invalid."
    );
  }
  return branch;
}

function redactToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[REDACTED]");
}

function parseRetryAfter(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")?.trim();
  if (raw) {
    const seconds = Number.parseInt(raw, 10);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }
  const resetRaw = headers.get("x-ratelimit-reset")?.trim();
  if (resetRaw) {
    const resetEpoch = Number.parseInt(resetRaw, 10);
    if (Number.isFinite(resetEpoch)) {
      const delta = Math.ceil(resetEpoch - Date.now() / 1000);
      if (delta > 0) return delta;
    }
  }
  return undefined;
}

function buildGitHubHeaders(token: string, hasBody: boolean): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ACI-Knowledge-Storage/1.0",
    ...(hasBody ? { "Content-Type": "application/json; charset=utf-8" } : {}),
  };
}

async function classifyGitHubHttpError(
  response: Response,
  token: string,
  context: string
): Promise<KnowledgeGitHubError> {
  const status = response.status;
  const rawBody = await response.text().catch(() => "");
  let detail = "";
  try {
    const parsed = JSON.parse(rawBody) as { message?: string };
    if (typeof parsed.message === "string") {
      detail = redactToken(parsed.message.slice(0, 240), token);
    }
  } catch {
    detail = redactToken(rawBody.slice(0, 200).trim(), token);
  }

  const remaining = response.headers.get("x-ratelimit-remaining")?.trim();
  const isRateLimited =
    status === 429 ||
    (status === 403 &&
      (remaining === "0" || detail.toLowerCase().includes("rate limit")));

  if (status === 401) {
    return new KnowledgeGitHubError(
      401,
      "GITHUB_UNAUTHORIZED",
      `GitHub rejected the server-side ACI_GH_TOKEN credential during ${context}. Check that the token is valid and not expired.`
    );
  }
  if (isRateLimited) {
    const retryAfter = parseRetryAfter(response.headers);
    const waitHint = retryAfter ? ` Retry after ~${retryAfter}s.` : "";
    return new KnowledgeGitHubError(
      429,
      "GITHUB_RATE_LIMITED",
      `GitHub API rate limit reached during ${context}.${waitHint}`,
      retryAfter
    );
  }
  if (status === 403) {
    return new KnowledgeGitHubError(
      403,
      "GITHUB_FORBIDDEN",
      `GitHub denied permission during ${context}. Verify ACI_GH_TOKEN grants Contents read/write access to the configured repository.`
    );
  }
  if (status === 404) {
    return new KnowledgeGitHubError(
      404,
      "GITHUB_NOT_FOUND",
      context === "document lookup"
        ? "Knowledge document was not found."
        : `GitHub resource not found during ${context}. Verify repository name and branch.`
    );
  }
  if (status === 409) {
    return new KnowledgeGitHubError(
      409,
      "GITHUB_CONFLICT",
      "GitHub rejected the write because the document changed concurrently. Refresh and retry."
    );
  }
  if (status === 422) {
    const suffix = detail ? `: ${detail}` : ".";
    return new KnowledgeGitHubError(
      422,
      "GITHUB_VALIDATION_FAILED",
      `GitHub validation failed during ${context}${suffix}`
    );
  }
  return new KnowledgeGitHubError(
    502,
    "GITHUB_UPSTREAM_ERROR",
    `GitHub API returned HTTP ${status} during ${context}.`
  );
}

async function githubFetchJson<T>(
  env: Env,
  fetchImpl: typeof fetch,
  repoPathSuffix: string,
  options: {
    method?: string;
    body?: Record<string, unknown>;
    context: string;
  }
): Promise<T> {
  const config = inspectGitHubConfig(env);
  const token = getGitHubToken(env);
  if (!config.configured || !config.repo || !token) {
    throw new KnowledgeGitHubError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "GitHub knowledge storage is not configured on this Worker (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  const [owner, repo] = config.repo.split("/");
  const url = `${API}/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}${repoPathSuffix}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: options.method ?? "GET",
      headers: buildGitHubHeaders(token, Boolean(options.body)),
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw await classifyGitHubHttpError(response, token, options.context);
    }
    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof KnowledgeGitHubError) throw err;
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new KnowledgeGitHubError(
      502,
      isAbort ? "GITHUB_TIMEOUT" : "GITHUB_NETWORK_ERROR",
      isAbort
        ? `GitHub request timed out during ${options.context}.`
        : `Unable to reach GitHub API during ${options.context}.`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function ensureKnowledgeBranch(
  env: Env,
  fetchImpl: typeof fetch,
  config: ReturnType<typeof inspectGitHubConfig>
): Promise<{ branch: string; commitSha: string }> {
  const branch = knowledgeBranch(env);
  try {
    const existing = await githubFetchJson<{ object?: { sha?: string } }>(
      env,
      fetchImpl,
      `/git/ref/heads/${encodeRef(branch)}`,
      { context: `branch lookup (${branch})` }
    );
    if (!existing.object?.sha) {
      throw new KnowledgeGitHubError(
        502,
        "GITHUB_BRANCH_REF_INVALID",
        `GitHub branch "${branch}" returned no commit SHA.`
      );
    }
    return { branch, commitSha: existing.object.sha };
  } catch (err) {
    if (!(err instanceof KnowledgeGitHubError) || err.code !== "GITHUB_NOT_FOUND") {
      throw err;
    }
  }

  const baseRef = await githubFetchJson<{ object?: { sha?: string } }>(
    env,
    fetchImpl,
    `/git/ref/heads/${encodeRef(config.baseBranch)}`,
    { context: `base branch lookup (${config.baseBranch})` }
  );
  const baseSha = baseRef.object?.sha;
  if (!baseSha) {
    throw new KnowledgeGitHubError(
      502,
      "GITHUB_BASE_REF_INVALID",
      `Base branch "${config.baseBranch}" returned no commit SHA.`
    );
  }

  try {
    await githubFetchJson(env, fetchImpl, "/git/refs", {
      method: "POST",
      body: { ref: `refs/heads/${branch}`, sha: baseSha },
      context: `branch creation (${branch})`,
    });
    return { branch, commitSha: baseSha };
  } catch (err) {
    // Handle concurrent branch creation race (GitHub returns 422 when ref already exists)
    if (err instanceof KnowledgeGitHubError && err.statusCode === 422) {
      const recheck = await githubFetchJson<{ object?: { sha?: string } }>(
        env,
        fetchImpl,
        `/git/ref/heads/${encodeRef(branch)}`,
        { context: `branch recheck (${branch})` }
      );
      if (recheck.object?.sha) {
        return { branch, commitSha: recheck.object.sha };
      }
    }
    throw err;
  }
}

function normalizeKnowledgePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value || value.length > 180) return null;
  try {
    for (let i = 0; i < 3; i++) {
      const decoded = decodeURIComponent(value);
      if (decoded === value) break;
      value = decoded;
    }
  } catch {
    return null;
  }
  if (/[\\\x00-\x1f\x7f]/.test(value) || value.startsWith("/") || value.endsWith("/")) {
    return null;
  }
  const parts = value.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || !/^[A-Za-z0-9._ -]{1,80}$/.test(p))) {
    return null;
  }
  if (!/\.(md|txt|json|csv)$/i.test(value)) return null;
  return parts.join("/");
}

function secretDetected(value: string, configuredSecrets: string[] = []): boolean {
  const patterns = [
    /\bgh[pousr]_[0-9A-Za-z]{30,}\b/,
    /\bgithub_pat_[0-9A-Za-z_]{30,}\b/,
    /\bAIza[0-9A-Za-z_-]{32,}\b/,
    /\bGOCSPX-[0-9A-Za-z_-]{20,}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bsk-[0-9A-Za-z_-]{24,}\b/,
  ];
  if (patterns.some((pattern) => pattern.test(value))) return true;
  return configuredSecrets.some((secret) => secret.length >= 12 && value.includes(secret));
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function ownerPath(ownerId: string, relativePath: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)) {
    throw new KnowledgeGitHubError(400, "INVALID_OWNER_ID", "Owner identifier is invalid.");
  }
  return `aci-data/${ownerId}/${relativePath}`;
}

function errorResponse(error: unknown): Response {
  if (error instanceof KnowledgeGitHubError) {
    const headers =
      error.retryAfterSeconds !== undefined
        ? { "Retry-After": String(error.retryAfterSeconds) }
        : undefined;
    return jsonError(error.statusCode, error.code, error.message, headers);
  }
  return jsonError(502, "GITHUB_STORAGE_ERROR", "GitHub knowledge storage request failed.");
}

export async function handleListKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) {
    return jsonError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "GitHub knowledge storage is not configured (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  try {
    const { branch, commitSha } = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const tree = await githubFetchJson<{
      tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
      truncated?: boolean;
    }>(ctx.env, ctx.fetchImpl, `/git/trees/${encodeURIComponent(commitSha)}?recursive=1`, {
      context: "knowledge listing",
    });
    const prefix = `aci-data/${auth.owner.ownerId}/`;
    const items = (tree.tree ?? [])
      .filter((entry) => entry.type === "blob" && entry.path?.startsWith(prefix))
      .slice(0, MAX_LIST_ITEMS)
      .map((entry) => ({
        path: entry.path!.slice(prefix.length),
        size_bytes: Number(entry.size ?? 0),
        sha: entry.sha ?? null,
      }));
    return jsonOk({
      provider: "github",
      repository: config.repo,
      branch,
      items,
      truncated: Boolean(tree.truncated),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleReadKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const path = normalizeKnowledgePath(ctx.url.searchParams.get("path"));
  if (!path) {
    return jsonError(
      400,
      "INVALID_KNOWLEDGE_PATH",
      "path must be a safe .md, .txt, .json, or .csv relative path."
    );
  }
  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) {
    return jsonError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "GitHub knowledge storage is not configured (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  try {
    const { branch } = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const repoPath = ownerPath(auth.owner.ownerId, path);
    const data = await githubFetchJson<{
      path: string;
      sha: string;
      content: string;
      encoding: string;
      size?: number;
    }>(ctx.env, ctx.fetchImpl, `/contents/${encodeRepoPath(repoPath)}?ref=${encodeURIComponent(branch)}`, {
      context: "document lookup",
    });
    if (data.encoding !== "base64" || typeof data.content !== "string") {
      return jsonError(422, "UNSUPPORTED_CONTENT", "Only UTF-8 text knowledge files are supported.");
    }
    const binary = atob(data.content.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
      return jsonError(413, "DOCUMENT_TOO_LARGE", "Knowledge document exceeds the 256 KiB read limit.");
    }
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return jsonOk({
      path,
      content,
      sha: data.sha,
      size_bytes: bytes.byteLength,
      branch,
      repository: config.repo,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleWriteKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<{ path?: unknown; content?: unknown; expected_sha?: unknown }>(
    ctx.request
  );
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const path = normalizeKnowledgePath(parsed.data.path);
  if (!path) {
    return jsonError(
      400,
      "INVALID_KNOWLEDGE_PATH",
      "path must be a safe .md, .txt, .json, or .csv relative path."
    );
  }
  if (typeof parsed.data.content !== "string") {
    return jsonError(400, "INVALID_CONTENT", "content must be UTF-8 text.");
  }
  const bytes = new TextEncoder().encode(parsed.data.content);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    return jsonError(413, "DOCUMENT_TOO_LARGE", "Knowledge document exceeds the 256 KiB write limit.");
  }
  const configuredSecrets = [
    getGitHubToken(ctx.env),
    ctx.env.GEMINI_API_KEY ?? "",
    ctx.env.TOKEN_ENCRYPTION_KEY ?? "",
    ctx.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    ctx.env.ACI_BOOTSTRAP_SECRET ?? "",
  ].filter((s) => s.trim().length > 0);
  if (secretDetected(parsed.data.content, configuredSecrets)) {
    return jsonError(
      422,
      "POSSIBLE_SECRET_BLOCKED",
      "Content resembles a credential or private key and was not stored."
    );
  }

  const rawExpectedSha = parsed.data.expected_sha;
  const expectedSha =
    rawExpectedSha === undefined || rawExpectedSha === null ? undefined : rawExpectedSha;
  if (
    expectedSha !== undefined &&
    (typeof expectedSha !== "string" || !/^[a-f0-9]{40}$/i.test(expectedSha))
  ) {
    return jsonError(
      400,
      "INVALID_EXPECTED_SHA",
      "expected_sha must be the 40-character Git blob SHA when updating an existing file."
    );
  }

  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) {
    return jsonError(
      503,
      "GITHUB_NOT_CONFIGURED",
      "GitHub knowledge storage is not configured (requires ACI_GH_TOKEN and GITHUB_REPO)."
    );
  }
  try {
    const { branch } = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const repoPath = ownerPath(auth.owner.ownerId, path);
    const existing = await (async () => {
      try {
        return await githubFetchJson<{ sha: string }>(
          ctx.env,
          ctx.fetchImpl,
          `/contents/${encodeRepoPath(repoPath)}?ref=${encodeURIComponent(branch)}`,
          { context: "document lookup" }
        );
      } catch (error) {
        if (error instanceof KnowledgeGitHubError && error.code === "GITHUB_NOT_FOUND") {
          return null;
        }
        throw error;
      }
    })();

    if (existing && !expectedSha) {
      return jsonError(
        409,
        "EXPECTED_SHA_REQUIRED",
        "Document already exists; read it first and supply expected_sha to prevent overwriting concurrent changes."
      );
    }
    if (!existing && expectedSha) {
      return jsonError(
        409,
        "DOCUMENT_NOT_FOUND",
        "Cannot update a missing document with expected_sha."
      );
    }
    if (existing && expectedSha && existing.sha.toLowerCase() !== expectedSha.toLowerCase()) {
      return jsonError(
        409,
        "STALE_DOCUMENT_VERSION",
        "Document changed since it was read. Read the latest version before updating."
      );
    }

    const encodedContent = bytesToBase64(bytes);
    const result = await githubFetchJson<{ content?: { sha?: string }; commit?: { sha?: string } }>(
      ctx.env,
      ctx.fetchImpl,
      `/contents/${encodeRepoPath(repoPath)}`,
      {
        method: "PUT",
        body: {
          message: `ACI knowledge: ${existing ? "update" : "save"} ${path}`,
          content: encodedContent,
          branch,
          ...(existing ? { sha: existing.sha } : {}),
        },
        context: existing ? "document update" : "document save",
      }
    );
    return jsonOk(
      {
        saved: true,
        provider: "github",
        repository: config.repo,
        branch,
        path,
        sha: result.content?.sha ?? null,
        commit_sha: result.commit?.sha ?? null,
        size_bytes: bytes.byteLength,
      },
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}
