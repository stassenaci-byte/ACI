import { getGitHubToken, inspectGitHubConfig, type Env } from "../env.js";
import {
  evaluateCodeChangesSafety,
  isProtectedBranch,
  normalizeRepoPath,
  matchProtectedRepoPath,
  sanitizeSecretText,
  validateIsolatedBranchName,
  type FileChangeCandidate,
} from "../ai/improvement-safety.js";

const GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 20_000;

export class GitHubIntegrationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "GitHubIntegrationError";
  }
}

export interface GitHubConnectionResult {
  connected: boolean;
  repo: string;
  defaultBranch: string;
  privateRepo: boolean;
  permissions: {
    pull: boolean;
    push: boolean;
    admin: boolean;
  };
  baseBranchSha: string | null;
}

export interface GitHubTreeEntry {
  path: string;
  type: "blob" | "tree";
  sha: string;
  size: number;
}

export interface GitHubCheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string | null;
  summary: string | null;
}

export interface GitHubPullRequestResult {
  number: number;
  url: string;
  state: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  draft: boolean;
  headSha?: string | null;
  baseSha?: string | null;
  mergeable?: boolean | null;
}

export interface GitHubPullRequestFilesResult {
  files: string[];
  incomplete: boolean;
}

export interface GitHubCompareResult {
  status: string;
  aheadBy: number;
  behindBy: number;
  totalCommits: number;
  baseCommitSha: string | null;
}

export interface GitHubWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  headSha: string;
  htmlUrl: string | null;
  event: string | null;
}

export interface GitHubWorkflowJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string | null;
  failedSteps: string[];
}

export interface GitHubBoundedReadResult {
  files: Array<{ path: string; sha: string; content: string; sizeBytes: number }>;
  skipped: Array<{ path: string; reason: string }>;
  totalBytes: number;
}

function assertSafeRepo(repo: string): [string, string] {
  const match = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/.exec(repo.trim());
  if (!match) {
    throw new GitHubIntegrationError(
      400,
      "GITHUB_INVALID_REPO",
      "GITHUB_REPO must be formatted as owner/repository."
    );
  }
  return [match[1]!, match[2]!];
}

