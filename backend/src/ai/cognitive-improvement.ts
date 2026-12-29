import type { Env } from "../env.js";
import { appendAuditEvent, getProposalById } from "../db/improvements.js";
import {
  COGNITIVE_PLAN_SCHEMA_VERSION,
  executeCognitivePlan,
  type CognitiveEngine,
  type CognitiveExecutionReport,
  type CognitivePlan,
  type CognitivePlanStep,
} from "./cognitive-core.js";
import {
  analyzeRepositoryAndDiscover,
  generateAndValidateCodeChange,
  planProposalWithReasoning,
  submitProposalPullRequest,
  type RepoManifestFile,
} from "./improvement-engine.js";
import type { AnchoredPatchOperation } from "./improvement-patch.js";
import {
  diagnoseAndRepairProposalFromCi,
  fetchCiFailureDiagnostics,
  learnFromProposalOutcome,
} from "./improvement-repair.js";
import { sanitizeSecretText, type FileChangeCandidate } from "./improvement-safety.js";

export type CognitiveImprovementStage =
  | "analyze"
  | "plan"
  | "generate"
  | "submit_pr"
  | "check_ci"
  | "repair"
  | "learn";

export const IMPROVEMENT_ENGINE_IDS = {
  analyze: "self_dev.analyze",
  plan: "self_dev.plan",
  generate: "self_dev.generate",
  submitPr: "self_dev.submit_pr",
  checkCi: "self_dev.check_ci",
  repair: "self_dev.repair",
  learn: "self_dev.learn",
} as const;

export interface BuildCognitiveImprovementPlanOptions {
  goalId?: string;
  ownerId: string;
  proposalId: string;
  objective: string;
  stages: CognitiveImprovementStage[];
  requiresApprovalForMutation?: boolean;
  stageInputs?: Partial<Record<CognitiveImprovementStage, Record<string, unknown>>>;
  now?: number;
}

export interface RunCognitiveImprovementOptions {
  stages?: CognitiveImprovementStage[];
  approvedStepIds?: ReadonlySet<string>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  files?: RepoManifestFile[];
  changes?: FileChangeCandidate[];
  anchoredPatches?: AnchoredPatchOperation[];
  originalContents?: ReadonlyMap<string, string>;
  branchName?: string;
  commitMessage?: string;
  prTitle?: string;
  prBody?: string;
  expectedBaseSha?: string;
  expectedBranchHeadSha?: string;
  maxRepairRetries?: number;
  now?: () => number;
}

