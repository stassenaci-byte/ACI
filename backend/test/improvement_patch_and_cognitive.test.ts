import test from "node:test";
import assert from "node:assert/strict";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";
import {
  applyAnchoredPatches,
  sha256HexText,
} from "../src/ai/improvement-patch.js";
import {
  generateAndValidateCodeChange,
} from "../src/ai/improvement-engine.js";
import {
  buildCognitiveImprovementPlan,
  createImprovementCognitiveEngines,
  IMPROVEMENT_ENGINE_IDS,
  runCognitiveImprovementWorkflow,
} from "../src/ai/cognitive-improvement.js";
import {
  getProposalById,
  listAuditEvents,
  updateProposalStatusAndPlan,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";

async function setupEnvAndProposal(options?: {
  requiresOwnerApproval?: boolean;
  status?: "discovered" | "awaiting_approval" | "approved";
}) {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "AIzaSyFAKE_TEST_SECRET_VALUE_9999999",
  });
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "cog@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  const ownerId = body.owner.id;

  const upserted = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    category: "bug",
    severity: "medium",
    title: "Add input validation guard",
    problemDescription: "Helper accepts blank strings without explicit validation.",
    proposedSolution: "Add a clean guard in helper.ts using an anchored patch.",
    expectedBenefits: "Prevents blank-string edge-case failures.",
    riskLevel: "low",
    riskAssessment: "Scoped single-function guard with zero breaking API changes.",
    effortEstimate: "S (15m)",
    acceptanceCriteria: "Blank input is trimmed and handled safely; existing tests stay green.",
    verificationMethod: "npm --prefix backend test",
    priorityScore: 72,
    impactScore: 65,
    targetFiles: ["backend/src/utils/helper.ts"],
    requiresOwnerApproval: options?.requiresOwnerApproval ?? true,
  });
  const proposalId = upserted.proposal.id;
  if (options?.status) {
    await updateProposalStatusAndPlan(env.DB, {
      ownerId,
      proposalId,
      status: options.status,
    });
  }
  return { env, ownerId, sessionToken: body.session_token, proposalId };
}

test("applyAnchoredPatches applies create_file, replace_anchored, and full_replace with exact SHA-256 and line deltas", async () => {
  const originalFile = [
    "export function greet(name: string): string {",
    "  return `Hello, ${name}`;",
    "}",
  ].join("\n");
  const originalSha = await sha256HexText(originalFile);

  const originals = new Map<string, string>([
    ["backend/src/utils/greet.ts", originalFile],
    ["backend/src/utils/old.ts", "export const v = 1;\n"],
  ]);

  const result = await applyAnchoredPatches(
    [
      {
        mode: "replace_anchored",
        path: "backend/src/utils/greet.ts",
        expectedSha256: originalSha,
        hunks: [
          {
            search: "  return `Hello, ${name}`;",
            replace: [
              "  const clean = name.trim();",
              "  if (!clean) return \"Hello\";",
              "  return `Hello, ${clean}`;",
            ].join("\n"),
            contextLabel: "trim empty name",
          },
        ],
      },
      {
        mode: "full_replace",
        path: "backend/src/utils/old.ts",
        content: "export const v = 2;\n",
      },
      {
        mode: "create_file",
        path: "backend/src/utils/new.ts",
        content: "export const ok = true;\n",
      },
    ],
    originals
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changes.length, 3);
  assert.equal(result.summaries[0]?.beforeSha256, originalSha);
  assert.equal(result.summaries[0]?.hunksApplied, 1);
  assert.equal(result.summaries[0]?.linesAdded, 3);
  assert.equal(result.summaries[0]?.linesRemoved, 1);
  assert.equal(result.summaries[2]?.action, "create");
  assert.equal(result.summaries[2]?.beforeSha256, null);
});

test("applyAnchoredPatches fails closed on traversal, missing anchor, ambiguous anchor, stale SHA, and missing source", async () => {
  const originals = new Map<string, string>([
    ["backend/src/dup.ts", "const x = 1;\nconst x = 1;\n"],
    ["backend/src/one.ts", "export const value = 10;\n"],
    ["backend/src/existing.ts", "export const exists = true;\n"],
  ]);

  const res = await applyAnchoredPatches(
    [
      { mode: "create_file", path: "../escape.ts", content: "bad" },
      {
        mode: "replace_anchored",
        path: "backend/src/dup.ts",
        hunks: [{ search: "const x = 1;", replace: "const x = 2;" }],
      },
      {
        mode: "replace_anchored",
        path: "backend/src/one.ts",
        expectedSha256: "0000000000000000000000000000000000000000000000000000000000000000",
        hunks: [{ search: "missing anchor", replace: "nope" }],
      },
      {
        mode: "create_file",
        path: "backend/src/one.ts",
        content: "duplicate target path",
      },
      {
        mode: "full_replace",
        path: "backend/src/unfetched.ts",
        content: "blind overwrite",
      },
      {
        mode: "create_file",
        path: "backend/src/existing.ts",
        content: "overwrite existing",
      },
    ],
    originals
  );

  assert.equal(res.ok, false);
  if (res.ok) return;
  const codes = new Set(res.errors.map((e) => e.code));
  assert.ok(codes.has("INVALID_PATH"));
  assert.ok(codes.has("AMBIGUOUS_ANCHOR"));
  assert.ok(codes.has("STALE_SOURCE_SHA"));
  assert.ok(codes.has("DUPLICATE_PATH"));
  assert.ok(codes.has("MISSING_SOURCE"));
  assert.ok(codes.has("FILE_ALREADY_EXISTS"));
});

