import { inspectGitHubConfig } from "../env.js";
import { evaluateCodeChangesSafety, isProtectedBranch, normalizeRepoPath, sanitizeSecretText, validateIsolatedBranchName, } from "../ai/improvement-safety.js";
const GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 20_000;
export class GitHubIntegrationError extends Error {
    statusCode;
    code;
    constructor(statusCode, code, message) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.name = "GitHubIntegrationError";
    }
}
function assertSafeRepo(repo) {
    const match = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/.exec(repo.trim());
    if (!match) {
        throw new GitHubIntegrationError(400, "GITHUB_INVALID_REPO", "GITHUB_REPO must be formatted as owner/repository.");
    }
    return [match[1], match[2]];
}
function encodeRef(branch) {
    return branch
        .split("/")
        .map((s) => encodeURIComponent(s))
        .join("/");
}
function mapGitHubError(status, bodyText, token) {
    const sanitized = sanitizeSecretText(bodyText.slice(0, 400), [token]);
    let message = `GitHub API returned HTTP ${status}.`;
    try {
        const parsed = JSON.parse(bodyText);
        if (parsed.message) {
            message = sanitizeSecretText(parsed.message, [token]);
        }
    }
    catch {
        if (sanitized.trim())
            message = sanitized.trim();
    }
    if (status === 401) {
        return new GitHubIntegrationError(401, "GITHUB_UNAUTHORIZED", `GitHub authentication failed: ${message}`);
    }
    if (status === 403) {
        const isRateLimit = message.toLowerCase().includes("rate limit");
        return new GitHubIntegrationError(isRateLimit ? 429 : 403, isRateLimit ? "GITHUB_RATE_LIMITED" : "GITHUB_FORBIDDEN", `GitHub permission or rate-limit error: ${message}`);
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
    token;
    repo;
    owner;
    repoName;
    baseBranch;
    fetchImpl;
    constructor(env, fetchImpl = fetch) {
        const status = inspectGitHubConfig(env);
        if (!status.configured || !status.repo) {
            throw new GitHubIntegrationError(503, "GITHUB_NOT_CONFIGURED", `GitHub integration is not configured. Missing: ${status.missing.join(", ")}.`);
        }
        this.token = env.GITHUB_TOKEN.trim();
        this.repo = status.repo;
        const [owner, repoName] = assertSafeRepo(status.repo);
        this.owner = owner;
        this.repoName = repoName;
        this.baseBranch = status.baseBranch;
        this.fetchImpl = fetchImpl;
    }
    async requestJson(path, init) {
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
            const res = await this.fetchImpl(url.toString(), {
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
            return (text ? JSON.parse(text) : {});
        }
        catch (err) {
            if (err instanceof GitHubIntegrationError)
                throw err;
            const msg = err instanceof Error ? sanitizeSecretText(err.message, [this.token]) : "Network error";
            throw new GitHubIntegrationError(502, "GITHUB_NETWORK_ERROR", `GitHub request failed: ${msg}`);
        }
        finally {
            clearTimeout(timer);
        }
    }
    repoPath(suffix) {
        return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repoName)}${suffix}`;
    }
    async checkConnection() {
        const repoInfo = await this.requestJson(this.repoPath(""));
        let baseBranchSha = null;
        try {
            const ref = await this.requestJson(this.repoPath(`/git/ref/heads/${encodeRef(this.baseBranch)}`));
            baseBranchSha = ref.object?.sha ?? null;
        }
        catch {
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
    async getBranchHeadSha(branch) {
        const ref = await this.requestJson(this.repoPath(`/git/ref/heads/${encodeRef(branch)}`));
        if (!ref.object?.sha) {
            throw new GitHubIntegrationError(404, "GITHUB_BRANCH_NOT_FOUND", `Branch "${branch}" has no HEAD SHA.`);
        }
        return ref.object.sha;
    }
    async getRepoTree(branch = this.baseBranch) {
        const commitSha = await this.getBranchHeadSha(branch);
        const tree = await this.requestJson(this.repoPath(`/git/trees/${encodeURIComponent(commitSha)}?recursive=1`));
        const entries = [];
        for (const item of tree.tree ?? []) {
            if (!item.path || (item.type !== "blob" && item.type !== "tree") || !item.sha)
                continue;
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
    async readFile(filePath, ref = this.baseBranch) {
        const normalized = normalizeRepoPath(filePath);
        if (!normalized) {
            throw new GitHubIntegrationError(400, "GITHUB_INVALID_PATH", "Invalid repository file path.");
        }
        const encodedPath = normalized
            .split("/")
            .map((s) => encodeURIComponent(s))
            .join("/");
        const data = await this.requestJson(this.repoPath(`/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`));
        if (data.encoding === "base64" && typeof data.content === "string") {
            const cleaned = data.content.replace(/\s+/g, "");
            const binary = atob(cleaned);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++)
                bytes[i] = binary.charCodeAt(i);
            return {
                path: data.path ?? normalized,
                sha: data.sha ?? "",
                content: new TextDecoder().decode(bytes),
            };
        }
        throw new GitHubIntegrationError(422, "GITHUB_UNSUPPORTED_ENCODING", "File content is not base64 UTF-8.");
    }
    async createIsolatedBranch(branchName, fromBranch = this.baseBranch) {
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
    async commitFilesToIsolatedBranch(params) {
        const validation = validateIsolatedBranchName(params.branchName, this.baseBranch);
        if (!validation.valid) {
            throw new GitHubIntegrationError(403, "GITHUB_BRANCH_POLICY_BLOCKED", validation.reason ?? "Direct commits to protected branches are blocked.");
        }
        const safety = evaluateCodeChangesSafety(params.changes, {
            extraSecrets: [this.token, ...(params.extraSecrets ?? [])],
        });
        if (safety.status === "blocked") {
            throw new GitHubIntegrationError(422, "SAFETY_POLICY_BLOCKED", `Commit blocked by safety guardrails: ${safety.findings.map((f) => f.message).join(" | ")}`);
        }
        const parentSha = await this.getBranchHeadSha(params.branchName);
        const parentCommit = await this.requestJson(this.repoPath(`/git/commits/${encodeURIComponent(parentSha)}`));
        const baseTreeSha = parentCommit.tree?.sha;
        if (!baseTreeSha) {
            throw new GitHubIntegrationError(502, "GITHUB_TREE_ERROR", "Could not read base commit tree SHA.");
        }
        const treeItems = [];
        const committedPaths = [];
        for (const change of params.changes) {
            const normalized = normalizeRepoPath(change.path);
            if (change.action === "delete") {
                treeItems.push({ path: normalized, mode: "100644", type: "blob", sha: null });
            }
            else {
                const blob = await this.requestJson(this.repoPath("/git/blobs"), {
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
            }
            committedPaths.push(normalized);
        }
        const newTree = await this.requestJson(this.repoPath("/git/trees"), {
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
        const commit = await this.requestJson(this.repoPath("/git/commits"), {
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
    async openPullRequest(params) {
        const validation = validateIsolatedBranchName(params.headBranch, this.baseBranch);
        if (!validation.valid) {
            throw new GitHubIntegrationError(403, "GITHUB_BRANCH_POLICY_BLOCKED", validation.reason ?? "PR head must be an isolated improvement branch.");
        }
        const pr = await this.requestJson(this.repoPath("/pulls"), {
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
    async listCheckRuns(ref) {
        const res = await this.requestJson(this.repoPath(`/commits/${encodeURIComponent(ref)}/check-runs`));
        return (res.check_runs ?? []).map((run) => ({
            id: run.id,
            name: run.name,
            status: run.status,
            conclusion: run.conclusion ?? null,
            htmlUrl: run.html_url ?? null,
            summary: run.output?.summary ? sanitizeSecretText(run.output.summary, [this.token]) : null,
        }));
    }
    async mergePullRequest(_prNumber, _ownerApproved) {
        if (isProtectedBranch(this.baseBranch, this.baseBranch)) {
            throw new GitHubIntegrationError(403, "OWNER_MERGE_REQUIRED", "Automated merging into protected branches is disabled. Merge manually on GitHub after owner review.");
        }
        throw new GitHubIntegrationError(403, "OWNER_MERGE_REQUIRED", "Automated PR merging requires manual owner review on GitHub.");
    }
}
//# sourceMappingURL=github.js.map