function buildSecretList(env: Env): string[] {
  return [
    env.GEMINI_API_KEY,
    env.GITHUB_TOKEN,
    env.ACI_GH_TOKEN,
    env.TOKEN_ENCRYPTION_KEY,
    env.GOOGLE_OAUTH_CLIENT_SECRET,
    env.ACI_BOOTSTRAP_SECRET,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

/**
 * Wraps the existing self-improvement modules as versioned CognitiveEngine adapters.
 * Zero duplicate schedulers, queues, or storage tables are created.
 */
export function createImprovementCognitiveEngines(
  env: Env,
  options: { fetchImpl?: typeof fetch } = {}
): CognitiveEngine[] {
  const fetchImpl = options.fetchImpl ?? fetch;

  const analyzeEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.analyze,
      version: "1.0.0",
      capabilities: ["repo_analysis", "defect_detection", "capability_discovery"],
      status: "ready",
    },
    async execute(input, context) {
      return analyzeRepositoryAndDiscover(env, context.ownerId, {
        sourceMode:
          input.sourceMode === "github" ||
          input.sourceMode === "snapshot" ||
          input.sourceMode === "local_manifest"
            ? input.sourceMode
            : undefined,
        files: Array.isArray(input.files) ? (input.files as RepoManifestFile[]) : undefined,
        repoName: typeof input.repoName === "string" ? input.repoName : undefined,
        branchName: typeof input.branchName === "string" ? input.branchName : undefined,
        commitSha: typeof input.commitSha === "string" ? input.commitSha : null,
        useAi: typeof input.useAi === "boolean" ? input.useAi : false,
        fetchImpl,
      });
    },
  };

  const planEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.plan,
      version: "1.0.0",
      capabilities: ["proposal_planning", "risk_assessment"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      return planProposalWithReasoning(env, context.ownerId, proposalId, fetchImpl);
    },
  };

  const generateEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.generate,
      version: "1.0.0",
      capabilities: ["code_generation", "anchored_patching", "safety_validation"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      return generateAndValidateCodeChange(env, context.ownerId, proposalId, {
        changes: Array.isArray(input.changes) ? (input.changes as FileChangeCandidate[]) : undefined,
        anchoredPatches: Array.isArray(input.anchoredPatches)
          ? (input.anchoredPatches as AnchoredPatchOperation[])
          : undefined,
        originalContents:
          input.originalContents instanceof Map
            ? (input.originalContents as ReadonlyMap<string, string>)
            : undefined,
        diffSummary: typeof input.diffSummary === "string" ? input.diffSummary : undefined,
        branchName: typeof input.branchName === "string" ? input.branchName : undefined,
        fetchImpl,
      });
    },
  };

  const submitPrEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.submitPr,
      version: "1.0.0",
      capabilities: ["isolated_branch", "draft_pull_request"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      const generateOut = context.dependencyOutputs.generate as
        | { branchName?: string }
        | undefined;
      return submitProposalPullRequest(env, context.ownerId, proposalId, {
        changes: Array.isArray(input.changes) ? (input.changes as FileChangeCandidate[]) : undefined,
        branchName:
          typeof input.branchName === "string"
            ? input.branchName
            : generateOut?.branchName,
        commitMessage: typeof input.commitMessage === "string" ? input.commitMessage : undefined,
        prTitle: typeof input.prTitle === "string" ? input.prTitle : undefined,
        prBody: typeof input.prBody === "string" ? input.prBody : undefined,
        expectedBaseSha:
          typeof input.expectedBaseSha === "string" ? input.expectedBaseSha : undefined,
        expectedBranchHeadSha:
          typeof input.expectedBranchHeadSha === "string"
            ? input.expectedBranchHeadSha
            : undefined,
        fetchImpl,
      });
    },
  };

  const checkCiEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.checkCi,
      version: "1.0.0",
      capabilities: ["ci_diagnostics", "verification_inspection"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      const prOut = context.dependencyOutputs.submit_pr as
        | { branchName?: string; prNumber?: number }
        | undefined;
      return fetchCiFailureDiagnostics(env, context.ownerId, proposalId, {
        branchName:
          typeof input.branchName === "string" ? input.branchName : prOut?.branchName,
        prNumber: typeof input.prNumber === "number" ? input.prNumber : prOut?.prNumber,
        fetchImpl,
      });
    },
  };

  const repairEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.repair,
      version: "1.0.0",
      capabilities: ["failure_diagnosis", "bounded_repair"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      return diagnoseAndRepairProposalFromCi(env, context.ownerId, proposalId, {
        maxRetries: typeof input.maxRetries === "number" ? input.maxRetries : 2,
        fetchImpl,
      });
    },
  };

  const learnEngine: CognitiveEngine = {
    descriptor: {
      id: IMPROVEMENT_ENGINE_IDS.learn,
      version: "1.0.0",
      capabilities: ["epistemic_learning", "outcome_memory"],
      status: "ready",
    },
    async execute(input, context) {
      const proposalId = String(input.proposalId ?? "");
      const recordType =
        input.recordType === "success" ||
        input.recordType === "failure" ||
        input.recordType === "lesson" ||
        input.recordType === "root_cause"
          ? input.recordType
          : "lesson";
      const learningId = await learnFromProposalOutcome(env, context.ownerId, proposalId, {
        recordType,
        title:
          typeof input.title === "string" && input.title.trim()
            ? input.title.trim()
            : `Cognitive improvement checkpoint for ${proposalId}`,
        summary:
          typeof input.summary === "string" && input.summary.trim()
            ? input.summary.trim()
            : `Completed cognitive workflow stages: ${context.goal.objective}`,
        tags: Array.isArray(input.tags)
          ? input.tags.filter((t): t is string => typeof t === "string")
          : ["cognitive_core"],
      });
      return { learningId, recordType };
    },
  };

  return [
    analyzeEngine,
    planEngine,
    generateEngine,
    submitPrEngine,
    checkCiEngine,
    repairEngine,
    learnEngine,
  ];
}

export function buildCognitiveImprovementPlan(
  options: BuildCognitiveImprovementPlanOptions
): CognitivePlan {
  const nowIso = new Date(options.now ?? Date.now()).toISOString();
  const goalId = options.goalId?.trim() || `cog-imp-${crypto.randomUUID()}`;
  const orderedStages: CognitiveImprovementStage[] = [];
  const seen = new Set<CognitiveImprovementStage>();
  for (const stage of options.stages) {
    if (!seen.has(stage)) {
      seen.add(stage);
      orderedStages.push(stage);
    }
  }

  const stageToEngine: Record<CognitiveImprovementStage, string> = {
    analyze: IMPROVEMENT_ENGINE_IDS.analyze,
    plan: IMPROVEMENT_ENGINE_IDS.plan,
    generate: IMPROVEMENT_ENGINE_IDS.generate,
    submit_pr: IMPROVEMENT_ENGINE_IDS.submitPr,
    check_ci: IMPROVEMENT_ENGINE_IDS.checkCi,
    repair: IMPROVEMENT_ENGINE_IDS.repair,
    learn: IMPROVEMENT_ENGINE_IDS.learn,
  };

  const mutatingStages = new Set<CognitiveImprovementStage>([
    "generate",
    "submit_pr",
    "repair",
  ]);

  const steps: CognitivePlanStep[] = [];
  let prevStepId: string | undefined;
  for (const stage of orderedStages) {
    steps.push({
      id: stage,
      engineId: stageToEngine[stage],
      input: {
        proposalId: options.proposalId,
        ...(options.stageInputs?.[stage] ?? {}),
      },
      ...(prevStepId ? { dependsOn: [prevStepId] } : {}),
      requiresOwnerApproval:
        Boolean(options.requiresApprovalForMutation) && mutatingStages.has(stage),
    });
    prevStepId = stage;
  }

  return {
    schemaVersion: COGNITIVE_PLAN_SCHEMA_VERSION,
    goal: {
      id: goalId,
      ownerId: options.ownerId,
      objective: options.objective,
      constraints: [
        "free_first",
        "no_google_drive_dependency",
        "no_auto_merge",
        "fail_closed_safety",
      ],
      createdAt: nowIso,
    },
    steps,
    createdAt: nowIso,
  };
}

