import { getGitHubToken, inspectGitHubConfig, type Env } from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const API = "https://api.github.com";
const MAX_DOCUMENT_BYTES = 256 * 1024;
const MAX_LIST_ITEMS = 100;

function knowledgeBranch(env: Env): string {
  const branch = env.GITHUB_KNOWLEDGE_BRANCH?.trim() || "aci-knowledge";
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(branch) || branch.includes("..") || branch.startsWith("/") || branch.endsWith("/")) {
    throw new Error("GITHUB_KNOWLEDGE_BRANCH_INVALID");
  }
  return branch;
}

async function ensureKnowledgeBranch(env: Env, fetchImpl: typeof fetch, config: ReturnType<typeof inspectGitHubConfig>): Promise<string> {
  const branch = knowledgeBranch(env);
  const [owner, repo] = config.repo!.split("/");
  const base = `${API}/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}`;
  const headers = { Authorization: `Bearer ${getGitHubToken(env)}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ACI-Knowledge-Storage/1.0" };
  const refUrl = `${base}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  const existing = await fetchImpl(refUrl, { headers });
  if (existing.ok) return branch;
  if (existing.status !== 404) throw new Error(`GITHUB_UPSTREAM_${existing.status}`);
  const baseResponse = await fetchImpl(`${base}/git/ref/heads/${config.baseBranch.split("/").map(encodeURIComponent).join("/")}`, { headers });
  if (!baseResponse.ok) throw new Error(`GITHUB_UPSTREAM_${baseResponse.status}`);
  const baseRef = await baseResponse.json() as { object?: { sha?: string } };
  if (!baseRef.object?.sha) throw new Error("GITHUB_BASE_REF_INVALID");
  const created = await fetchImpl(`${base}/git/refs`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseRef.object.sha }) });
  if (!created.ok && created.status !== 422) throw new Error(`GITHUB_UPSTREAM_${created.status}`);
  return branch;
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
  } catch { return null; }
  if (/[\\\x00-\x1f\x7f]/.test(value) || value.startsWith("/") || value.endsWith("/")) return null;
  const parts = value.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || !/^[A-Za-z0-9._ -]{1,80}$/.test(p))) return null;
  if (!/\.(md|txt|json|csv)$/i.test(value)) return null;
  return parts.join("/");
}

function secretDetected(value: string): boolean {
  return [
    /\bgh[pousr]_[0-9A-Za-z]{30,}\b/,
    /\bgithub_pat_[0-9A-Za-z_]{30,}\b/,
    /\bAIza[0-9A-Za-z_-]{32,}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bsk-[0-9A-Za-z_-]{24,}\b/,
  ].some((pattern) => pattern.test(value));
}

async function githubRequest<T>(env: Env, path: string, method = "GET", body?: Record<string, unknown>): Promise<T> {
  const config = inspectGitHubConfig(env);
  if (!config.configured || !config.repo || !getGitHubToken(env)) throw new Error("GITHUB_NOT_CONFIGURED");
  const [owner, repo] = config.repo.split("/");
  const response = await fetch(`${API}/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ACI-Knowledge-Storage/1.0",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const status = response.status;
    if (status === 404) throw new Error("GITHUB_NOT_FOUND");
    if (status === 401 || status === 403) throw new Error("GITHUB_PERMISSION_OR_AUTH_ERROR");
    if (status === 409 || status === 422) throw new Error("GITHUB_CONFLICT_OR_VALIDATION_ERROR");
    throw new Error(`GITHUB_UPSTREAM_${status}`);
  }
  return await response.json() as T;
}

function errorResponse(error: unknown): Response {
  const code = error instanceof Error ? error.message : "";
  if (code === "GITHUB_NOT_CONFIGURED") return jsonError(503, code, "GitHub storage is not configured on this Worker.");
  if (code === "GITHUB_NOT_FOUND") return jsonError(404, code, "Knowledge document was not found.");
  if (code === "GITHUB_PERMISSION_OR_AUTH_ERROR") return jsonError(502, code, "GitHub rejected the configured server-side credential or its permissions.");
  if (code === "GITHUB_CONFLICT_OR_VALIDATION_ERROR") return jsonError(409, code, "GitHub rejected the write because the file changed or the request was invalid. Refresh and retry.");
  return jsonError(502, "GITHUB_STORAGE_ERROR", "GitHub knowledge storage request failed.");
}

function ownerPath(ownerId: string, relativePath: string): string {
  return `aci-data/${ownerId}/${relativePath}`;
}

export async function handleListKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) return jsonError(503, "GITHUB_NOT_CONFIGURED", "GitHub storage is not configured.");
  try {
    const [owner, repo] = config.repo!.split("/");
    const branch = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const ref = encodeURIComponent(branch);
    const response = await fetch(`${API}/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}/git/trees/${ref}?recursive=1`, {
      headers: { Authorization: `Bearer ${getGitHubToken(ctx.env)}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ACI-Knowledge-Storage/1.0" },
    });
    if (!response.ok) throw new Error(response.status === 404 ? "GITHUB_NOT_FOUND" : `GITHUB_UPSTREAM_${response.status}`);
    const tree = await response.json() as { tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>; truncated?: boolean };
    const prefix = `aci-data/${auth.owner.ownerId}/`;
    const items = (tree.tree ?? []).filter((entry) => entry.type === "blob" && entry.path?.startsWith(prefix))
      .slice(0, MAX_LIST_ITEMS)
      .map((entry) => ({ path: entry.path!.slice(prefix.length), size_bytes: Number(entry.size ?? 0), sha: entry.sha ?? null }));
    return jsonOk({ provider: "github", repository: config.repo, branch, items, truncated: Boolean(tree.truncated) });
  } catch (error) { return errorResponse(error); }
}

