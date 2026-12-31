import test from "node:test";
import assert from "node:assert/strict";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";
import {
  analyzeArchitectureQuality,
  detectCircularDependencies,
  detectDuplicatedCodeBlocks,
} from "../src/ai/architecture-analyzer.js";
import { evaluateCodeQuality } from "../src/ai/code-quality-analyzer.js";
import {
  ENGINEERING_SPECIALISTS,
  runEngineeringSpecialistPanel,
} from "../src/ai/engineering-specialists.js";
import {
  buildRepositoryDependencyGraph,
  type SourceInputFile,
} from "../src/ai/improvement-intelligence.js";
import {
  runAllEngineeringBenchmarks,
  runDependencyGraphBenchmark,
} from "../src/ai/improvement-benchmarks.js";
import {
  runAutonomousAssessmentCycle,
  runMissionSchedulerStep,
} from "../src/ai/improvement-engine.js";
import {
  estimatePromptComplexity,
  estimateTokenCount,
  validateModelOutput,
} from "../src/ai/model-router.js";
import { scaffoldSoftwareProject } from "../src/ai/project-scaffolder.js";
import { listEcosystemEngineDescriptors } from "../src/ai/cognitive-ecosystem.js";
import {
  createMission,
  enqueueImprovementTask,
  getMissionById,
  getProposalById,
  saveRepoSnapshot,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";

async function bootstrapSession() {
  const { env } = createTestEnv();
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "eng@aci.local",
        password: "strong-owner-passphrase-456",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { env, sessionToken: body.session_token, ownerId: body.owner.id };
}

test("dependency graph accurately detects untested routes and achieves 100% benchmark", async () => {
  const depBench = runDependencyGraphBenchmark();
  assert.equal(depBench.accuracyPct, 100);
  assert.equal(depBench.misclassified.length, 0);

  const all = await runAllEngineeringBenchmarks();
  assert.equal(all.overallPassRatePct, 100);
  assert.equal(all.totalCases, 65);
  assert.equal(all.twoFiftyPercentDemonstrated, false);
});

test("architecture analyzer detects circular dependencies, layer violations, oversized modules, and duplicated blocks", () => {
  const sharedBlock = [
    "const normalizedValue = input.trim().toLowerCase();",
    "if (normalizedValue.length === 0) {",
    "  throw new Error(\"Value is required\");",
    "}",
    "if (normalizedValue.length > 120) {",
    "  throw new Error(\"Value exceeds maximum length\");",
    "}",
    "return normalizedValue.replace(/\\s+/g, \"-\");",
  ].join("\n");

  const files: SourceInputFile[] = [
    {
      path: "backend/src/db/alpha.ts",
      content: `import { routeBeta } from "../routes/beta.js";\nexport function dbAlpha(input: string) {\n${sharedBlock}\n}\n`,
    },
    {
      path: "backend/src/routes/beta.ts",
      content: `import { dbAlpha } from "../db/alpha.js";\nexport function routeBeta(input: string) {\n${sharedBlock}\n}\n`,
    },
    {
      path: "backend/src/ai/huge.ts",
      content: Array.from({ length: 540 }, (_, i) => `export const line${i} = ${i};`).join("\n"),
    },
  ];

  const graph = buildRepositoryDependencyGraph(files);
  const cycles = detectCircularDependencies(graph);
  assert.equal(cycles.length, 1);
  assert.ok(cycles[0]!.includes("backend/src/db/alpha.ts"));
  assert.ok(cycles[0]!.includes("backend/src/routes/beta.ts"));

  const dups = detectDuplicatedCodeBlocks(files);
  assert.ok(dups.length >= 1);
  assert.deepEqual(dups[0]!.files, ["backend/src/db/alpha.ts", "backend/src/routes/beta.ts"]);

  const report = analyzeArchitectureQuality(graph, files);
  assert.ok(report.healthScore < 100);
  assert.equal(report.circularDependencies.length, 1);
  assert.equal(report.layerViolations.length, 1);
  assert.equal(report.layerViolations[0]!.fromLayer, "backend_db");
  assert.equal(report.layerViolations[0]!.toLayer, "backend_route");
  assert.equal(report.oversizedModules.length, 1);
  assert.equal(report.oversizedModules[0]!.file, "backend/src/ai/huge.ts");
  assert.ok(report.recommendations.some((r) => r.category === "circular_dependency"));
  assert.ok(report.recommendations.some((r) => r.category === "layer_violation"));
});

test("code-quality analyzer blocks empty/no-op patches, swallowed catches, silent success, and unsafe eval", () => {
  const emptyRes = evaluateCodeQuality([]);
  assert.equal(emptyRes.status, "blocked");
  assert.ok(emptyRes.findings.some((f) => f.rule === "empty_patch"));

  const orig = new Map([["backend/src/util/a.ts", "export const x = 1;\n"]]);
  const noOpRes = evaluateCodeQuality(
    [{ path: "backend/src/util/a.ts", action: "update", content: "  export const x = 1;  \r\n" }],
    orig
  );
  assert.equal(noOpRes.status, "blocked");
  assert.ok(noOpRes.findings.some((f) => f.rule === "no_op_patch"));

  const badRes = evaluateCodeQuality([
    {
      path: "backend/src/util/bad.ts",
      action: "create",
      content: `export function run(x: string) { try { eval(x); } catch (e) {} try { doWork(); } catch { return { ok: true }; } }`,
    },
  ]);
  assert.equal(badRes.status, "blocked");
  const rules = new Set(badRes.findings.map((f) => f.rule));
  assert.ok(rules.has("empty_catch_block"));
  assert.ok(rules.has("silent_success_catch"));
  assert.ok(rules.has("unsafe_dynamic_eval"));

  const todoRes = evaluateCodeQuality([
    {
      path: "backend/src/util/stub.ts",
      action: "create",
      content: `// TODO: implement real logic\nexport function f() { return 1; }\n`,
    },
  ]);
  assert.equal(todoRes.status, "flagged");
  assert.ok(todoRes.findings.some((f) => f.rule === "unimplemented_stub"));

  const cleanRes = evaluateCodeQuality(
    [{ path: "backend/src/util/a.ts", action: "update", content: "export const x = 2;\n" }],
    orig
  );
  assert.equal(cleanRes.status, "passed");
  assert.equal(cleanRes.meaningfulChangeCount, 1);
});

test("scheduler prioritizes existing eligible proposals over re-scanning and skips unchanged commit_sha", async () => {
  const { env, ownerId } = await bootstrapSession();

  const upserted = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Fix untested route handler",
    category: "testing",
    severity: "high",
    problemDescription: "Route lacks direct contract test coverage.",
    evidence: [{ file: "backend/src/routes/example.ts" }],
    proposedSolution: "Add unit test for route handler.",
    expectedBenefits: "Prevent regressions.",
    riskLevel: "low",
    riskAssessment: "Isolated unit test addition with no runtime change.",
    effortEstimate: "small",
    acceptanceCriteria: "New test covers route contract and passes.",
    verificationMethod: "npm test",
    impactScore: 70,
    targetFiles: ["backend/src/routes/example.ts"],
    priorityScore: 80,
    requiresOwnerApproval: false,
  });

  // Even without force, scheduler must pick up existing eligible proposal instead of re-scanning
  const cycle1 = await runAutonomousAssessmentCycle(env, ownerId, {
    useAi: false,
    files: [{ path: "backend/src/a.ts", content: "export const a = 1;" }],
    nowMs: 1_760_000_000_000,
  });
  assert.equal(cycle1.ranAnalysis, false);
  assert.equal(cycle1.missionProposalId, upserted.proposal.id);
  assert.ok(cycle1.missionCreatedId !== null);
  assert.match(cycle1.skippedReason ?? "", /Prioritized existing eligible/i);

  // Snapshot matching current commit_sha must skip redundant analysis when backlog is clear
  await saveRepoSnapshot(env.DB, {
    ownerId,
    repoName: "stassenaci-byte/ACI",
    branchName: "main",
    commitSha: "abc123def456",
    fileCount: 1,
    inventory: { total_files: 1, paths: ["backend/src/a.ts"] },
    capabilities: [],
    healthSummary: {},
    sourceMode: "local_manifest",
  });

  const cycle2 = await runAutonomousAssessmentCycle(env, ownerId, {
    useAi: false,
    repoHeadSha: "abc123def456",
    cooldownMs: 60_000,
    nowMs: 1_760_005_000_000,
  });
  assert.equal(cycle2.ranAnalysis, false);
  assert.match(cycle2.skippedReason ?? "", /unchanged/i);
});