/**
 * Coordinates a proposal's self-development workflow through the central Cognitive Core.
 * Persists strictly allowlisted, non-secret checkpoint audit entries (no code/prompts/tokens).
 */
export async function runCognitiveImprovementWorkflow(
  env: Env,
  ownerId: string,
  proposalId: string,
  options: RunCognitiveImprovementOptions = {}
): Promise<{
  plan: CognitivePlan;
  report: CognitiveExecutionReport;
  checkpointsPersisted: number;
}> {
  const proposal = await getProposalById(env.DB, ownerId, proposalId);
  if (!proposal) {
    throw new Error("Proposal not found.");
  }

  const stages: CognitiveImprovementStage[] =
    options.stages && options.stages.length > 0 ? options.stages : ["plan"];

  // Fail-closed: if the proposal requires owner approval and is not already approved/in_progress,
  // mutating stages require explicit step approval inside approvedStepIds.
  const requiresApprovalForMutation =
    proposal.requires_owner_approval &&
    proposal.status !== "approved" &&
    proposal.status !== "in_progress";

  const stageInputs: Partial<Record<CognitiveImprovementStage, Record<string, unknown>>> = {
    analyze: options.files ? { files: options.files } : undefined,
    generate: {
      ...(options.changes ? { changes: options.changes } : {}),
      ...(options.anchoredPatches ? { anchoredPatches: options.anchoredPatches } : {}),
      ...(options.originalContents ? { originalContents: options.originalContents } : {}),
      ...(options.branchName ? { branchName: options.branchName } : {}),
    },
    submit_pr: {
      ...(options.changes ? { changes: options.changes } : {}),
      ...(options.branchName ? { branchName: options.branchName } : {}),
      ...(options.commitMessage ? { commitMessage: options.commitMessage } : {}),
      ...(options.prTitle ? { prTitle: options.prTitle } : {}),
      ...(options.prBody ? { prBody: options.prBody } : {}),
      ...(options.expectedBaseSha ? { expectedBaseSha: options.expectedBaseSha } : {}),
      ...(options.expectedBranchHeadSha
        ? { expectedBranchHeadSha: options.expectedBranchHeadSha }
        : {}),
    },
    repair: {
      maxRetries: options.maxRepairRetries ?? 2,
    },
  };

  const plan = buildCognitiveImprovementPlan({
    ownerId,
    proposalId,
    objective: `Self-development workflow for proposal "${proposal.title}"`,
    stages,
    requiresApprovalForMutation,
    stageInputs,
    now: options.now ? options.now() : Date.now(),
  });

  const engines = createImprovementCognitiveEngines(env, {
    fetchImpl: options.fetchImpl,
  });

  const secrets = buildSecretList(env);
  let checkpointsPersisted = 0;

  const report = await executeCognitivePlan(plan, engines, {
    approvedStepIds: options.approvedStepIds,
    signal: options.signal,
    now: options.now,
    onCheckpoint: async (checkpoint) => {
      const lastEvidence = checkpoint.evidence[checkpoint.evidence.length - 1];
      const safeError = lastEvidence?.error
        ? sanitizeSecretText(lastEvidence.error, secrets).slice(0, 240)
        : null;

      await appendAuditEvent(env.DB, {
        ownerId,
        eventType: "cognitive_improvement_checkpoint",
        actor: "engine",
        entityType: "proposal",
        entityId: proposalId,
        severity:
          checkpoint.status === "failed"
            ? "error"
            : checkpoint.status === "blocked" || checkpoint.status === "cancelled"
              ? "warning"
              : "info",
        summary: `Cognitive Core checkpoint for proposal "${proposal.title}": ${checkpoint.status} (${checkpoint.completedStepIds.length}/${plan.steps.length} steps).`,
        metadata: {
          goal_id: checkpoint.goalId,
          proposal_id: proposalId,
          status: checkpoint.status,
          completed_step_ids: checkpoint.completedStepIds,
          total_steps: plan.steps.length,
          last_step_id: lastEvidence?.stepId ?? null,
          last_engine_id: lastEvidence?.engineId ?? null,
          last_step_status: lastEvidence?.status ?? null,
          error_summary: safeError,
        },
      });
      checkpointsPersisted += 1;
    },
  });

  return { plan, report, checkpointsPersisted };
}