export async function handleReadKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const path = normalizeKnowledgePath(ctx.url.searchParams.get("path"));
  if (!path) return jsonError(400, "INVALID_KNOWLEDGE_PATH", "path must be a safe .md, .txt, .json, or .csv relative path.");
  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) return jsonError(503, "GITHUB_NOT_CONFIGURED", "GitHub storage is not configured.");
  try {
    const branch = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const data = await githubRequest<{ path: string; sha: string; content: string; encoding: string }>(
      ctx.env, `/contents/${ownerPath(auth.owner.ownerId, path).split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`
    );
    if (data.encoding !== "base64" || typeof data.content !== "string") return jsonError(422, "UNSUPPORTED_CONTENT", "Only UTF-8 text knowledge files are supported.");
    const binary = atob(data.content.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (bytes.byteLength > MAX_DOCUMENT_BYTES) return jsonError(413, "DOCUMENT_TOO_LARGE", "Knowledge document exceeds the 256 KiB read limit.");
    return jsonOk({ path, content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes), sha: data.sha, size_bytes: bytes.byteLength });
  } catch (error) { return errorResponse(error); }
}

export async function handleWriteKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<{ path?: unknown; content?: unknown; expected_sha?: unknown }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const path = normalizeKnowledgePath(parsed.data.path);
  if (!path) return jsonError(400, "INVALID_KNOWLEDGE_PATH", "path must be a safe .md, .txt, .json, or .csv relative path.");
  if (typeof parsed.data.content !== "string") return jsonError(400, "INVALID_CONTENT", "content must be UTF-8 text.");
  const bytes = new TextEncoder().encode(parsed.data.content);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) return jsonError(413, "DOCUMENT_TOO_LARGE", "Knowledge document exceeds the 256 KiB write limit.");
  if (secretDetected(parsed.data.content)) return jsonError(422, "POSSIBLE_SECRET_BLOCKED", "Content resembles a credential or private key and was not stored.");
  if (parsed.data.expected_sha !== undefined && (typeof parsed.data.expected_sha !== "string" || !/^[a-f0-9]{40}$/i.test(parsed.data.expected_sha))) {
    return jsonError(400, "INVALID_EXPECTED_SHA", "expected_sha must be the current Git blob SHA when updating an existing file.");
  }
  const config = inspectGitHubConfig(ctx.env);
  if (!config.configured) return jsonError(503, "GITHUB_NOT_CONFIGURED", "GitHub storage is not configured.");
  try {
    const branch = await ensureKnowledgeBranch(ctx.env, ctx.fetchImpl, config);
    const repoPath = ownerPath(auth.owner.ownerId, path);
    const existing = await (async () => {
      try {
        return await githubRequest<{ sha: string }>(ctx.env, `/contents/${repoPath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`);
      } catch (error) {
        if (error instanceof Error && error.message === "GITHUB_NOT_FOUND") return null;
        throw error;
      }
    })();
    if (existing && !parsed.data.expected_sha) return jsonError(409, "EXPECTED_SHA_REQUIRED", "Document already exists; read it first and supply expected_sha to prevent overwriting concurrent changes.");
    if (!existing && parsed.data.expected_sha) return jsonError(409, "DOCUMENT_NOT_FOUND", "Cannot update a missing document with expected_sha.");
    if (existing && existing.sha !== parsed.data.expected_sha) return jsonError(409, "STALE_DOCUMENT_VERSION", "Document changed since it was read. Read the latest version before updating.");
    const content = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
    const result = await githubRequest<{ content?: { sha?: string }; commit?: { sha?: string } }>(
      ctx.env,
      `/contents/${repoPath.split("/").map(encodeURIComponent).join("/")}`,
      "PUT",
      { message: `ACI knowledge: ${existing ? "update" : "save"} ${path}`, content, branch, ...(existing ? { sha: existing.sha } : {}) }
    );
    return jsonOk({ saved: true, provider: "github", path, sha: result.content?.sha ?? null, commit_sha: result.commit?.sha ?? null, size_bytes: bytes.byteLength }, 201);
  } catch (error) { return errorResponse(error); }
}