function encodeRef(branch: string): string {
  return branch
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function mapGitHubError(status: number, bodyText: string, token: string): GitHubIntegrationError {
  const sanitized = sanitizeSecretText(bodyText.slice(0, 400), [token]);
  let message = `GitHub API returned HTTP ${status}.`;
  try {
    const parsed = JSON.parse(bodyText) as { message?: string };
    if (parsed.message) {
      message = sanitizeSecretText(parsed.message, [token]);
    }
  } catch {
    if (sanitized.trim()) message = sanitized.trim();
  }
  if (status === 401) {
    return new GitHubIntegrationError(401, "GITHUB_UNAUTHORIZED", `GitHub authentication failed: ${message}`);
  }
  if (status === 403) {
    const isRateLimit = message.toLowerCase().includes("rate limit");
    return new GitHubIntegrationError(
      isRateLimit ? 429 : 403,
      isRateLimit ? "GITHUB_RATE_LIMITED" : "GITHUB_FORBIDDEN",
      `GitHub permission or rate-limit error: ${message}`
    );
  }
  if (status === 404) {
    return new GitHubIntegrationError(404, "GITHUB_NOT_FOUND", `GitHub resource not found: ${message}`);
  }
  if (status === 422) {
    return new GitHubIntegrationError(422, "GITHUB_VALIDATION_FAILED", `GitHub validation error: ${message}`);
  }
  return new GitHubIntegrationError(502, "GITHUB_UPSTREAM_ERROR", message);
}

export class GitHubClient {
  private readonly token: string;
  private readonly repo: string;
  private readonly owner: string;
  private readonly repoName: string;
  readonly baseBranch: string;
  private readonly fetchImpl: typeof fetch;

  constructor(env: Env, fetchImpl: typeof fetch = fetch) {
    const status = inspectGitHubConfig(env);
    if (!status.configured || !status.repo) {
      throw new GitHubIntegrationError(
        503,
        "GITHUB_NOT_CONFIGURED",
        `GitHub integration is not configured. Missing: ${status.missing.join(", ")}.`
      );
    }
    this.token = getGitHubToken(env);
    this.repo = status.repo;
    const [owner, repoName] = assertSafeRepo(status.repo);
    this.owner = owner;
    this.repoName = repoName;
    this.baseBranch = status.baseBranch;
    this.fetchImpl = fetchImpl;
  }

  private async requestJson<T>(
    path: string,
    init?: {
      method?: string;
      body?: Record<string, unknown>;
    }
  ): Promise<T> {
    if (!path.startsWith("/")) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PATH", "Invalid GitHub API path.");
    }
    const url = new URL(`${GITHUB_API_BASE}${path}`);
    if (url.origin !== GITHUB_API_BASE) {
      throw new GitHubIntegrationError(400, "GITHUB_SSRF_BLOCKED", "Refusing non-GitHub API origin.");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const fetchRequest = this.fetchImpl;
      const res = await fetchRequest(url.toString(), {
        method: init?.method ?? "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "User-Agent": "ACI-Self-Improvement-Engine/1.0",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(init?.body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
        },
        body: init?.body ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw mapGitHubError(res.status, text, this.token);
      }
      return (text ? JSON.parse(text) : {}) as T;
    } catch (err) {
      if (err instanceof GitHubIntegrationError) throw err;
      const msg = err instanceof Error ? sanitizeSecretText(err.message, [this.token]) : "Network error";
      throw new GitHubIntegrationError(502, "GITHUB_NETWORK_ERROR", `GitHub request failed: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async requestText(
    path: string,
    init?: {
      method?: string;
      accept?: string;
      maxBytes?: number;
    }
  ): Promise<string> {
    if (!path.startsWith("/")) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PATH", "Invalid GitHub API path.");
    }
    const url = new URL(`${GITHUB_API_BASE}${path}`);
    if (url.origin !== GITHUB_API_BASE) {
      throw new GitHubIntegrationError(400, "GITHUB_SSRF_BLOCKED", "Refusing non-GitHub API origin.");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const fetchRequest = this.fetchImpl;
      const res = await fetchRequest(url.toString(), {
        method: init?.method ?? "GET",
        redirect: "manual",
        headers: {
          Accept: init?.accept ?? "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "User-Agent": "ACI-Self-Improvement-Engine/1.0",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: controller.signal,
      });

      // GitHub Actions log downloads redirect to short-lived object-storage URLs.
      // Never forward the GitHub bearer token to that second host.
      let response = res;
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get("location");
        if (!location) {
          throw new GitHubIntegrationError(502, "GITHUB_LOG_REDIRECT_MISSING", "GitHub log download redirect did not include a location.");
        }
        let redirectUrl: URL;
        try {
          redirectUrl = new URL(location, url);
        } catch {
          throw new GitHubIntegrationError(502, "GITHUB_LOG_REDIRECT_INVALID", "GitHub log download redirect URL was invalid.");
        }
        if (redirectUrl.protocol !== "https:" || redirectUrl.username || redirectUrl.password) {
          throw new GitHubIntegrationError(502, "GITHUB_LOG_REDIRECT_BLOCKED", "GitHub log download redirect did not use a safe HTTPS URL.");
        }
        response = await fetchRequest(redirectUrl.toString(), {
          method: "GET",
          redirect: "follow",
          headers: { Accept: init?.accept ?? "application/vnd.github+json" },
          signal: controller.signal,
        });
      }

      const text = await response.text();
      if (!response.ok) {
        throw mapGitHubError(response.status, text, this.token);
      }
      const cap = init?.maxBytes ?? 64_000;
      return sanitizeSecretText(text.slice(0, cap), [this.token]);
    } catch (err) {
      if (err instanceof GitHubIntegrationError) throw err;
      const msg = err instanceof Error ? sanitizeSecretText(err.message, [this.token]) : "Network error";
      throw new GitHubIntegrationError(502, "GITHUB_NETWORK_ERROR", `GitHub request failed: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private repoPath(suffix: string): string {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repoName)}${suffix}`;
  }

  async checkConnection(): Promise<GitHubConnectionResult> {
    const repoInfo = await this.requestJson<{
      full_name?: string;
      default_branch?: string;
      private?: boolean;
      permissions?: { pull?: boolean; push?: boolean; admin?: boolean };
    }>(this.repoPath(""));

    let baseBranchSha: string | null = null;
    try {
      const ref = await this.requestJson<{ object?: { sha?: string } }>(
        this.repoPath(`/git/ref/heads/${encodeRef(this.baseBranch)}`)
      );
      baseBranchSha = ref.object?.sha ?? null;
    } catch {
      baseBranchSha = null;
    }

    return {
      connected: true,
      repo: repoInfo.full_name ?? this.repo,
      defaultBranch: repoInfo.default_branch ?? this.baseBranch,
      privateRepo: Boolean(repoInfo.private),
      permissions: {
        pull: Boolean(repoInfo.permissions?.pull),
        push: Boolean(repoInfo.permissions?.push),
        admin: Boolean(repoInfo.permissions?.admin),
      },
      baseBranchSha,
    };
  }

  async getBranchHeadSha(branch: string): Promise<string> {
    const ref = await this.requestJson<{ object?: { sha?: string } }>(
      this.repoPath(`/git/ref/heads/${encodeRef(branch)}`)
    );
    if (!ref.object?.sha) {
      throw new GitHubIntegrationError(404, "GITHUB_BRANCH_NOT_FOUND", `Branch "${branch}" has no HEAD SHA.`);
    }
    return ref.object.sha;
  }

  async getRepoTree(branch = this.baseBranch): Promise<{
    branch: string;
    commitSha: string;
    entries: GitHubTreeEntry[];
    truncated: boolean;
  }> {
    const commitSha = await this.getBranchHeadSha(branch);
    const tree = await this.requestJson<{
      tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
      truncated?: boolean;
    }>(this.repoPath(`/git/trees/${encodeURIComponent(commitSha)}?recursive=1`));

    const entries: GitHubTreeEntry[] = [];
    for (const item of tree.tree ?? []) {
      if (!item.path || (item.type !== "blob" && item.type !== "tree") || !item.sha) continue;
      entries.push({
        path: item.path,
        type: item.type,
        sha: item.sha,
        size: Number(item.size ?? 0),
      });
    }

    return {
      branch,
      commitSha,
      entries,
      truncated: Boolean(tree.truncated),
    };
  }

  async readFile(filePath: string, ref = this.baseBranch): Promise<{ path: string; sha: string; content: string }> {
    const normalized = normalizeRepoPath(filePath);
    if (!normalized) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PATH", "Invalid repository file path.");
    }
    const encodedPath = normalized
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const data = await this.requestJson<{
      path?: string;
      sha?: string;
      content?: string;
      encoding?: string;
    }>(this.repoPath(`/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`));

    if (data.encoding === "base64" && typeof data.content === "string") {
      const cleaned = data.content.replace(/\s+/g, "");
      const binary = atob(cleaned);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return {
        path: data.path ?? normalized,
        sha: data.sha ?? "",
        content: new TextDecoder().decode(bytes),
      };
    }
    throw new GitHubIntegrationError(422, "GITHUB_UNSUPPORTED_ENCODING", "File content is not base64 UTF-8.");
  }

  async readFilesBounded(
    paths: string[],
    ref = this.baseBranch,
    options?: {
      maxFiles?: number;
      maxBytesPerFile?: number;
      maxTotalBytes?: number;
      extraSecrets?: string[];
    }
  ): Promise<GitHubBoundedReadResult> {
    const maxFiles = Math.max(1, Math.min(40, options?.maxFiles ?? 16));
    const maxBytesPerFile = Math.max(512, Math.min(120_000, options?.maxBytesPerFile ?? 40_000));
    const maxTotalBytes = Math.max(1024, Math.min(500_000, options?.maxTotalBytes ?? 180_000));
    const files: GitHubBoundedReadResult["files"] = [];
    const skipped: GitHubBoundedReadResult["skipped"] = [];
    let totalBytes = 0;

    for (const rawPath of paths.slice(0, maxFiles)) {
      const normalized = normalizeRepoPath(rawPath);
      if (!normalized) {
        skipped.push({ path: rawPath, reason: "invalid_path" });
        continue;
      }
      if (totalBytes >= maxTotalBytes) {
        skipped.push({ path: normalized, reason: "total_byte_budget_exhausted" });
        continue;
      }
      try {
        const fetched = await this.readFile(normalized, ref);
        const bytes = new TextEncoder().encode(fetched.content).byteLength;
        if (bytes > maxBytesPerFile) {
          skipped.push({ path: normalized, reason: `exceeds_max_file_bytes_${maxBytesPerFile}` });
          continue;
        }
        if (totalBytes + bytes > maxTotalBytes) {
          skipped.push({ path: normalized, reason: "would_exceed_total_byte_budget" });
          continue;
        }
        files.push({
          path: fetched.path,
          sha: fetched.sha,
          content: sanitizeSecretText(fetched.content, [this.token, ...(options?.extraSecrets ?? [])]),
          sizeBytes: bytes,
        });
        totalBytes += bytes;
      } catch (err) {
        const reason = err instanceof GitHubIntegrationError ? err.code : "read_failed";
        skipped.push({ path: normalized, reason });
      }
    }
    if (paths.length > maxFiles) {
      for (const extra of paths.slice(maxFiles, maxFiles + 20)) {
        skipped.push({ path: extra, reason: `exceeds_max_files_${maxFiles}` });
      }
    }
    return { files, skipped, totalBytes };
  }

  async compareCommits(base: string, head: string): Promise<GitHubCompareResult> {
    const res = await this.requestJson<{
      status?: string;
      ahead_by?: number;
      behind_by?: number;
      total_commits?: number;
      base_commit?: { sha?: string };
    }>(this.repoPath(`/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`));
    return {
      status: res.status ?? "unknown",
      aheadBy: Number(res.ahead_by ?? 0),
      behindBy: Number(res.behind_by ?? 0),
      totalCommits: Number(res.total_commits ?? 0),
      baseCommitSha: res.base_commit?.sha ?? null,
    };
  }

  async createIsolatedBranch(branchName: string, fromBranch = this.baseBranch): Promise<{
    branchName: string;
    commitSha: string;
  }> {
    const validation = validateIsolatedBranchName(branchName, this.baseBranch);
    if (!validation.valid) {
      throw new GitHubIntegrationError(403, "GITHUB_BRANCH_POLICY_BLOCKED", validation.reason ?? "Invalid branch.");
    }
    const sourceSha = await this.getBranchHeadSha(fromBranch);
    await this.requestJson(this.repoPath("/git/refs"), {
      method: "POST",
      body: {
        ref: `refs/heads/${branchName}`,
        sha: sourceSha,
      },
    });
    return { branchName, commitSha: sourceSha };
  }

  async commitFilesToIsolatedBranch(params: {
    branchName: string;
    commitMessage: string;
    changes: FileChangeCandidate[];
    expectedParentSha?: string;
    extraSecrets?: string[];
  }): Promise<{ commitSha: string; treeSha: string; filesCommitted: string[] }> {
    const validation = validateIsolatedBranchName(params.branchName, this.baseBranch);
    if (!validation.valid) {
      throw new GitHubIntegrationError(
        403,
        "GITHUB_BRANCH_POLICY_BLOCKED",
        validation.reason ?? "Direct commits to protected branches are blocked."
      );
    }

    const safety = evaluateCodeChangesSafety(params.changes, {
      extraSecrets: [this.token, ...(params.extraSecrets ?? [])],
    });
    if (safety.status === "blocked") {
      throw new GitHubIntegrationError(
        422,
        "SAFETY_POLICY_BLOCKED",
        `Commit blocked by safety guardrails: ${safety.findings.map((f) => f.message).join(" | ")}`
      );
    }

    const parentSha = await this.getBranchHeadSha(params.branchName);
    if (params.expectedParentSha && parentSha !== params.expectedParentSha) {
      throw new GitHubIntegrationError(
        409,
        "GITHUB_STALE_BASE_CONFLICT",
        `Branch "${params.branchName}" moved from ${params.expectedParentSha.slice(0, 7)} to ${parentSha.slice(0, 7)}. Refusing stale commit.`
      );
    }
    const parentCommit = await this.requestJson<{ tree?: { sha?: string } }>(
      this.repoPath(`/git/commits/${encodeURIComponent(parentSha)}`)
    );
    const baseTreeSha = parentCommit.tree?.sha;
    if (!baseTreeSha) {
      throw new GitHubIntegrationError(502, "GITHUB_TREE_ERROR", "Could not read base commit tree SHA.");
    }

    const treeItems: Array<{
      path: string;
      mode: string;
      type: "blob";
      sha: string | null;
    }> = [];
    const committedPaths: string[] = [];

    for (const change of params.changes) {
      const normalized = normalizeRepoPath(change.path)!;
      if (change.action === "delete") {
        treeItems.push({ path: normalized, mode: "100644", type: "blob", sha: null });
        committedPaths.push(normalized);
      } else if (change.action === "rename") {
        const fromNormalized = normalizeRepoPath(change.fromPath ?? "")!;
        const sourceContent =
          typeof change.content === "string"
            ? change.content
            : (await this.readFile(fromNormalized, params.branchName)).content;
        const blob = await this.requestJson<{ sha?: string }>(this.repoPath("/git/blobs"), {
          method: "POST",
          body: {
            content: sourceContent,
            encoding: "utf-8",
          },
        });
        if (!blob.sha) {
          throw new GitHubIntegrationError(502, "GITHUB_BLOB_ERROR", `Failed to create blob for ${normalized}.`);
        }
        treeItems.push({ path: fromNormalized, mode: "100644", type: "blob", sha: null });
        treeItems.push({ path: normalized, mode: "100644", type: "blob", sha: blob.sha });
        committedPaths.push(`${fromNormalized} -> ${normalized}`);
      } else {
        const blob = await this.requestJson<{ sha?: string }>(this.repoPath("/git/blobs"), {
          method: "POST",
          body: {
            content: change.content ?? "",
            encoding: "utf-8",
          },
        });
        if (!blob.sha) {
          throw new GitHubIntegrationError(502, "GITHUB_BLOB_ERROR", `Failed to create blob for ${normalized}.`);
        }
        treeItems.push({ path: normalized, mode: "100644", type: "blob", sha: blob.sha });
        committedPaths.push(normalized);
      }
    }

    const newTree = await this.requestJson<{ sha?: string }>(this.repoPath("/git/trees"), {
      method: "POST",
      body: {
        base_tree: baseTreeSha,
        tree: treeItems,
      },
    });
    if (!newTree.sha) {
      throw new GitHubIntegrationError(502, "GITHUB_TREE_ERROR", "Failed to create commit tree.");
    }

    const safeMessage = sanitizeSecretText(params.commitMessage.slice(0, 500), [this.token]);
    const commit = await this.requestJson<{ sha?: string }>(this.repoPath("/git/commits"), {
      method: "POST",
      body: {
        message: safeMessage,
        tree: newTree.sha,
        parents: [parentSha],
      },
    });
    if (!commit.sha) {
      throw new GitHubIntegrationError(502, "GITHUB_COMMIT_ERROR", "Failed to create commit.");
    }

    await this.requestJson(this.repoPath(`/git/refs/heads/${encodeRef(params.branchName)}`), {
      method: "PATCH",
      body: {
        sha: commit.sha,
        force: false,
      },
    });

    return { commitSha: commit.sha, treeSha: newTree.sha, filesCommitted: committedPaths };
  }

  async openPullRequest(params: {
    headBranch: string;
    title: string;
    body: string;
    draft?: boolean;
  }): Promise<GitHubPullRequestResult> {
    const validation = validateIsolatedBranchName(params.headBranch, this.baseBranch);
    if (!validation.valid) {
      throw new GitHubIntegrationError(
        403,
        "GITHUB_BRANCH_POLICY_BLOCKED",
        validation.reason ?? "PR head must be an isolated improvement branch."
      );
    }
    const pr = await this.requestJson<{
      number: number;
      html_url: string;
      state: string;
      title: string;
      draft?: boolean;
    }>(this.repoPath("/pulls"), {
      method: "POST",
      body: {
        title: sanitizeSecretText(params.title.slice(0, 120), [this.token]),
        body: sanitizeSecretText(params.body.slice(0, 8000), [this.token]),
        head: params.headBranch,
        base: this.baseBranch,
        draft: params.draft ?? true,
      },
    });

    return {
      number: pr.number,
      url: pr.html_url,
      state: pr.state,
      headBranch: params.headBranch,
      baseBranch: this.baseBranch,
      title: pr.title,
      draft: Boolean(pr.draft),
    };
  }

  async verifyRepositoryIdentity(): Promise<{ fullName: string; defaultBranch: string }> {
    const repo = await this.requestJson<{ full_name?: string; default_branch?: string }>(this.repoPath(""));
    const expected = `${this.owner}/${this.repoName}`.toLowerCase();
    const actual = (repo.full_name ?? "").toLowerCase();
    if (!actual || actual !== expected) {
      throw new GitHubIntegrationError(
        409,
        "GITHUB_REPO_IDENTITY_MISMATCH",
        `Configured repository "${this.owner}/${this.repoName}" does not match remote "${repo.full_name ?? "unknown"}".`
      );
    }
    return { fullName: repo.full_name!, defaultBranch: repo.default_branch ?? this.baseBranch };
  }

  async getRequiredStatusChecks(branch?: string): Promise<{
    status: "configured" | "none" | "unavailable";
    contexts: string[];
    reason?: string;
  }> {
    const targetBranch = branch ?? this.baseBranch;
    try {
      const res = await this.requestJson<{
        contexts?: string[];
        checks?: Array<{ context?: string }>;
      }>(this.repoPath(`/branches/${encodeURIComponent(targetBranch)}/protection/required_status_checks`));
      const set = new Set<string>();
      for (const ctx of res.contexts ?? []) {
        if (typeof ctx === "string" && ctx.trim()) set.add(ctx.trim());
      }
      for (const chk of res.checks ?? []) {
        if (chk?.context && chk.context.trim()) set.add(chk.context.trim());
      }
      const contexts = Array.from(set);
      return { status: contexts.length > 0 ? "configured" : "none", contexts };
    } catch (err) {
      if (err instanceof GitHubIntegrationError && err.statusCode === 404) {
        return { status: "none", contexts: [], reason: "No branch protection required status checks configured." };
      }
      return {
        status: "unavailable",
        contexts: [],
        reason: sanitizeSecretText(err instanceof Error ? err.message : "Unable to read branch protection policy.", [this.token]),
      };
    }
  }

  async listCheckRunsDetailed(
    ref: string,
    options?: { maxPages?: number }
  ): Promise<{ checkRuns: GitHubCheckRun[]; totalCount: number; incomplete: boolean }> {
    const maxPages = Math.max(1, Math.min(5, options?.maxPages ?? 3));
    const perPage = 100;
    const collected: GitHubCheckRun[] = [];
    let totalCount = 0;
    let incomplete = false;

    for (let page = 1; page <= maxPages; page++) {
      const res = await this.requestJson<{
        total_count?: number;
        check_runs?: Array<{
          id: number;
          name: string;
          status: string;
          conclusion?: string | null;
          html_url?: string | null;
          output?: { summary?: string | null };
        }>;
      }>(this.repoPath(`/commits/${encodeURIComponent(ref)}/check-runs?per_page=${perPage}&page=${page}`));

      if (typeof res.total_count === "number" && res.total_count > totalCount) {
        totalCount = res.total_count;
      }
      const batch = res.check_runs ?? [];
      for (const run of batch) {
        collected.push({
          id: run.id,
          name: run.name,
          status: run.status,
          conclusion: run.conclusion ?? null,
          htmlUrl: run.html_url ?? null,
          summary: run.output?.summary ? sanitizeSecretText(run.output.summary, [this.token]) : null,
        });
      }
      if (collected.length >= totalCount && totalCount > 0) break;
      if (batch.length < perPage) {
        if (totalCount > collected.length) incomplete = true;
        break;
      }
      if (page === maxPages && (totalCount === 0 || totalCount > collected.length)) {
        incomplete = true;
      }
    }

    if (totalCount > collected.length) incomplete = true;
    return { checkRuns: collected, totalCount: Math.max(totalCount, collected.length), incomplete };
  }

  async listCheckRuns(ref: string): Promise<GitHubCheckRun[]> {
    const detailed = await this.listCheckRunsDetailed(ref);
    return detailed.checkRuns;
  }

  async getPullRequest(prNumber: number): Promise<GitHubPullRequestResult> {
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PR", "Invalid pull request number.");
    }
    const pr = await this.requestJson<{
      number: number;
      html_url: string;
      state: string;
      title: string;
      draft?: boolean;
      mergeable?: boolean | null;
      head?: { ref?: string; sha?: string };
      base?: { ref?: string; sha?: string };
    }>(this.repoPath(`/pulls/${prNumber}`));
    return {
      number: pr.number,
      url: pr.html_url,
      state: pr.state,
      headBranch: pr.head?.ref ?? "",
      baseBranch: pr.base?.ref ?? this.baseBranch,
      title: pr.title,
      draft: Boolean(pr.draft),
      headSha: pr.head?.sha ?? null,
      baseSha: pr.base?.sha ?? null,
      mergeable: pr.mergeable ?? null,
    };
  }

  async listPullRequestFilesDetailed(
    prNumber: number,
    options?: { maxPages?: number }
  ): Promise<GitHubPullRequestFilesResult> {
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PR", "Invalid pull request number.");
    }
    const maxPages = Math.max(1, Math.min(4, options?.maxPages ?? 2));
    const files: string[] = [];
    let incomplete = false;
    for (let page = 1; page <= maxPages; page++) {
      const batch = await this.requestJson<Array<{ filename?: string }>>(
        this.repoPath(`/pulls/${prNumber}/files?per_page=100&page=${page}`)
      );
      for (const item of batch) if (item.filename) files.push(item.filename);
      if (batch.length < 100) break;
      if (page === maxPages) incomplete = true;
    }
    return { files, incomplete };
  }

  async updatePullRequest(
    prNumber: number,
    updates: { title?: string; body?: string; state?: "open" | "closed" }
  ): Promise<GitHubPullRequestResult> {
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_PR", "Invalid pull request number.");
    }
    const payload: Record<string, unknown> = {};
    if (typeof updates.title === "string") payload.title = sanitizeSecretText(updates.title.slice(0, 120), [this.token]);
    if (typeof updates.body === "string") payload.body = sanitizeSecretText(updates.body.slice(0, 8000), [this.token]);
    if (updates.state === "open" || updates.state === "closed") payload.state = updates.state;

    const pr = await this.requestJson<{
      number: number;
      html_url: string;
      state: string;
      title: string;
      draft?: boolean;
      head?: { ref?: string; sha?: string };
      base?: { ref?: string; sha?: string };
    }>(this.repoPath(`/pulls/${prNumber}`), {
      method: "PATCH",
      body: payload,
    });
    return {
      number: pr.number,
      url: pr.html_url,
      state: pr.state,
      headBranch: pr.head?.ref ?? "",
      baseBranch: pr.base?.ref ?? this.baseBranch,
      title: pr.title,
      draft: Boolean(pr.draft),
      headSha: pr.head?.sha ?? null,
      baseSha: pr.base?.sha ?? null,
    };
  }

  async listWorkflowRunsForRefDetailed(
    headRef: string,
    options?: { headSha?: string; maxPages?: number }
  ): Promise<{ runs: GitHubWorkflowRun[]; totalCount: number; incomplete: boolean }> {
    const maxPages = Math.max(1, Math.min(4, options?.maxPages ?? 2));
    const perPage = 30;
    const collected: GitHubWorkflowRun[] = [];
    let totalCount = 0;
    let incomplete = false;

    for (let page = 1; page <= maxPages; page++) {
      const res = await this.requestJson<{
        total_count?: number;
        workflow_runs?: Array<{
          id: number;
          name?: string;
          status?: string;
          conclusion?: string | null;
          head_branch?: string;
          head_sha?: string;
          html_url?: string | null;
          event?: string;
        }>;
      }>(this.repoPath(`/actions/runs?branch=${encodeURIComponent(headRef)}&per_page=${perPage}&page=${page}`));
      if (typeof res.total_count === "number" && res.total_count > totalCount) totalCount = res.total_count;
      const batch = res.workflow_runs ?? [];
      for (const r of batch) {
        collected.push({
          id: r.id,
          name: r.name ?? "workflow",
          status: r.status ?? "unknown",
          conclusion: r.conclusion ?? null,
          headBranch: r.head_branch ?? headRef,
          headSha: r.head_sha ?? "",
          htmlUrl: r.html_url ?? null,
          event: r.event ?? null,
        });
      }
      if (batch.length < perPage) {
        if (totalCount > collected.length) incomplete = true;
        break;
      }
      if (page === maxPages && totalCount > collected.length) incomplete = true;
    }

    const filtered = options?.headSha
      ? collected.filter((r) => !r.headSha || r.headSha === options.headSha)
      : collected;
    return { runs: filtered, totalCount: Math.max(totalCount, collected.length), incomplete };
  }

  async listWorkflowRunsForRef(headRef: string): Promise<GitHubWorkflowRun[]> {
    const detailed = await this.listWorkflowRunsForRefDetailed(headRef);
    return detailed.runs;
  }

  async listJobsForRunDetailed(
    runId: number,
    options?: { maxPages?: number }
  ): Promise<{ jobs: GitHubWorkflowJob[]; totalCount: number; incomplete: boolean }> {
    if (!Number.isInteger(runId) || runId <= 0) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_RUN", "Invalid workflow run ID.");
    }
    const maxPages = Math.max(1, Math.min(4, options?.maxPages ?? 2));
    const perPage = 50;
    const collected: GitHubWorkflowJob[] = [];
    let totalCount = 0;
    let incomplete = false;

    for (let page = 1; page <= maxPages; page++) {
      const res = await this.requestJson<{
        total_count?: number;
        jobs?: Array<{
          id: number;
          name?: string;
          status?: string;
          conclusion?: string | null;
          html_url?: string | null;
          steps?: Array<{ name?: string; status?: string; conclusion?: string | null }>;
        }>;
      }>(this.repoPath(`/actions/runs/${runId}/jobs?per_page=${perPage}&page=${page}`));
      if (typeof res.total_count === "number" && res.total_count > totalCount) totalCount = res.total_count;
      const batch = res.jobs ?? [];
      for (const j of batch) {
        collected.push({
          id: j.id,
          name: j.name ?? "job",
          status: j.status ?? "unknown",
          conclusion: j.conclusion ?? null,
          htmlUrl: j.html_url ?? null,
          failedSteps: (j.steps ?? [])
            .filter(
              (s) =>
                s.conclusion === "failure" ||
                s.conclusion === "timed_out" ||
                s.conclusion === "cancelled" ||
                s.conclusion === "startup_failure" ||
                s.conclusion === "action_required"
            )
            .map((s) => s.name ?? "unnamed_step"),
        });
      }
      if (batch.length < perPage) {
        if (totalCount > collected.length) incomplete = true;
        break;
      }
      if (page === maxPages && totalCount > collected.length) incomplete = true;
    }

    if (totalCount > collected.length) incomplete = true;
    return { jobs: collected, totalCount: Math.max(totalCount, collected.length), incomplete };
  }

  async listJobsForRun(runId: number): Promise<GitHubWorkflowJob[]> {
    const detailed = await this.listJobsForRunDetailed(runId);
    return detailed.jobs;
  }

  async getJobLogs(jobId: number, maxBytes = 16_000): Promise<string> {
    if (!Number.isInteger(jobId) || jobId <= 0) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_JOB", "Invalid workflow job ID.");
    }
    return this.requestText(this.repoPath(`/actions/jobs/${jobId}/logs`), {
      accept: "application/vnd.github+json",
      maxBytes: Math.max(1000, Math.min(64_000, maxBytes)),
    });
  }

  /**
   * Merge an ACI-generated PR only after deterministic, live GitHub verification.
   * The caller must be the scheduler's standing-authorization path; this method
   * never deploys production and refuses stale, draft, unsafe, or unverified PRs.
   */
  async mergeVerifiedRoutinePullRequest(
    prNumber: number,
    expectedHeadSha: string
  ): Promise<{ merged: boolean; mergeCommitSha: string }> {
    if (!Number.isInteger(prNumber) || prNumber <= 0 || !/^[a-f0-9]{40}$/i.test(expectedHeadSha)) {
      throw new GitHubIntegrationError(400, "GITHUB_INVALID_MERGE_INPUT", "A valid PR number and exact head SHA are required.");
    }

    const pr = await this.getPullRequest(prNumber);
    if (pr.state !== "open" || pr.draft || pr.baseBranch !== this.baseBranch) {
      throw new GitHubIntegrationError(403, "AUTO_MERGE_PR_STATE_BLOCKED", "Only an open, non-draft PR targeting the configured base branch can be considered.");
    }
    if (!pr.headBranch.startsWith("aci-improve/") || pr.headSha !== expectedHeadSha) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_HEAD_MISMATCH", "PR must come from an isolated ACI improvement branch at the exact expected head SHA.");
    }

    const currentBaseSha = await this.getBranchHeadSha(this.baseBranch);
    if (!pr.baseSha || pr.baseSha !== currentBaseSha) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_BASE_STALE", "PR base is not current with the protected base branch.");
    }
    const comparison = await this.compareCommits(currentBaseSha, expectedHeadSha);
    if (comparison.behindBy !== 0 || comparison.aheadBy < 1) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_BRANCH_DIVERGED", "PR branch is behind, unchanged, or based on a different commit.");
    }

    const changed = await this.listPullRequestFilesDetailed(prNumber, { maxPages: 4 });
    if (changed.incomplete || changed.files.length === 0) {
      throw new GitHubIntegrationError(422, "AUTO_MERGE_DIFF_INCOMPLETE", "Cannot merge when the complete PR file list is unavailable.");
    }
    for (const file of changed.files) {
      const normalized = normalizeRepoPath(file);
      if (!normalized || matchProtectedRepoPath(normalized) || normalized.toLowerCase() === "backend/src/ai/improvement-safety.ts") {
        throw new GitHubIntegrationError(403, "AUTO_MERGE_PROTECTED_PATH", `PR touches a protected or invalid path: ${file}`);
      }
    }

    const workflows = await this.listWorkflowRunsForRefDetailed(pr.headBranch, { headSha: expectedHeadSha, maxPages: 4 });
    if (workflows.incomplete || workflows.runs.length === 0 || workflows.runs.some((run) => run.headSha !== expectedHeadSha || run.status !== "completed" || run.conclusion !== "success")) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_CI_NOT_GREEN", "Every workflow run for the exact PR head must be complete and successful.");
    }
    for (const run of workflows.runs) {
      const jobs = await this.listJobsForRunDetailed(run.id, { maxPages: 4 });
      if (jobs.incomplete || jobs.jobs.length === 0 || jobs.jobs.some((job) => job.status !== "completed" || (job.conclusion !== "success" && job.conclusion !== "skipped"))) {
        throw new GitHubIntegrationError(409, "AUTO_MERGE_JOBS_NOT_GREEN", `Workflow run ${run.id} has incomplete or unsuccessful jobs.`);
      }
    }

    const checks = await this.listCheckRunsDetailed(expectedHeadSha, { maxPages: 5 });
    if (checks.incomplete || checks.checkRuns.length === 0 || checks.checkRuns.some((check) => check.status !== "completed" || check.conclusion !== "success")) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_CHECKS_NOT_GREEN", "Every check run for the exact PR head must be complete and successful.");
    }

    const merged = await this.requestJson<{ merged?: boolean; sha?: string; message?: string }>(
      this.repoPath(`/pulls/${prNumber}/merge`),
      { method: "PUT", body: { merge_method: "squash", sha: expectedHeadSha } }
    );
    if (!merged.merged || !merged.sha) {
      throw new GitHubIntegrationError(409, "AUTO_MERGE_NOT_CONFIRMED", "GitHub did not confirm the PR merge.");
    }
    return { merged: true, mergeCommitSha: merged.sha };
  }

  async mergePullRequest(_prNumber: number, _ownerApproved: boolean): Promise<never> {
    if (isProtectedBranch(this.baseBranch, this.baseBranch)) {
      throw new GitHubIntegrationError(
        403,
        "OWNER_MERGE_REQUIRED",
        "Automated merging into protected branches is disabled. Merge manually on GitHub after owner review."
      );
    }
    throw new GitHubIntegrationError(
      403,
      "OWNER_MERGE_REQUIRED",
      "Automated PR merging requires manual owner review on GitHub."
    );
  }
}