test("safety-blocked code generation is classified as blocked_safety/paused, never awaiting_approval", async () => {
  const { env, ownerId } = await bootstrapSession();
  env.ACI_GH_TOKEN = "ghp_test_token_placeholder_000000000000";
  env.GITHUB_REPO = "stassenaci-byte/ACI";

  const upserted = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Update protected safety policy",
    category: "security",
    severity: "high",
    problemDescription: "Test safety block classification.",
    evidence: [],
    proposedSolution: "Attempt invalid edit to test guard.",
    expectedBenefits: "Verify safety blocking.",
    riskLevel: "low",
    riskAssessment: "Exercises safety blocking path against protected file.",
    effortEstimate: "small",
    acceptanceCriteria: "Task is classified as blocked_safety, not awaiting_approval.",
    verificationMethod: "node --test",
    impactScore: 85,
    targetFiles: ["backend/src/ai/improvement-safety.ts"],
    priorityScore: 70,
    requiresOwnerApproval: false,
  });

  const mission = await createMission(env.DB, {
    ownerId,
    title: "Safety classification test",
    objective: "Ensure blocked patch does not masquerade as awaiting_approval.",
    priority: 70,
    concurrencyLimit: 1,
    maxRetries: 1,
  });

  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: upserted.proposal.id,
    taskType: "generate_code",
    priority: 70,
    targetFiles: ["backend/src/ai/improvement-safety.ts"],
    maxAttempts: 2,
  });

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/git/ref/heads/main")) {
      return Response.json({ object: { sha: "1111111111111111111111111111111111111111" } });
    }
    if (url.includes("/contents/backend/src/ai/improvement-safety.ts")) {
      return Response.json({
        content: btoa("export function ok() { return true; }\n"),
        sha: "2222222222222222222222222222222222222222",
      });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    diff_summary: "Disable guard",
                    files: [
                      {
                        path: "backend/src/ai/improvement-safety.ts",
                        action: "update",
                        content: "export function ok() { return false; }\n",
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    return new Response("Not Found", { status: 404 });
  };
  env.GEMINI_API_KEY = "test-gemini-key-for-mock";

  const step = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: mockFetch });
  assert.equal(step.status, "blocked_safety");
  assert.notEqual(step.status, "awaiting_approval");

  const updatedMission = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(updatedMission?.status, "paused");
  assert.notEqual(updatedMission?.status, "awaiting_approval");

  const updatedProposal = await getProposalById(env.DB, ownerId, upserted.proposal.id);
  assert.equal(updatedProposal?.status, "blocked");
});

