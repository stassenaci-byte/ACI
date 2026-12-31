import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import {
  evaluateCodeChangesSafety,
  normalizeRepoPath,
} from "../src/ai/improvement-safety.js";
import {
  isAnalyzableSourcePath,
  isExcludedRepoPath,
} from "../src/ai/improvement-analyzer.js";
import { detectsTestWeakening } from "../src/ai/improvement-repair.js";
import { GitHubClient, GitHubIntegrationError } from "../src/integrations/github.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

const FAKE_GH_TOKEN = "ghp_mockedFixtureToken0000000000000000000";
const FAKE_GEMINI_KEY = "AIzaSyMockedFixtureGeminiKey0000000000000";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<{
  token: string;
  ownerId: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci-fixture.local",
        display_name: "Fixture Owner",
        password: "StrongFixturePassword!999",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

interface MockRepoState {
  baseSha: string;
  branches: Map<string, string>;
  files: Map<string, { sha: string; content: string }>;
  commits: Array<{ sha: string; branch: string; message: string; files: Array<{ path: string; sha: string | null; mode: string }> }>;
  pullRequests: Map<number, { number: number; title: string; body: string; head: string; base: string; state: string; draft: boolean; html_url: string }>;
  nextPrNumber: number;
  ciConclusion: "failure" | "success" | "pending";
  jobLogText: string;
  calls: Array<{ method: string; url: string; body?: string }>;
}

function createFixtureGitHubFetch(state: MockRepoState, geminiResponder?: (prompt: string) => unknown): typeof fetch {
  let blobCounter = 1;
  let treeCounter = 1;
  let commitCounter = 1;

  return async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    state.calls.push({ method, url, body: rawBody });

    if (url.includes("generativelanguage.googleapis.com")) {
      const payload = geminiResponder
        ? geminiResponder(rawBody ?? "")
        : {
            proposals: [
              {
                title: "Fix retry timeout guard",
                category: "reliability",
                severity: "medium",
                problem: "helper.ts returns unvalidated timeout",
                solution: "Clamp timeout to safe positive bound",
                benefits: "Prevents hung requests",
                risk_assessment: "Low isolated change",
                effort: "S",
                acceptance_criteria: "Tests pass",
                verification_method: "CI unit tests",
                target_files: ["backend/src/helper.ts"],
              },
            ],
          };
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: JSON.stringify(payload) }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 50, totalTokenCount: 90 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url === "https://api.github.com/graphql" && method === "POST") {
      const body = JSON.parse(rawBody ?? "{}") as { query?: string; variables?: { owner?: string; name?: string; number?: number; id?: string } };
      if (body.query?.includes("query PullRequestNode")) {
        const number = body.variables?.number ?? 0;
        const pr = state.pullRequests.get(number);
        return new Response(JSON.stringify({
          data: {
            repository: {
              pullRequest: pr ? { id: `PR_node_${number}`, isDraft: pr.draft } : null,
            },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (body.query?.includes("markPullRequestReadyForReview")) {
        const match = (body.variables?.id ?? "").match(/^PR_node_(\\d+)$/);
        const pr = match ? state.pullRequests.get(Number(match[1])) : undefined;
        if (!pr) {
          return new Response(JSON.stringify({ errors: [{ message: "Pull request node not found" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        pr.draft = false;
        return new Response(JSON.stringify({
          data: { markPullRequestReadyForReview: { pullRequest: { number: pr.number, isDraft: false } } },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ errors: [{ message: "Unhandled GraphQL operation" }] }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.startsWith("https://api.github.com/repos/")) {
      const parsed = new URL(url);
      const path = parsed.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");

      // Repo info
      if (path === "" && method === "GET") {
        return new Response(
          JSON.stringify({
            full_name: "stassenaci-byte/ACI-fixture",
            default_branch: "main",
            private: true,
            permissions: { pull: true, push: true, admin: false },
          }),
          { status: 200 }
        );
      }

      // Branch protection required status checks (unconfigured by default)
      if (path.includes("/protection/required_status_checks") && method === "GET") {
        return new Response(JSON.stringify({ message: "Branch not protected" }), { status: 404 });
      }

      // Git ref lookup
      if (path.startsWith("/git/ref/heads/") && method === "GET") {
        const branch = decodeURIComponent(path.slice("/git/ref/heads/".length));
        const sha = state.branches.get(branch);
        if (!sha) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        return new Response(JSON.stringify({ ref: `refs/heads/${branch}`, object: { sha } }), { status: 200 });
      }

      // Create branch
      if (path === "/git/refs" && method === "POST") {
        const body = JSON.parse(rawBody ?? "{}") as { ref: string; sha: string };
        const branch = body.ref.replace(/^refs\/heads\//, "");
        if (state.branches.has(branch)) {
          return new Response(JSON.stringify({ message: "Reference already exists" }), { status: 422 });
        }
        state.branches.set(branch, body.sha);
        return new Response(JSON.stringify({ ref: body.ref, object: { sha: body.sha } }), { status: 201 });
      }

      // Update branch ref
      if (path.startsWith("/git/refs/heads/") && method === "PATCH") {
        const branch = decodeURIComponent(path.slice("/git/refs/heads/".length));
        const body = JSON.parse(rawBody ?? "{}") as { sha: string };
        state.branches.set(branch, body.sha);
        return new Response(JSON.stringify({ ref: `refs/heads/${branch}`, object: { sha: body.sha } }), { status: 200 });
      }

      // Tree listing
      if (path.startsWith("/git/trees/") && method === "GET") {
        const tree = Array.from(state.files.entries()).map(([filePath, entry]) => ({
          path: filePath,
          mode: "100644",
          type: "blob",
          sha: entry.sha,
          size: Buffer.byteLength(entry.content, "utf8"),
        }));
        return new Response(
          JSON.stringify({ sha: "tree-fixture-001", tree, truncated: false }),
          { status: 200 }
        );
      }

      // File contents
      if (path.startsWith("/contents/") && method === "GET") {
        const filePath = decodeURIComponent(path.slice("/contents/".length));
        const entry = state.files.get(filePath);
        if (!entry) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        return new Response(
          JSON.stringify({
            path: filePath,
            sha: entry.sha,
            size: Buffer.byteLength(entry.content, "utf8"),
            encoding: "base64",
            content: Buffer.from(entry.content, "utf8").toString("base64"),
          }),
          { status: 200 }
        );
      }

      // Commit metadata
      if (path.startsWith("/git/commits/") && method === "GET") {
        return new Response(JSON.stringify({ sha: path.slice("/git/commits/".length), tree: { sha: "tree-fixture-001" } }), { status: 200 });
      }

      // Blobs
      if (path === "/git/blobs" && method === "POST") {
        return new Response(JSON.stringify({ sha: `blob-${blobCounter++}` }), { status: 201 });
      }

      // Trees
      if (path === "/git/trees" && method === "POST") {
        return new Response(JSON.stringify({ sha: `tree-${treeCounter++}` }), { status: 201 });
      }

      // Commits
      if (path === "/git/commits" && method === "POST") {
        const body = JSON.parse(rawBody ?? "{}") as { message: string };
        const sha = commitCounter.toString(16).padStart(40, "0");
        commitCounter += 1;
        state.commits.push({ sha, branch: "", message: body.message, files: [] });
        return new Response(JSON.stringify({ sha }), { status: 201 });
      }

      // Compare commits
      if (path.startsWith("/compare/") && method === "GET") {
        const [base, head] = path.slice("/compare/".length).split("...");
        return new Response(
          JSON.stringify({
            status: base === head ? "identical" : "ahead",
            ahead_by: base === head ? 0 : 1,
            behind_by: 0,
            total_commits: base === head ? 0 : 1,
            files: [{ filename: "backend/src/helper.ts", status: "modified", additions: 3, deletions: 1 }],
          }),
          { status: 200 }
        );
      }

      // PR create
      if (path === "/pulls" && method === "POST") {
        const body = JSON.parse(rawBody ?? "{}") as { title: string; body: string; head: string; base: string; draft?: boolean };
        const num = state.nextPrNumber++;
        const pr = {
          number: num,
          title: body.title,
          body: body.body,
          head: body.head,
          base: body.base,
          state: "open",
          draft: body.draft ?? true,
          html_url: `https://github.com/stassenaci-byte/ACI-fixture/pull/${num}`,
        };
        state.pullRequests.set(num, pr);
        return new Response(JSON.stringify(pr), { status: 201 });
      }

      // PR get
      const prMatch = path.match(/^\/pulls\/(\d+)$/);
      if (prMatch && method === "GET") {
        const pr = state.pullRequests.get(Number(prMatch[1]));
        if (!pr) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        return new Response(JSON.stringify({
          ...pr,
          head: { ref: pr.head, sha: state.branches.get(pr.head) ?? null },
          base: { ref: pr.base, sha: state.baseSha },
        }), { status: 200 });
      }

      // Promote a verified draft PR before the guarded merge.
      const readyMatch = path.match(/^\/pulls\/(\d+)\/ready_for_review$/);
      if (readyMatch && method === "POST") {
        const pr = state.pullRequests.get(Number(readyMatch[1]));
        if (!pr) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        pr.draft = false;
        return new Response(JSON.stringify(pr), { status: 200 });
      }

      // Compare the exact current base and isolated PR head.
      if (path.startsWith("/compare/") && method === "GET") {
        const comparedBaseSha = decodeURIComponent(path.slice("/compare/".length)).split("...")[0] ?? state.baseSha;
        return new Response(JSON.stringify({
          status: "ahead",
          ahead_by: 1,
          behind_by: 0,
          total_commits: 1,
          base_commit: { sha: state.branches.get("main") ?? comparedBaseSha },
        }), { status: 200 });
      }

      // Confirm the guarded squash merge.
      const mergeMatch = path.match(/^\/pulls\/(\d+)\/merge$/);
      if (mergeMatch && method === "PUT") {
        const pr = state.pullRequests.get(Number(mergeMatch[1]));
        if (!pr || pr.draft || pr.state !== "open") return new Response(JSON.stringify({ message: "PR is not mergeable" }), { status: 409 });
        pr.state = "closed";
        return new Response(JSON.stringify({ merged: true, sha: "fixture-merge-commit-0001" }), { status: 200 });
      }

      if (path.includes("/pulls/") && path.endsWith("/files") && method === "GET") {
        return new Response(JSON.stringify([{ filename: "backend/src/helper.ts" }]), { status: 200 });
      }

      // PR update
      if (prMatch && method === "PATCH") {
        const pr = state.pullRequests.get(Number(prMatch[1]));
        if (!pr) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        const body = JSON.parse(rawBody ?? "{}") as { title?: string; body?: string; state?: string };
        if (body.title) pr.title = body.title;
        if (body.body) pr.body = body.body;
        if (body.state) pr.state = body.state;
        return new Response(JSON.stringify(pr), { status: 200 });
      }

      // Check runs
      if (path.includes("/check-runs") && method === "GET") {
        const status = state.ciConclusion === "pending" ? "in_progress" : "completed";
        const conclusion = state.ciConclusion === "pending" ? null : state.ciConclusion;
        return new Response(
          JSON.stringify({
            total_count: 1,
            check_runs: [
              {
                id: 901,
                name: "backend-tests",
                status,
                conclusion,
                html_url: "https://github.com/stassenaci-byte/ACI-fixture/runs/901",
                output: {
                  title: conclusion === "failure" ? "Tests failed" : "All tests passed",
                  summary: conclusion === "failure" ? "helper.test.ts assertion failed" : "All green",
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Workflow runs
      if (path === "/actions/runs" && method === "GET") {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 501,
                name: "CI",
                status: state.ciConclusion === "pending" ? "in_progress" : "completed",
                conclusion: state.ciConclusion === "pending" ? null : state.ciConclusion,
                head_sha: Array.from(state.branches.values()).at(-1) ?? state.baseSha,
                html_url: "https://github.com/stassenaci-byte/ACI-fixture/actions/runs/501",
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Jobs for run
      if (path === "/actions/runs/501/jobs" && method === "GET") {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 701,
                run_id: 501,
                name: "test-backend",
                status: state.ciConclusion === "pending" ? "in_progress" : "completed",
                conclusion: state.ciConclusion === "pending" ? null : state.ciConclusion,
                html_url: "https://github.com/stassenaci-byte/ACI-fixture/actions/runs/501/jobs/701",
                steps: [
                  { name: "Run unit tests", status: "completed", conclusion: state.ciConclusion === "failure" ? "failure" : "success", number: 4 },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Job logs
      if (path === "/actions/jobs/701/logs" && method === "GET") {
        return new Response(state.jobLogText, { status: 200, headers: { "Content-Type": "text/plain" } });
      }
    }

    return new Response(`Unhandled mock URL: ${method} ${url}`, { status: 404 });
  };
}

function makeFixtureState(): MockRepoState {
  const files = new Map<string, { sha: string; content: string }>();
  files.set("backend/src/helper.ts", {
    sha: "sha-helper-1",
    content: "export function computeTimeout(ms: number): number { return ms; }\n// gemini-2.5-flash legacy note\n",
  });
  files.set("backend/src/routes/auth.ts", {
    sha: "sha-auth-1",
    content: "export function requireOwnerSession() { return true; }\n",
  });
  files.set("backend/test/helper.test.ts", {
    sha: "sha-test-1",
    content: "import assert from 'node:assert'; assert.equal(1, 1);\n",
  });
  files.set("backend/dist-test/built.js", { sha: "sha-dist-1", content: "compiled" });
  files.set(".env.production", { sha: "sha-env-1", content: "SECRET=do-not-read" });
  files.set("app/release.apk", { sha: "sha-apk-1", content: "binary" });

  return {
    baseSha: "base-main-sha-001",
    branches: new Map([["main", "base-main-sha-001"]]),
    files,
    commits: [],
    pullRequests: new Map(),
    nextPrNumber: 200,
    ciConclusion: "failure",
    jobLogText: `FAIL backend/test/helper.test.ts\nAssertionError: expected 100 got -5\nToken leaked in raw CI: ${FAKE_GH_TOKEN}\n`,
    calls: [],
  };
}

test("safety policy unconditionally blocks create, update, rename (from & to), delete, casing, traversal, and percent-encoding", () => {
  // Normalization defenses
  assert.equal(normalizeRepoPath("backend%2fsrc%2fai%2fimprovement-safety.ts"), "backend/src/ai/improvement-safety.ts");
  assert.equal(normalizeRepoPath("backend%252fsrc%252fai%252fimprovement-safety.ts"), "backend/src/ai/improvement-safety.ts");
  assert.equal(normalizeRepoPath("../escape.ts"), null);
  assert.equal(normalizeRepoPath("backend\\src\\secret.ts"), null);
  assert.equal(normalizeRepoPath("backend/src/\u0000evil.ts"), null);

  const cases: Array<{ label: string; changes: Parameters<typeof evaluateCodeChangesSafety>[0] }> = [
    {
      label: "delete safety module",
      changes: [{ path: "backend/src/ai/improvement-safety.ts", action: "delete" }],
    },
    {
      label: "uppercase update safety module",
      changes: [{ path: "BACKEND/SRC/AI/IMPROVEMENT-SAFETY.TS", action: "update", content: "export const x = 1;" }],
    },
    {
      label: "percent-encoded update auth module",
      changes: [{ path: "backend%2fsrc%2fsecurity%2fauth.ts", action: "update", content: "export const x = 1;" }],
    },
    {
      label: "double-encoded delete wrangler.test.toml",
      changes: [{ path: "backend%252fwrangler.test.toml", action: "delete" }],
    },
    {
      label: "rename away from protected workflow",
      changes: [{ fromPath: ".github/workflows/android-apk.yml", path: "docs/moved.yml", action: "rename" }],
    },
    {
      label: "rename onto protected wrangler.toml",
      changes: [{ fromPath: "backend/src/safe.ts", path: "backend/wrangler.toml", action: "rename" }],
    },
    {
      label: "rename test file",
      changes: [{ fromPath: "backend/test/auth.test.ts", path: "backend/src/auth_moved.ts", action: "rename" }],
    },
    {
      label: "auto_merge_allowed flag",
      changes: [{ path: "backend/src/helper.ts", action: "update", content: "export const auto_merge_allowed = true;" }],
    },
    {
      label: "missing content on update",
      changes: [{ path: "backend/src/helper.ts", action: "update" }],
    },
    {
      label: "delete app/build.gradle.kts",
      changes: [{ path: "app/build.gradle.kts", action: "delete" }],
    },
  ];

  for (const c of cases) {
    const evaluation = evaluateCodeChangesSafety(c.changes, { allowTestFileUpdate: true });
    assert.equal(evaluation.status, "blocked", `Expected safety policy to block: ${c.label}`);
  }

  // Large complete-file replacements must preserve substantial existing modules.
  const originalModule = "export function existingFeature() {\\n" + "  return true;\\n".repeat(250) + "}\\n";
  const truncated = evaluateCodeChangesSafety(
    [{ path: "backend/src/feature.ts", action: "update", content: "export const stub = true;\\n" }],
    { originalContents: new Map([["backend/src/feature.ts", originalModule]]) }
  );
  assert.equal(truncated.status, "blocked");
  assert.ok(truncated.findings.some((finding) => finding.rule === "large_source_truncation"));

  const ordinaryEdit = evaluateCodeChangesSafety(
    [{ path: "backend/src/feature.ts", action: "update", content: originalModule + "\\n// small addition\\n" }],
    { originalContents: new Map([["backend/src/feature.ts", originalModule]]) }
  );
  assert.equal(ordinaryEdit.status, "passed");

  const missingBaseline = evaluateCodeChangesSafety(
    [{ path: "backend/src/unknown.ts", action: "update", content: "export const safe = true;" }],
    { originalContents: new Map(), requireOriginalContent: true }
  );
  assert.equal(missingBaseline.status, "blocked");
  assert.ok(missingBaseline.findings.some((finding) => finding.rule === "missing_original_source"));

  // Analyzer exclusions
  assert.ok(isExcludedRepoPath("backend/dist-test/built.js"));
  assert.ok(isExcludedRepoPath(".env.production"));
  assert.ok(isExcludedRepoPath("app/release.apk"));
  assert.equal(isAnalyzableSourcePath("backend/src/helper.ts"), true);
  assert.equal(isAnalyzableSourcePath("backend/dist-test/built.js"), false);
  assert.equal(isAnalyzableSourcePath(".env.production"), false);

  // Test weakening detection
  assert.ok(
    detectsTestWeakening(
      "assert.equal(1, 1); assert.equal(2, 2);",
      "assert.equal(1, 1);",
      "backend/test/helper.test.ts"
    )
  );
  assert.ok(
    detectsTestWeakening(
      "test('a', () => { assert.equal(1, 1); });",
      "test.skip('a', () => { assert.equal(1, 1); });",
      "backend/test/helper.test.ts"
    )
  );
  assert.equal(
    detectsTestWeakening(
      "export const x = 1;",
      "export const x = 2;",
      "backend/src/helper.ts"
    ),
    null
  );
});

test("GitHubClient enforces stale-base conflict detection, supports rename commits, PR get/update, and redacts logs", async () => {
  const state = makeFixtureState();
  const { env } = createTestEnv({
    GITHUB_TOKEN: FAKE_GH_TOKEN,
    GITHUB_REPO: "stassenaci-byte/ACI-fixture",
    GITHUB_BASE_BRANCH: "main",
  });
  const client = new GitHubClient(env, createFixtureGitHubFetch(state));

  // Stale base SHA fails 409 GITHUB_STALE_BASE_CONFLICT
  state.branches.set("aci-improve/stale-1", "moved-sha-999");
  await assert.rejects(
    () =>
      client.commitFilesToIsolatedBranch({
        branchName: "aci-improve/stale-1",
        commitMessage: "chore: test stale base",
        expectedParentSha: "old-sha-001",
        changes: [{ path: "backend/src/helper.ts", action: "update", content: "export const ok = true;\n" }],
      }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_STALE_BASE_CONFLICT"
  );

  // Compare commits
  const cmp = await client.compareCommits("main", "aci-improve/stale-1");
  assert.equal(cmp.status, "ahead");
  assert.equal(cmp.aheadBy, 1);

  // Bounded job logs redact secrets
  const logs = await client.getJobLogs(701, 5000);
  assert.ok(!logs.includes(FAKE_GH_TOKEN));
  assert.ok(logs.includes("[REDACTED]"));

  // Safe atomic rename on isolated branch
  const renameRes = await client.commitFilesToIsolatedBranch({
    branchName: "aci-improve/stale-1",
    commitMessage: "refactor: rename helper",
    expectedParentSha: "moved-sha-999",
    changes: [
      {
        fromPath: "backend/src/helper.ts",
        path: "backend/src/helper_v2.ts",
        action: "rename",
        content: "export const v2 = true;\n",
      },
    ],
  });
  assert.match(renameRes.commitSha, /^[a-f0-9]{40}$/i);

  // PR create, get, update
  const createdPr = await client.openPullRequest({
    headBranch: "aci-improve/stale-1",
    title: "[ACI] Draft",
    body: "Initial body",
    draft: true,
  });
  const fetchedPr = await client.getPullRequest(createdPr.number);
  assert.equal(fetchedPr.number, createdPr.number);
  const updatedPr = await client.updatePullRequest(createdPr.number, {
    title: "[ACI] Updated Draft",
    body: "Updated body",
  });
  assert.equal(updatedPr.title, "[ACI] Updated Draft");

  // Merge strictly disabled
  await assert.rejects(() => client.mergePullRequest(createdPr.number, true), /disabled|manual/i);
});

test("13-step controlled-fixture end-to-end acceptance test: real fetch, caching, patch, PR, CI fail, repair, verify, learn, and scheduler", async () => {
  const state = makeFixtureState();
  const { env, db } = createTestEnv({
    GITHUB_TOKEN: FAKE_GH_TOKEN,
    GITHUB_REPO: "stassenaci-byte/ACI-fixture",
    GITHUB_BASE_BRANCH: "main",
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
    SELF_IMPROVEMENT_MAX_RETRIES: "2",
  });
  const { token } = await bootstrapOwner(env);

  const mockFetch = createFixtureGitHubFetch(state, (prompt) => {
    if (prompt.includes("automated CI repair engineer")) {
      return {
        diagnosis: "Negative timeout caused assertion failure.",
        files: [
          {
            path: "backend/src/helper.ts",
            action: "update",
            content: "export function computeTimeout(ms: number): number { return Math.max(0, ms); }\n",
          },
        ],
      };
    }
    if (prompt.includes("diff_summary")) {
      return {
        diff_summary: "Clamp timeout and remove legacy model note.",
        files: [
          {
            path: "backend/src/helper.ts",
            action: "update",
            content: "export function computeTimeout(ms: number): number { return ms < 0 ? 0 : ms; }\n",
          },
        ],
      };
    }
    if (prompt.includes("recommended_approach")) {
      return {
        recommended_approach: "Clamp computeTimeout to non-negative bounds.",
        alternatives: [],
        steps: ["Read helper.ts", "Patch computeTimeout", "Verify CI"],
        test_plan: ["Run backend unit tests"],
        rollback_plan: "Close draft PR.",
      };
    }
    return {
      proposals: [
        {
          title: "Clamp helper timeout safely",
          category: "reliability",
          severity: "medium",
          problem: "computeTimeout accepts negative values",
          solution: "Clamp to >= 0",
          benefits: "Prevents invalid timeout values",
          risk_assessment: "Low isolated change",
          effort: "S",
          acceptance_criteria: "helper.test.ts passes",
          verification_method: "GitHub Actions CI",
          target_files: ["backend/src/helper.ts"],
        },
      ],
    };
  });

  // Step 1: Check GitHub connection & permissions
  const ghCheckRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/github/check", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(ghCheckRes.status, 200);
  const ghCheck = (await ghCheckRes.json()) as { connected: boolean; repo: string; permissions: { push: boolean } };
  assert.equal(ghCheck.connected, true);
  assert.equal(ghCheck.repo, "stassenaci-byte/ACI-fixture");
  assert.equal(ghCheck.permissions.push, true);

  // Step 2: Real GitHub source analysis (no inline files!) fetches actual content & skips binaries/secrets/build outputs
  const scan1Res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ use_ai: true }),
    }),
    env,
    mockFetch
  );
  assert.equal(scan1Res.status, 200);
  const scan1 = (await scan1Res.json()) as {
    sourceMode: string;
    inspectedFiles: string[];
    cachedFiles: string[];
    skippedCount: number;
    proposalsCreated: number;
    aiAnalysisUsed: boolean;
  };
  assert.equal(scan1.sourceMode, "github");
  assert.ok(scan1.inspectedFiles.includes("backend/src/helper.ts"));
  assert.ok(!scan1.inspectedFiles.includes(".env.production"));
  assert.ok(!scan1.inspectedFiles.includes("backend/dist-test/built.js"));
  assert.ok(!scan1.inspectedFiles.includes("app/release.apk"));
  assert.ok(scan1.skippedCount >= 3);
  assert.ok(scan1.proposalsCreated >= 1);
  assert.equal(scan1.aiAnalysisUsed, true);

  // Step 3: Second scan uses incremental SHA cache (no redundant content fetch for unchanged blobs)
  const scan2Res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ use_ai: false }),
    }),
    env,
    mockFetch
  );
  assert.equal(scan2Res.status, 200);
  const scan2 = (await scan2Res.json()) as { inspectedFiles: string[]; cachedFiles: string[] };
  assert.ok(scan2.cachedFiles.includes("backend/src/helper.ts"));
  assert.equal(scan2.inspectedFiles.length, 0);

  // Step 4: Create mission & queue full pipeline; verify plan pauses at awaiting_approval
  const missionRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Fixture acceptance mission",
        objective: "Verify 7-stage durable scheduler",
        max_retries: 2,
      }),
    }),
    env
  );
  assert.equal(missionRes.status, 201);
  const missionId = ((await missionRes.json()) as { mission: { id: string } }).mission.id;

  // Step 5: Pick proposal targeting helper.ts
  const listRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/proposals", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const proposals = ((await listRes.json()) as { proposals: Array<{ id: string; title: string }> }).proposals;
  const targetProp = proposals.find((p) => p.title.includes("Clamp helper timeout")) ?? proposals[0]!;
  const proposalId = targetProp.id;

  // Step 6: Plan proposal
  const planRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}/plan`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(planRes.status, 200);
  assert.equal(((await planRes.json()) as { aiUsed: boolean }).aiUsed, true);

  // Step 7: Routine low/medium-risk AI proposals proceed under the owner's standing authorization.
  const genRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockFetch
  );
  assert.equal(genRes.status, 200);
  const genJson = (await genRes.json()) as { safetyStatus: string; codeChangeId: string };
  assert.equal(genJson.safetyStatus, "passed");

  // Step 8: Proposal detail exposes redacted patch preview & SHA-256
  const detailRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(detailRes.status, 200);
  const detailJson = (await detailRes.json()) as { code_patches: Array<{ file_path: string; content_sha256: string }> };
  assert.equal(detailJson.code_patches.length, 1);
  assert.equal(detailJson.code_patches[0]!.file_path, "backend/src/helper.ts");
  assert.ok(detailJson.code_patches[0]!.content_sha256.length === 64);

  // Step 9: Submit draft PR omitting inline changes -> reuses stored validated patch!
  const prRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}/submit-pr`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockFetch
  );
  assert.equal(prRes.status, 201);
  const prJson = (await prRes.json()) as { branchName: string; prNumber: number; commitSha: string };
  assert.ok(prJson.branchName.startsWith("aci-improve/"));
  assert.equal(prJson.prNumber, 200);

  // Step 10: Check CI -> detects failure & redacts secrets in job logs
  const ciFailRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}/check-ci`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockFetch
  );
  assert.equal(ciFailRes.status, 200);
  const ciFailText = await ciFailRes.text();
  assert.ok(!ciFailText.includes(FAKE_GH_TOKEN));
  const ciFail = JSON.parse(ciFailText) as { overallStatus: string; failedJobs: Array<{ jobName: string; failedSteps: string[] }> };
  assert.equal(ciFail.overallStatus, "failed");
  assert.equal(ciFail.failedJobs[0]!.jobName, "test-backend");
  assert.ok(ciFail.failedJobs[0]!.failedSteps.includes("Run unit tests"));

  // Step 11: Automated CI repair commits fix to SAME isolated branch & updates draft PR
  const repairRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposalId}/repair`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockFetch
  );
  assert.equal(repairRes.status, 200);
  const repairJson = (await repairRes.json()) as { outcome: string; branchName: string; commitSha: string };
  assert.equal(repairJson.outcome, "repaired_and_committed");
  assert.equal(repairJson.branchName, prJson.branchName);
  assert.notEqual(repairJson.commitSha, prJson.commitSha);

  // Step 12: CI flips green -> verify & learn stages run via durable scheduler
  state.ciConclusion = "success";
  const verifyMissionRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Verify fixture PR",
        objective: "Confirm green CI on repaired branch",
        task_type: "verify",
        proposal_id: proposalId,
      }),
    }),
    env
  );
  assert.equal(verifyMissionRes.status, 201);
  const verifyMissionId = ((await verifyMissionRes.json()) as { mission: { id: string } }).mission.id;
  const stepVerifyRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/missions/${verifyMissionId}/step`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(stepVerifyRes.status, 200);
  const stepVerify = (await stepVerifyRes.json()) as { status: string; taskId: string | null; proposalId: string | null; message: string };
  assert.ok(stepVerify.taskId, "Expected verify task to be claimed");
  assert.equal(stepVerify.proposalId, proposalId);
  assert.ok(["completed", "verified"].includes(stepVerify.status), `Unexpected verify step status: ${stepVerify.status} (${stepVerify.message})`);

  const learnMissionRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Learn from fixture outcome",
        objective: "Persist lesson and update metrics",
        task_type: "learn",
        proposal_id: proposalId,
      }),
    }),
    env
  );
  assert.equal(learnMissionRes.status, 201);
  const learnMissionId = ((await learnMissionRes.json()) as { mission: { id: string } }).mission.id;
  const stepLearnRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/missions/${learnMissionId}/step`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(stepLearnRes.status, 200);
  const stepLearn = (await stepLearnRes.json()) as { status: string; taskId: string | null; proposalId: string | null; message: string };
  assert.ok(stepLearn.taskId, "Expected learn task to be claimed");
  assert.equal(stepLearn.proposalId, proposalId);
  assert.equal(stepLearn.status, "completed", `Unexpected learn step status: ${stepLearn.status} (${stepLearn.message})`);
  assert.ok(missionId.length > 0);

  // Step 13: Verify audit integrity, persisted learning record, and ZERO leaked secrets in D1
  const auditRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/audit", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(auditRes.status, 200);
  const auditJson = (await auditRes.json()) as { chain_valid: boolean; event_count: number; events: unknown[] };
  assert.equal(auditJson.chain_valid, true);
  assert.ok(auditJson.events.length >= 6);

  const learningRows = db.raw
    .prepare("SELECT COUNT(*) AS cnt FROM improvement_learning_records")
    .get() as { cnt: number };
  assert.ok(learningRows.cnt >= 1);

  const allAuditText = JSON.stringify(auditJson);
  assert.ok(!allAuditText.includes(FAKE_GH_TOKEN));
  assert.ok(!allAuditText.includes(FAKE_GEMINI_KEY));
});
