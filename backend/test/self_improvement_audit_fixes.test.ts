import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import {
  ANALYZER_VERSION,
  fetchAndInspectRepositorySources,
  upsertFileCacheEntries,
} from "../src/ai/improvement-analyzer.js";
import {
  analyzeRepositoryAndDiscover,
  buildCapabilityInventoryFromPaths,
  runDeterministicDetectors,
  runMissionSchedulerStep,
  scoreImprovementPriority,
} from "../src/ai/improvement-engine.js";
import { runTenStagePipelineReview } from "../src/ai/improvement-pipeline.js";
import { diagnoseAndRepairProposalFromCi, saveCodePatches } from "../src/ai/improvement-repair.js";
import { selectVerificationPlan } from "../src/ai/improvement-verification.js";
import {
  createMission,
  enqueueImprovementTask,
  getProposalDetail,
  insertLearningRecord,
  listTasksForMission,
  recordCodeChange,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";
import { GitHubClient } from "../src/integrations/github.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<{
  ownerId: string;
  token: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "audit-owner@aci.local",
        display_name: "Audit Owner",
        password: "StrongFixturePassword!999",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { owner: { id: string }; session_token: string };
  return { ownerId: body.owner.id, token: body.session_token };
}

test("non-code CI failures do not consume code-repair maxRetries budget", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI-audit",
    GITHUB_BASE_BRANCH: "main",
    GITHUB_TOKEN: "ghp_mockedAuditToken000000000000000000000",
    SELF_IMPROVEMENT_MAX_RETRIES: "2",
  });
  const { ownerId } = await bootstrapOwner(env);

  const created = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Fix retry guard in worker",
    category: "reliability",
    severity: "medium",
    problemDescription: "Guard timeout handling",
    proposedSolution: "Clamp timeout",
    expectedBenefits: "Fewer timeouts",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "S",
    acceptanceCriteria: "Tests pass",
    verificationMethod: "npm test",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/worker.ts"],
    requiresOwnerApproval: false,
  });

  await recordCodeChange(env.DB, {
    ownerId,
    proposalId: created.proposal.id,
    branchName: "aci-improve/worker-timeout",
    baseBranch: "main",
    commitSha: "aaa1111111111111111111111111111111111111",
    diffSummary: "Initial patch",
    files: [{ path: "backend/src/worker.ts", action: "update", byteSize: 50 }],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "test",
  });

  // Two transient 503 external-service failures should NOT exhaust maxRetries=2
  const fail1 = await diagnoseAndRepairProposalFromCi(env, ownerId, created.proposal.id, {
    maxRetries: 2,
    diagnosticsOverride: {
      suiteName: "backend-ci",
      rootCauseSummary: "HTTP 503 Service Unavailable from upstream registry",
      failureLogExcerpt: "npm error code E503 503 Service Unavailable rate limit exceeded",
    },
  });
  assert.equal(fail1.outcome, "non_code_failure");
  assert.equal(fail1.attemptNumber, 0);

  const fail2 = await diagnoseAndRepairProposalFromCi(env, ownerId, created.proposal.id, {
    maxRetries: 2,
    diagnosticsOverride: {
      suiteName: "backend-ci",
      rootCauseSummary: "ETIMEDOUT connecting to npm registry",
      failureLogExcerpt: "Error: connect ETIMEDOUT registry.npmjs.org:443",
    },
  });
  assert.equal(fail2.outcome, "non_code_failure");
  assert.equal(fail2.attemptNumber, 0);

  // Proposal must NOT be marked failed/exhausted after non-code transient blips
  const detail = await getProposalDetail(env.DB, ownerId, created.proposal.id);
  assert.notEqual(detail?.proposal.status, "failed");
  assert.equal(detail?.repair_attempts.length, 2);
  assert.ok(detail?.repair_attempts.every((r) => r.outcome === "blocked_policy"));

  // A subsequent real code failure gets attemptNumber = 1 (full code-repair budget preserved!)
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = input.toString();
    if (url.endsWith("/repos/stassenaci-byte/ACI-audit")) {
      return new Response(
        JSON.stringify({ full_name: "stassenaci-byte/ACI-audit", default_branch: "main", permissions: { push: true } }),
        { status: 200 }
      );
    }
    if (url.includes("/git/ref/heads/aci-improve/worker-timeout")) {
      return new Response(JSON.stringify({ object: { sha: "aaa1111111111111111111111111111111111111" } }), { status: 200 });
    }
    if (url.includes("/contents/backend/src/worker.ts")) {
      return new Response(
        JSON.stringify({
          path: "backend/src/worker.ts",
          sha: "blob1",
          size: 30,
          encoding: "base64",
          content: Buffer.from("export const timeout = -1;\n", "utf8").toString("base64"),
        }),
        { status: 200 }
      );
    }
    if (url.includes("/git/commits/")) {
      return new Response(JSON.stringify({ sha: "aaa111", tree: { sha: "tree0" } }), { status: 200 });
    }
    if (url.includes("/git/blobs")) {
      return new Response(JSON.stringify({ sha: "blob2" }), { status: 201 });
    }
    if (url.includes("/git/trees")) {
      return new Response(JSON.stringify({ sha: "tree1" }), { status: 201 });
    }
    if (url.includes("/git/commits")) {
      return new Response(JSON.stringify({ sha: "bbb2222222222222222222222222222222222222" }), { status: 201 });
    }
    if (url.includes("/git/refs/heads/")) {
      return new Response(JSON.stringify({ object: { sha: "bbb2222222222222222222222222222222222222" } }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const repaired = await diagnoseAndRepairProposalFromCi(env, ownerId, created.proposal.id, {
    maxRetries: 2,
    diagnosticsOverride: {
      suiteName: "backend-tests",
      rootCauseSummary: "AssertionError: expected timeout >= 0",
      failureLogExcerpt: "AssertionError: expected timeout >= 0 in backend/src/worker.ts",
      failedFiles: ["backend/src/worker.ts"],
    },
    repairChangesOverride: [
      { path: "backend/src/worker.ts", action: "update", content: "export const timeout = 1000;\n" },
    ],
    fetchImpl: mockFetch,
  });
  assert.equal(repaired.outcome, "repaired_and_committed");
  assert.equal(repaired.attemptNumber, 1, "Code-repair attempt counter must start at 1 despite prior non-code failures");
});

test("pre-existing base CI failures do not poison pending repair strategy fingerprints", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI-audit",
    GITHUB_BASE_BRANCH: "main",
    GITHUB_TOKEN: "ghp_mockedAuditToken000000000000000000000",
  });
  const { ownerId } = await bootstrapOwner(env);

  const created = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Repair base-origin check",
    category: "bug",
    severity: "medium",
    problemDescription: "Bug",
    proposedSolution: "Fix",
    expectedBenefits: "Stability",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "S",
    acceptanceCriteria: "Tests pass",
    verificationMethod: "CI",
    priorityScore: 65,
    impactScore: 65,
    targetFiles: ["backend/src/foo.ts"],
    requiresOwnerApproval: false,
  });

  await recordCodeChange(env.DB, {
    ownerId,
    proposalId: created.proposal.id,
    branchName: "aci-improve/foo-fix",
    baseBranch: "main",
    commitSha: "head111111111111111111111111111111111111",
    diffSummary: "Patch",
    files: [{ path: "backend/src/foo.ts", action: "update", byteSize: 20 }],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "test",
  });

  await insertLearningRecord(env.DB, {
    ownerId,
    proposalId: created.proposal.id,
    recordType: "lesson",
    epistemicStatus: "hypothesis",
    title: "Repair strategy applied: minimal_targeted_source_fix",
    summary: "Pending CI verification",
    strategyFingerprint: "fp_should_not_be_poisoned",
    evidence: { strategy_status: "pending_ci_verification" },
  });

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = input.toString();
    if (url.endsWith("/repos/stassenaci-byte/ACI-audit")) {
      return new Response(
        JSON.stringify({ full_name: "stassenaci-byte/ACI-audit", default_branch: "main", permissions: { push: true } }),
        { status: 200 }
      );
    }
    if (url.includes("/check-runs")) {
      return new Response(
        JSON.stringify({
          total_count: 1,
          check_runs: [
            { id: 1, name: "backend-tests", status: "completed", conclusion: "failure", output: { title: "Fail", summary: "Upstream failure" } },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/git/ref/heads/main")) {
      return new Response(JSON.stringify({ object: { sha: "base999" } }), { status: 200 });
    }
    if (url.includes("/git/ref/heads/aci-improve/foo-fix")) {
      return new Response(JSON.stringify({ object: { sha: "head111111111111111111111111111111111111" } }), { status: 200 });
    }
    if (url.includes("/actions/runs") && url.includes("base999")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [{ id: 88, head_sha: "base999", status: "completed", conclusion: "failure", name: "CI" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/runs/88/jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [{ id: 89, name: "backend-tests", status: "completed", conclusion: "failure", steps: [] }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/runs")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [{ id: 77, head_sha: "head111111111111111111111111111111111111", status: "completed", conclusion: "failure", name: "CI" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/runs/77/jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [{ id: 78, name: "backend-tests", status: "completed", conclusion: "failure", steps: [{ name: "test", status: "completed", conclusion: "failure" }] }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/jobs/78/logs")) {
      return new Response("AssertionError: unrelated base regression", { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      diagnoseAndRepairProposalFromCi(env, ownerId, created.proposal.id, {
        maxRetries: 2,
        fetchImpl: mockFetch,
      }),
    /No zero-cost AI provider/
  );

  const detail = await getProposalDetail(env.DB, ownerId, created.proposal.id);
  const poisoned = detail?.learning_records.filter((r) => {
    const ev = (r.evidence ?? {}) as Record<string, unknown>;
    return ev.strategy_fingerprint === "fp_should_not_be_poisoned" && ev.strategy_outcome === "failed";
  });
  assert.equal(poisoned?.length, 0, "Pre-existing failure on base must NOT poison pending repair strategy");
});

test("TODO/FIXME detector skips detector self-definitions and test files while catching real stubs", () => {
  const { env } = createTestEnv();
  const res = runDeterministicDetectors(
    [
      {
        path: "backend/src/ai/detector.ts",
        content: "if (/TODO|FIXME|jsonNotImplemented\\(/.test(content)) { return true; }\n",
      },
      {
        path: "backend/test/sample.test.ts",
        content: "// TODO: test fixture comment\n",
      },
      {
        path: "backend/src/real_module.ts",
        content: "export function run() {\n  // TODO: implement retry guard\n}\n",
      },
    ],
    env
  );
  const todoFindings = res.findings.filter((f) => f.title.includes("unfinished stub or TODO"));
  assert.equal(todoFindings.length, 1);
  assert.deepEqual(todoFindings[0]?.targetFiles, ["backend/src/real_module.ts"]);
});

test("scoreImprovementPriority ranks security/reliability/small-effort proposals above low-impact docs", () => {
  const securityScore = scoreImprovementPriority({
    severity: "high",
    category: "security",
    riskLevel: "low",
    effort: "XS (< 30 min)",
    targetFiles: ["backend/src/routes/example.ts"],
    verificationMethod: "Run security_auth.test.ts",
  });
  const docScore = scoreImprovementPriority({
    severity: "low",
    category: "documentation",
    riskLevel: "medium",
    effort: "L (1 day)",
    targetFiles: [],
    verificationMethod: "",
  });
  assert.ok(securityScore > docScore + 35, `Expected securityScore (${securityScore}) >> docScore (${docScore})`);
});

test("analyzer invalidates cache on stale analyzer_version, rotates deferred files, and exposes discoveredTreePaths", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI-audit",
    GITHUB_BASE_BRANCH: "main",
    GITHUB_TOKEN: "ghp_mockedAuditToken000000000000000000000",
  });
  const { ownerId } = await bootstrapOwner(env);

  const files = new Map<string, { sha: string; content: string }>([
    ["backend/src/a.ts", { sha: "sha-a", content: "export const a = 1;\n" }],
    ["backend/src/b.ts", { sha: "sha-b", content: "export const b = 2;\n" }],
    ["backend/src/c.ts", { sha: "sha-c", content: "export const c = 3;\n" }],
    ["backend/src/large.ts", { sha: "sha-large", content: "export const big = '" + "x".repeat(45_000) + "';\n" }],
  ]);

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = input.toString();
    if (url.includes("/git/ref/heads/main")) {
      return new Response(JSON.stringify({ object: { sha: "commit-1" } }), { status: 200 });
    }
    if (url.includes("/git/trees/")) {
      return new Response(
        JSON.stringify({
          sha: "tree-1",
          truncated: false,
          tree: Array.from(files.entries()).map(([p, v]) => ({
            path: p,
            mode: "100644",
            type: "blob",
            sha: v.sha,
            size: Buffer.byteLength(v.content, "utf8"),
          })),
        }),
        { status: 200 }
      );
    }
    if (url.includes("/contents/")) {
      const filePath = decodeURIComponent(url.split("/contents/")[1]!.split("?")[0]!);
      const entry = files.get(filePath);
      if (!entry) return new Response("{}", { status: 404 });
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
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const client = new GitHubClient(env, mockFetch);

  // First inspection fetches 2 files with rotationCursor=0 (priorityPaths puts c.ts first)
  const r1 = await fetchAndInspectRepositorySources(env, ownerId, client, {
    maxFilesToFetch: 2,
    priorityPaths: ["backend/src/c.ts"],
    rotationCursor: 0,
  });
  assert.equal(r1.analyzerVersion, ANALYZER_VERSION);
  assert.equal(r1.discoveredTreePaths.length, 4);
  assert.ok(r1.inspectedFiles.some((f) => f.path === "backend/src/c.ts"), "priorityPaths must be fetched first");
  assert.ok((r1.skippedByReason.deferred_bounded_budget ?? 0) >= 2);

  // Cache a.ts with stale analyzer_version -> must be flagged for re-fetch
  await upsertFileCacheEntries(env.DB, {
    ownerId,
    repoName: "stassenaci-byte/ACI-audit",
    branchName: "main",
    commitSha: "commit-1",
    entries: [{ path: "backend/src/a.ts", sha: "sha-a", sizeBytes: 18, lineCount: 2, content: "export const a = 1;\n" }],
  });
  await env.DB
    .prepare(`UPDATE improvement_file_cache SET findings_json = ? WHERE owner_id = ? AND file_path = 'backend/src/a.ts'`)
    .bind(JSON.stringify({ analyzer_version: "0.0.1", items: [] }), ownerId)
    .run();

  const r2 = await fetchAndInspectRepositorySources(env, ownerId, client, {
    maxFilesToFetch: 4,
    rotationCursor: 1,
  });
  assert.ok(r2.corruptedCachePaths.includes("backend/src/a.ts"), "Stale analyzer_version must trigger re-fetch");
  assert.ok(r2.inspectedFiles.some((f) => f.path === "backend/src/large.ts"), "Files between 32KB and 64KB must be inspected");
});

test("selectVerificationPlan emits runnable node --test command and maps corrected test filenames", () => {
  const oppPlan = selectVerificationPlan(["backend/src/routes/opportunities.ts"]);
  const oppTargeted = oppPlan.checks.find((c) => c.id === "backend_targeted_tests");
  assert.ok(oppTargeted?.command.includes("opportunities_intelligence.test.ts"));
  assert.ok(oppTargeted?.command.includes("node --test"));
  assert.ok(!oppTargeted?.command.includes("tsx --test"));

  const drivePlan = selectVerificationPlan(["backend/src/drive/oauth.ts"]);
  assert.ok(drivePlan.checks.some((c) => c.command.includes("drive_reliability.test.ts")));

  const composioPlan = selectVerificationPlan(["backend/src/routes/composio-catalog.ts"]);
  assert.ok(composioPlan.checks.some((c) => c.command.includes("composio_integration.test.ts")));

  const caps = buildCapabilityInventoryFromPaths(
    new Set([
      "backend/src/routes/opportunities.ts",
      "backend/src/ai/opportunity-monitor.ts",
      "backend/test/opportunities_intelligence.test.ts",
      "backend/src/routes/composio-catalog.ts",
      "backend/migrations/0019_composio_connector_catalog.sql",
      "backend/test/composio_integration.test.ts",
    ]),
    { githubConfigured: true, geminiConfigured: true }
  );
  assert.equal(caps.find((c) => c.key === "opportunity_intelligence")?.status, "tested");
  assert.equal(caps.find((c) => c.key === "composio_connector_catalog")?.status, "tested");
});

test("Stage 5 Reviewer detects test weakening against cached original file contents", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  await analyzeRepositoryAndDiscover(env, ownerId, {
    files: [
      {
        path: "backend/test/sample_guard.test.ts",
        content: 'import assert from "node:assert";\ntest("a", () => {\n  assert.equal(1, 1);\n  assert.equal(2, 2);\n});\n',
      },
    ],
    useAi: false,
  });

  const prop = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Update guard test",
    category: "testing",
    severity: "low",
    problemDescription: "Test review",
    proposedSolution: "Review patch",
    expectedBenefits: "Safety",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "XS",
    acceptanceCriteria: "Assertions intact",
    verificationMethod: "npm test",
    priorityScore: 55,
    impactScore: 55,
    targetFiles: ["backend/test/sample_guard.test.ts"],
    requiresOwnerApproval: false,
  });

  const ccId = await recordCodeChange(env.DB, {
    ownerId,
    proposalId: prop.proposal.id,
    branchName: "aci-improve/guard-test",
    baseBranch: "main",
    diffSummary: "Weakened test",
    files: [{ path: "backend/test/sample_guard.test.ts", action: "update", byteSize: 50 }],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "test",
  });
  await saveCodePatches(env.DB, {
    ownerId,
    codeChangeId: ccId,
    proposalId: prop.proposal.id,
    changes: [
      {
        path: "backend/test/sample_guard.test.ts",
        action: "update",
        content: 'import assert from "node:assert";\ntest.skip("a", () => {});\n',
      },
    ],
  });

  const report = await runTenStagePipelineReview(env, ownerId, prop.proposal.id, {
    sourceFiles: [
      {
        path: "backend/test/sample_guard.test.ts",
        content: 'import assert from "node:assert";\ntest("a", () => {\n  assert.equal(1, 1);\n  assert.equal(2, 2);\n});\n',
      },
    ],
  });
  const reviewer = report.stages.find((s) => s.stage === "reviewer");
  assert.equal(reviewer?.status, "blocked", "Stage 5 Reviewer must block test weakening compared to original source");
});

test("scheduler pauses immediately on permissions non-code CI failure instead of retrying blindly", async () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI-audit",
    GITHUB_BASE_BRANCH: "main",
    GITHUB_TOKEN: "ghp_mockedAuditToken000000000000000000000",
  });
  const { ownerId } = await bootstrapOwner(env);

  const prop = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Repair auth-blocked CI check",
    category: "reliability",
    severity: "medium",
    problemDescription: "CI fails with 403",
    proposedSolution: "Escalate token scope",
    expectedBenefits: "Clear blocker",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "XS",
    acceptanceCriteria: "Token updated",
    verificationMethod: "CI",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/mod.ts"],
    requiresOwnerApproval: false,
  });

  await recordCodeChange(env.DB, {
    ownerId,
    proposalId: prop.proposal.id,
    branchName: "aci-improve/auth-block",
    baseBranch: "main",
    commitSha: "ccc3333333333333333333333333333333333333",
    diffSummary: "Patch",
    files: [{ path: "backend/src/mod.ts", action: "update", byteSize: 20 }],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "test",
  });

  const mission = await createMission(env.DB, { ownerId, title: "RepairMission", objective: "Test non-code pause" });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: prop.proposal.id,
    taskType: "repair",
    priority: 70,
    targetFiles: ["backend/src/mod.ts"],
    maxAttempts: 3,
  });

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = input.toString();
    if (url.endsWith("/repos/stassenaci-byte/ACI-audit")) {
      return new Response(
        JSON.stringify({ full_name: "stassenaci-byte/ACI-audit", default_branch: "main", permissions: { push: true } }),
        { status: 200 }
      );
    }
    if (url.includes("/git/ref/heads/aci-improve/auth-block")) {
      return new Response(JSON.stringify({ object: { sha: "ccc3333333333333333333333333333333333333" } }), { status: 200 });
    }
    if (url.includes("/git/ref/heads/main")) {
      return new Response(JSON.stringify({ object: { sha: "base111" } }), { status: 200 });
    }
    if (url.includes("/check-runs")) {
      return new Response(
        JSON.stringify({
          total_count: 1,
          check_runs: [{ id: 1, name: "ci", status: "completed", conclusion: "failure", output: { title: "403", summary: "Resource not accessible by integration" } }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/runs") && url.includes("base111")) {
      return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
    }
    if (url.includes("/actions/runs")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [{ id: 10, head_sha: "ccc3333333333333333333333333333333333333", status: "completed", conclusion: "failure", name: "CI" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/runs/10/jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [{ id: 11, name: "ci", status: "completed", conclusion: "failure", steps: [{ name: "push", status: "completed", conclusion: "failure" }] }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/actions/jobs/11/logs")) {
      return new Response("HTTP 403 Resource not accessible by integration: bad credentials", { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const step = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: mockFetch });
  assert.equal(step.status, "awaiting_approval", `Non-retryable permissions failure must pause immediately (got: ${step.status} - ${step.message})`);
  assert.ok(step.message.includes("permissions"), `Expected message to mention permissions, got: ${step.message}`);
  const tasks = await listTasksForMission(env.DB, ownerId, mission.id);
  assert.equal(tasks[0]?.status, "awaiting_approval");
});