test("15 engineering specialists, reusable project scaffolder, model router upgrades, and HTTP auth work end-to-end", async () => {
  const { env, sessionToken } = await bootstrapSession();
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${sessionToken}`,
  };

  // All 15 specialists registered honestly with cognitive engines exposed
  assert.equal(ENGINEERING_SPECIALISTS.length, 15);
  assert.ok(
    ENGINEERING_SPECIALISTS.every(
      (s) => s.execution_mode === "deterministic_module" || s.execution_mode === "hybrid_model_backed"
    )
  );
  const engineIds = new Set(listEcosystemEngineDescriptors(env).map((e) => e.id));
  assert.ok(engineIds.has("engineering.architecture"));
  assert.ok(engineIds.has("engineering.code_quality"));
  assert.ok(engineIds.has("engineering.specialists"));
  assert.ok(engineIds.has("creation.project_scaffold"));

  const panel = runEngineeringSpecialistPanel({
    env,
    goal: "Audit Android Kotlin Retrofit security and database migration architecture",
    files: [
      { path: "backend/src/routes/demo.ts", content: `export async function handleDemo() { return new Response("ok"); }` },
    ],
  });
  assert.ok(panel.selectedSpecialistIds.includes("android_kotlin"));
  assert.ok(panel.selectedSpecialistIds.includes("database_migrations"));
  assert.ok(panel.selectedSpecialistIds.includes("cybersecurity"));
  assert.ok(panel.selectedSpecialistIds.includes("software_architecture"));
  assert.match(panel.honest_disclosure, /not 15 separate trained neural models/i);

  // Reusable scaffolder across all 4 templates
  for (const template of ["cloudflare_worker_api", "web_ts", "android_compose", "cli_library"] as const) {
    const project = scaffoldSoftwareProject({
      name: "Task Pulse",
      goal: "Track engineering tasks offline",
      template,
    });
    assert.equal(project.publication_requires_approval, true);
    assert.ok(project.files.some((f) => f.role === "source" && f.bytes > 20));
    assert.ok(project.files.some((f) => f.role === "test" && f.bytes > 40));
    assert.ok(project.files.some((f) => f.path === "README.md"));
  }

  // Model router complexity + output validation
  assert.equal(estimatePromptComplexity("hi"), "simple");
  assert.equal(estimatePromptComplexity("Debug this route error"), "moderate");
  assert.equal(
    estimatePromptComplexity("Analyze circular architecture migration concurrency security audit"),
    "complex"
  );
  assert.ok(estimateTokenCount("abcd".repeat(10)) === 10);
  assert.equal(validateModelOutput('{"ok":true}', { expectJson: true }).valid, true);
  assert.equal(validateModelOutput("{bad json", { expectJson: true }).valid, false);
  assert.equal(validateModelOutput("", { minLength: 1 }).valid, false);
  assert.equal(
    validateModelOutput(`token=${"ghp_" + "a1b2c3d4e5f6".repeat(3)}`).valid,
    false
  );

  // Authenticated endpoints enforce 401 when missing session and 200/201 when authorized
  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/improvements/specialists"),
    env
  );
  assert.equal(unauth.status, 401);

  const listRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/improvements/specialists", { headers }),
    env
  );
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as { count: number };
  assert.equal(listBody.count, 15);

  const archRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/improvements/architecture", {
      method: "POST",
      headers,
      body: JSON.stringify({
        files: [
          { path: "backend/src/a.ts", content: `import { b } from "./b.js"; export const a = b;` },
          { path: "backend/src/b.ts", content: `import { a } from "./a.js"; export const b = a;` },
        ],
      }),
    }),
    env
  );
  assert.equal(archRes.status, 200);
  const archBody = (await archRes.json()) as { circularDependencies: string[][] };
  assert.equal(archBody.circularDependencies.length, 1);

  const scaffoldUnauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/creations/scaffold", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Demo", goal: "Test", template: "cli_library" }),
    }),
    env
  );
  assert.equal(scaffoldUnauth.status, 401);

  const scaffoldRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/creations/scaffold", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Demo Tool", goal: "Normalize text", template: "cli_library" }),
    }),
    env
  );
  assert.equal(scaffoldRes.status, 201);
  const scaffoldBody = (await scaffoldRes.json()) as { publication_requires_approval: boolean; files: unknown[] };
  assert.equal(scaffoldBody.publication_requires_approval, true);
  assert.ok(scaffoldBody.files.length >= 4);

  // Direct Android scaffolding must queue the same CI build as background creation tasks.
  env.GITHUB_REPO = "stassenaci-byte/ACI";
  env.ACI_GH_TOKEN = "test-github-token";
  const originalFetch = globalThis.fetch;
  let dispatchedUrl = "";
  let dispatchedPayload: Record<string, unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    dispatchedUrl = String(input);
    dispatchedPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    const androidScaffold = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/creations/scaffold", {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Field Notes", goal: "Capture field observations.", template: "android_compose" }),
      }),
      env
    );
    assert.equal(androidScaffold.status, 201);
    const androidBody = (await androidScaffold.json()) as { build_status: string; build_workflow_url: string; honest_disclosure: string };
    assert.equal(androidBody.build_status, "queued");
    assert.match(androidBody.build_workflow_url, /aci-build-generated-android/);
    assert.match(androidBody.honest_disclosure, /accepted.*build request/i);
    assert.ok(dispatchedUrl.endsWith("/actions/workflows/aci-build-generated-android.yml/dispatches"));
    const inputs = dispatchedPayload.inputs as Record<string, string>;
    assert.equal(inputs.project_name, "Field Notes");
    assert.ok(inputs.creation_id);
    assert.ok(inputs.source_archive_base64);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