test("generateAndValidateCodeChange resolves anchoredPatches and fails closed on invalid anchor", async () => {
  const { env, ownerId, proposalId } = await setupEnvAndProposal({
    requiresOwnerApproval: true,
    status: "approved",
  });
  const baseSource = "export function norm(s: string): string {\n  return s;\n}\n";
  const baseSha = await sha256HexText(baseSource);
  const originals = new Map([["backend/src/utils/helper.ts", baseSource]]);

  await assert.rejects(
    () =>
      generateAndValidateCodeChange(env, ownerId, proposalId, {
        originalContents: originals,
        anchoredPatches: [
          {
            mode: "replace_anchored",
            path: "backend/src/utils/helper.ts",
            expectedSha256: baseSha,
            hunks: [{ search: "DOES_NOT_EXIST", replace: "return s.trim();" }],
          },
        ],
      }),
    /ANCHORED_PATCH_FAILED|Anchored patch validation failed closed/i
  );

  const ok = await generateAndValidateCodeChange(env, ownerId, proposalId, {
    originalContents: originals,
    anchoredPatches: [
      {
        mode: "replace_anchored",
        path: "backend/src/utils/helper.ts",
        expectedSha256: baseSha,
        hunks: [{ search: "  return s;", replace: "  return s.trim();" }],
      },
    ],
  });
  assert.equal(ok.safetyStatus, "passed");
  assert.equal(ok.provider, "anchored_patch_supplied");
  assert.equal(ok.patchSummaries?.length, 1);
  assert.equal(ok.patchSummaries?.[0]?.hunksApplied, 1);
});

test("Cognitive Core wraps self-development adapters, enforces owner approval gates, honors cancellation, and writes non-secret checkpoints", async () => {
  const { env, ownerId, sessionToken, proposalId } = await setupEnvAndProposal({
    requiresOwnerApproval: true,
    status: "awaiting_approval",
  });

  const engines = createImprovementCognitiveEngines(env);
  const ids = new Set(engines.map((e) => e.descriptor.id));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.analyze));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.plan));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.generate));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.submitPr));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.checkCi));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.repair));
  assert.ok(ids.has(IMPROVEMENT_ENGINE_IDS.learn));

  // Mutating step MUST be blocked when owner approval is absent
  const blocked = await runCognitiveImprovementWorkflow(env, ownerId, proposalId, {
    stages: ["plan", "generate"],
  });
  assert.equal(blocked.report.status, "blocked");
  assert.deepEqual(blocked.report.completedStepIds, ["plan"]);
  assert.ok(blocked.checkpointsPersisted >= 2);

  // Verify audit trail stores strictly allowlisted non-secret checkpoint metadata
  const events = await listAuditEvents(env.DB, ownerId, 20);
  const checkpoints = events.filter((e) => e.event_type === "cognitive_improvement_checkpoint");
  assert.ok(checkpoints.length >= 2);
  const serialized = JSON.stringify(checkpoints);
  assert.ok(!serialized.includes(env.GEMINI_API_KEY!));

  // Verify AbortSignal cancellation stops execution cleanly before any step
  const controller = new AbortController();
  controller.abort();
  const cancelled = await runCognitiveImprovementWorkflow(env, ownerId, proposalId, {
    stages: ["plan"],
    signal: controller.signal,
  });
  assert.equal(cancelled.report.status, "cancelled");
  assert.equal(cancelled.report.completedStepIds.length, 0);

  // Approve proposal and run via HTTP endpoint with plan + learn stage
  await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "approved" });
  const plan = buildCognitiveImprovementPlan({
    ownerId,
    proposalId,
    objective: "Verify DAG wiring",
    stages: ["plan", "learn"],
  });
  assert.equal(plan.steps[1]?.dependsOn?.[0], "plan");

  const httpRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/improvements/proposals/${proposalId}/cognitive-run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        stages: ["plan", "learn"],
      }),
    }),
    env
  );
  assert.equal(httpRes.status, 200);
  const body = (await httpRes.json()) as {
    report: { status: string; completedStepIds: string[] };
    checkpoints_persisted: number;
  };
  assert.equal(body.report.status, "completed");
  assert.deepEqual(body.report.completedStepIds, ["plan", "learn"]);
  assert.ok(body.checkpoints_persisted >= 2);

  const proposalAfter = await getProposalById(env.DB, ownerId, proposalId);
  assert.ok(proposalAfter?.plan);
});
