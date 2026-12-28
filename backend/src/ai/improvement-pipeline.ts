/**
 * Coordinated 10-Stage Autonomous Engineering Pipeline & 9-Category Failure Diagnosis.
 *
 * Stages:
 *   1. Researcher            — gathers dependency graph, cross-layer links, epistemic memory, injection scan
 *   2. Architect             — computes real ChangeImpactReport (API/DB/security compatibility, blast radius)
 *   3. Planner               — orders executable tasks with dependencies & acceptance criteria
 *   4. Developer             — reports/validates atomic isolated-branch changes
 *   5. Reviewer              — independent safety, test-weakening, dependency/script, and injection gate
 *   6. Tester                — maps verification plan & summarizes real D1 test run evidence
 *   7. FailureInvestigator   — 9-category root-cause classifier + code-fixability determination
 *   8. RepairEngineer        — competing repair hypotheses + repeated-strategy suppression
 *   9. AcceptanceVerifier    — fail-closed verification of all criteria and safety gates
 *  10. LearningSystem        — epistemic memory provenance summary & optional lesson recording
 *
 * HONESTY: Never claims multiple independent AI models ran when deterministic
 * analysis or a single routed zero-cost provider was used.
 */
import type { Env } from "../env.js";
import {
  getProposalDetail,
  listFailedRepairStrategyFingerprints,
  listMissions,
  searchLearningRecords,
  summarizeEpistemicMemory,
  type EpistemicMemorySummary,
} from "../db/improvements.js";
import { sha256Hex } from "../security/crypto.js";
import { listProviderDescriptors } from "./provider-registry.js";
import {
  analyzeChangeImpact,
  buildRepositoryDependencyGraph,
  reviewDependencyAndScriptChanges,
  scanUntrustedRepoContentForInjections,
  type ChangeImpactReport,
  type SourceInputFile,
} from "./improvement-intelligence.js";
import {
  evaluateCodeChangesSafety,
  type FileChangeCandidate,
} from "./improvement-safety.js";
import { evaluatePatchForTestWeakening } from "./improvement-test-guard.js";
import { selectVerificationPlan } from "./improvement-verification.js";

export type FailureRootCauseCategory =
  | "app_code"
  | "test_code"
  | "configuration"
  | "dependencies"
  | "permissions"
  | "external_service"
  | "network"
  | "database_state"
  | "ci_infrastructure";

export interface FailureRootCauseReport {
  category: FailureRootCauseCategory;
  codeFixable: boolean;
  confidence: number;
  matchedSignals: string[];
  responsibleFiles: string[];
  recommendedAction: string;
  summary: string;
}

const FAILURE_CATEGORY_RULES: ReadonlyArray<{
  category: FailureRootCauseCategory;
  codeFixable: boolean;
  patterns: ReadonlyArray<{ label: string; regex: RegExp }>;
  recommendedAction: string;
}> = [
  {
    category: "permissions",
    codeFixable: false,
    patterns: [
      { label: "http_401_403", regex: /\b(?:401|403|unauthorized|forbidden|permission denied|resource not accessible by integration|bad credentials)\b/i },
      { label: "missing_secret", regex: /\b(?:secret|token)\s+(?:is\s+)?(?:missing|not set|not configured|expired)\b/i },
    ],
    recommendedAction: "Do NOT spend repair retries on code changes; verify GitHub/provider token scopes and owner secrets.",
  },
  {
    category: "external_service",
    codeFixable: false,
    patterns: [
      { label: "rate_limit_or_quota", regex: /\b(?:rate limit|429|too many requests|quota exceeded|502|503|504|service unavailable|bad gateway)\b/i },
      { label: "upstream_outage", regex: /\b(?:upstream.*(?:failed|down|outage)|github.*5\d\d)\b/i },
    ],
    recommendedAction: "Wait for upstream recovery or rate-limit reset; do NOT modify source code.",
  },
  {
    category: "network",
    codeFixable: false,
    patterns: [
      { label: "network_error", regex: /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|network timeout|socket hang up)\b/i },
    ],
    recommendedAction: "Retry CI job once network recovers; do NOT alter application logic.",
  },
  {
    category: "ci_infrastructure",
    codeFixable: false,
    patterns: [
      { label: "runner_infra", regex: /\b(?:no space left on device|runner.*(?:lost|shutdown|cancelled)|hosted runner|oom[- ]killed|exit code 137|disk full|action.*not found)\b/i },
    ],
    recommendedAction: "Escalate to owner/runner check; CI environment failure cannot be fixed with an app code patch.",
  },
  {
    category: "database_state",
    codeFixable: false,
    patterns: [
      { label: "d1_or_sqlite_state", regex: /\b(?:no such table|no such column|SQLITE_BUSY|database is locked|FOREIGN KEY constraint failed|d1_migrations|UNIQUE constraint failed)\b/i },
    ],
    recommendedAction: "Verify D1 migration order/state and add an additive migration or idempotency guard only with owner review.",
  },
  {
    category: "dependencies",
    codeFixable: true,
    patterns: [
      { label: "missing_module_or_dep", regex: /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|Could not resolve|Could not find .*\.jar|Unresolved reference:.*androidx|peer dependency)\b/i },
      { label: "version_conflict", regex: /\b(?:incompatible version|Kotlin metadata version|duplicate class|ERESOLVE)\b/i },
    ],
    recommendedAction: "Check version alignment and import paths; never add unpinned or untrusted dependencies.",
  },
  {
    category: "configuration",
    codeFixable: true,
    patterns: [
      { label: "config_error", regex: /\b(?:wrangler\.toml|tsconfig|JSON\.parse|invalid json|syntax error in yaml|missing binding|env var.*required)\b/i },
    ],
    recommendedAction: "Fix non-protected config mismatch (note: wrangler.toml and workflows require manual owner edit).",
  },
  {
    category: "test_code",
    codeFixable: true,
    patterns: [
      { label: "test_assertion_or_fixture", regex: /\b(?:AssertionError|expected.*but was|Failed to retrieve bounds|TestTag|could not find any node|ComposeTestRule|Robolectric|test\.ts:\d+|Test\.kt:\d+)\b/i },
    ],
    recommendedAction: "Inspect whether the test fixture/selector drifted or app behavior regressed; NEVER delete, skip, or weaken assertions.",
  },
  {
    category: "app_code",
    codeFixable: true,
    patterns: [
      { label: "ts_compile_error", regex: /\berror TS\d+\b/i },
      { label: "kotlin_compile_error", regex: /\be: file:\/\/.*\.kt:\d+:/i },
      { label: "runtime_exception", regex: /\b(?:TypeError|ReferenceError|RangeError|NullPointerException|IllegalStateException|ClassCastException)\b/i },
    ],
    recommendedAction: "Apply minimal targeted fix in the responsible source module and add a regression test.",
  },
];

export function classifyFailureRootCause(params: {
  suiteName: string;
  failureLogText: string;
  targetFiles?: string[];
}): FailureRootCauseReport {
  const text = `${params.suiteName}\n${params.failureLogText}`;
  // Unknown or empty diagnostics must fail closed. Defaulting to app_code here
  // would incorrectly authorize an automated source patch without evidence.
  let bestRule: (typeof FAILURE_CATEGORY_RULES)[number] | null = null;
  let bestHits: string[] = [];
  const matchedRules: Array<{ rule: (typeof FAILURE_CATEGORY_RULES)[number]; hits: string[] }> = [];

  for (const rule of FAILURE_CATEGORY_RULES) {
    const hits: string[] = [];
    for (const p of rule.patterns) {
      if (p.regex.test(text)) hits.push(p.label);
    }
    if (hits.length > 0) matchedRules.push({ rule, hits });
    if (hits.length > bestHits.length) {
      bestHits = hits;
      bestRule = rule;
    }
  }

  const responsibleFiles = (params.targetFiles ?? []).filter((f) => {
    const base = f.split("/").pop() ?? f;
    return text.includes(f) || (base.length >= 6 && text.includes(base));
  });

  // No matched signature is not evidence of an application defect. Keep the
  // public category union stable, but mark this app_code fallback non-fixable.
  if (!bestRule || bestHits.length === 0) {
    return {
      category: "app_code",
      codeFixable: false,
      confidence: 0.1,
      matchedSignals: [],
      responsibleFiles,
      recommendedAction: "Insufficient diagnostic evidence. Collect complete CI logs and classify the failure before attempting any source-code repair.",
      summary: "Failure origin is unknown; automated code repair is disabled until a concrete failure signal is identified.",
    };
  }

  // Conflicting top-ranked categories are ambiguous evidence. Do not let
  // rule ordering silently choose a repairable category over a non-repairable one.
  const topMatches = matchedRules.filter((match) => match.hits.length === bestHits.length);
  const topCategories = new Set(topMatches.map((match) => match.rule.category));
  if (topCategories.size > 1) {
    return {
      category: "app_code",
      codeFixable: false,
      confidence: 0.1,
      matchedSignals: [...new Set(topMatches.flatMap((match) => match.hits))],
      responsibleFiles,
      recommendedAction: "Conflicting failure signatures were detected. Preserve diagnostics and require explicit owner review before any automated repair.",
      summary: "Failure classification is ambiguous; automated code repair is disabled.",
    };
  }

  const confidence = bestHits.length >= 2 ? 0.9 : 0.72;
  return {
    category: bestRule.category,
    codeFixable: bestRule.codeFixable,
    confidence,
    matchedSignals: bestHits,
    responsibleFiles,
    recommendedAction: bestRule.recommendedAction,
    summary: `Classified failure as "${bestRule.category}" (codeFixable=${bestRule.codeFixable}, signals=${bestHits.join(", ")}).`,
  };
}

export async function computeRepairStrategyFingerprint(params: {
  proposalId: string;
  targetFiles: string[];
  failureCategory: FailureRootCauseCategory;
  errorSignature: string;
  strategyKey: string;
}): Promise<string> {
  const canonicalFiles = [...params.targetFiles].map((f) => f.trim().toLowerCase()).sort().join(",");
  const sig = params.errorSignature
    .toLowerCase()
    .replace(/\b[0-9a-f]{7,40}\b/g, "<sha>")
    .replace(/\d+/g, "<n>")
    .slice(0, 180);
  const raw = `${params.proposalId}|${canonicalFiles}|${params.failureCategory}|${sig}|${params.strategyKey.toLowerCase()}`;
  return (await sha256Hex(raw)).slice(0, 24);
}

export interface RepairHypothesis {
  id: string;
  strategyKey: string;
  description: string;
  safetyScore: number;
  fingerprint: string;
  alreadyFailed: boolean;
}

export async function generateRepairHypotheses(params: {
  proposalId: string;
  targetFiles: string[];
  rootCause: FailureRootCauseReport;
  errorSignature: string;
  failedStrategyFingerprints: string[];
}): Promise<{
  hypotheses: RepairHypothesis[];
  selected: RepairHypothesis | null;
  allExhausted: boolean;
}> {
  const failedSet = new Set(params.failedStrategyFingerprints);
  const templates: Array<{ strategyKey: string; description: string; safetyScore: number }> = [];

  if (!params.rootCause.codeFixable) {
    return { hypotheses: [], selected: null, allExhausted: false };
  }

  switch (params.rootCause.category) {
    case "test_code":
      templates.push(
        {
          strategyKey: "fix_app_behavior_preserve_test",
          description: "Inspect app behavior first and fix regression while keeping all existing test assertions intact.",
          safetyScore: 95,
        },
        {
          strategyKey: "align_test_fixture_with_contract",
          description: "Update stale test fixture/selector only if the real contract changed intentionally, preserving assertion strength.",
          safetyScore: 78,
        }
      );
      break;
    case "dependencies":
      templates.push(
        {
          strategyKey: "fix_import_or_export_path",
          description: "Repair mismatched import/export specifier using existing installed project modules.",
          safetyScore: 92,
        },
        {
          strategyKey: "align_existing_version_reference",
          description: "Align version reference with already-installed workspace packages without adding remote/unpinned deps.",
          safetyScore: 74,
        }
      );
      break;
    case "configuration":
      templates.push(
        {
          strategyKey: "minimal_config_key_fix",
          description: "Fix invalid non-protected config key/JSON syntax while keeping security defaults unchanged.",
          safetyScore: 86,
        },
        {
          strategyKey: "restore_backward_compatible_default",
          description: "Add safe backward-compatible default fallback for missing optional configuration.",
          safetyScore: 80,
        }
      );
      break;
    default:
      templates.push(
        {
          strategyKey: "minimal_targeted_source_fix",
          description: "Apply the smallest type-safe fix directly in the responsible source file(s) plus a regression assertion.",
          safetyScore: 94,
        },
        {
          strategyKey: "boundary_guard_and_error_handling",
          description: "Add explicit input/null/state validation at the failing boundary without swallowing errors.",
          safetyScore: 85,
        },
        {
          strategyKey: "revert_regressive_hunk_and_reapply",
          description: "Isolate the regressive hunk against the original base SHA and reapply minimally.",
          safetyScore: 76,
        }
      );
      break;
  }

  const hypotheses: RepairHypothesis[] = [];
  for (const t of templates) {
    const fp = await computeRepairStrategyFingerprint({
      proposalId: params.proposalId,
      targetFiles: params.targetFiles,
      failureCategory: params.rootCause.category,
      errorSignature: params.errorSignature,
      strategyKey: t.strategyKey,
    });
    hypotheses.push({
      id: `hyp-${fp.slice(0, 8)}`,
      strategyKey: t.strategyKey,
      description: t.description,
      safetyScore: t.safetyScore,
      fingerprint: fp,
      alreadyFailed: failedSet.has(fp),
    });
  }

  const available = hypotheses
    .filter((h) => !h.alreadyFailed)
    .sort((a, b) => b.safetyScore - a.safetyScore);

  return {
    hypotheses,
    selected: available[0] ?? null,
    allExhausted: hypotheses.length > 0 && available.length === 0,
  };
}

export type PipelineStageName =
  | "researcher"
  | "architect"
  | "planner"
  | "developer"
  | "reviewer"
  | "tester"
  | "failure_investigator"
  | "repair_engineer"
  | "acceptance_verifier"
  | "learning_system";

export interface PipelineStageResult {
  stage: PipelineStageName;
  order: number;
  status: "passed" | "blocked" | "pending" | "skipped" | "warning";
  summary: string;
  findings: string[];
  evidence: Record<string, unknown>;
}

export interface TenStagePipelineReport {
  proposalId: string;
  proposalTitle: string;
  executionMode: "deterministic_static" | "single_routed_provider";
  providerUsed: string | null;
  modelUsed: string | null;
  overallStatus: "ready_for_approval" | "verified" | "blocked" | "needs_repair" | "in_progress";
  stages: PipelineStageResult[];
  impact: ChangeImpactReport;
  memorySummary: EpistemicMemorySummary;
  failureDiagnosis: FailureRootCauseReport | null;
  selectedRepairHypothesis: RepairHypothesis | null;
  generatedAt: number;
}

/**
 * Executes the coordinated 10-stage engineering pipeline audit for a proposal
 * over real D1 data and cached/supplied source files (zero mock data).
 */
export async function runTenStagePipelineReview(
  env: Env,
  ownerId: string,
  proposalId: string,
  options?: {
    sourceFiles?: SourceInputFile[];
  }
): Promise<TenStagePipelineReport> {
  const detail = await getProposalDetail(env.DB, ownerId, proposalId);
  if (!detail) throw new Error("Proposal not found.");

  const proposal = detail.proposal;
  const missions = await listMissions(env.DB, ownerId);
  const activeMissions = missions
    .filter((m) => m.status === "active")
    .map((m) => ({
      id: m.id,
      title: m.title,
      targetFiles: proposal.target_files.filter(() => m.objective.length > 0), // refined below from tasks
    }));

  // Refine active mission target files from real improvement_tasks rows
  const missionTaskRows = await env.DB
    .prepare(
      `SELECT mission_id, target_files_json FROM improvement_tasks
       WHERE owner_id = ? AND status IN ('queued', 'running', 'retry_scheduled', 'awaiting_approval')`
    )
    .bind(ownerId)
    .all<{ mission_id: string; target_files_json: string }>();
  const filesByMission = new Map<string, string[]>();
  for (const r of missionTaskRows.results) {
    try {
      const parsed = JSON.parse(r.target_files_json) as string[];
      if (Array.isArray(parsed)) {
        const list = filesByMission.get(r.mission_id) ?? [];
        list.push(...parsed);
        filesByMission.set(r.mission_id, list);
      }
    } catch {
      // ignore malformed task JSON
    }
  }
  const activeMissionTargets = activeMissions.map((m) => ({
    id: m.id,
    title: m.title,
    targetFiles: Array.from(new Set(filesByMission.get(m.id) ?? [])),
  }));

  // Load cached source files if caller didn't pass explicit sourceFiles
  let sourceFiles: SourceInputFile[] = options?.sourceFiles ?? [];
  if (sourceFiles.length === 0) {
    try {
      const cacheRows = await env.DB
        .prepare(
          `SELECT file_path, cached_content, size_bytes FROM improvement_file_cache
           WHERE owner_id = ? ORDER BY analyzed_at DESC LIMIT 80`
        )
        .bind(ownerId)
        .all<{ file_path: string; cached_content: string | null; size_bytes: number }>();
      sourceFiles = cacheRows.results.map((r) => ({
        path: r.file_path,
        content: r.cached_content ?? undefined,
        sizeBytes: r.size_bytes,
      }));
    } catch {
      sourceFiles = [];
    }
  }

  // Stage 1 — Researcher
  const graph = buildRepositoryDependencyGraph(sourceFiles);
  const injectionReport = scanUntrustedRepoContentForInjections(sourceFiles);
  const relevantMemories = await searchLearningRecords(env.DB, ownerId, proposal.category, 10, {
    excludeStale: true,
  });
  const memorySummary = await summarizeEpistemicMemory(env.DB, ownerId);

  const stage1: PipelineStageResult = {
    stage: "researcher",
    order: 1,
    status: injectionReport.findings.length > 0 ? "warning" : "passed",
    summary: `Indexed ${graph.totalFiles} file(s) (${graph.edgeCount} dependency edges, ${graph.crossLayerLinks.length} API↔Android links), ${relevantMemories.length} active memory record(s).`,
    findings: injectionReport.findings.map((f) => `${f.path ?? "unknown"}: ${f.message}`),
    evidence: {
      total_files: graph.totalFiles,
      edge_count: graph.edgeCount,
      cross_layer_links: graph.crossLayerLinks.length,
      flagged_injection_files: injectionReport.flaggedFiles,
      active_memories: relevantMemories.length,
    },
  };

  // Stage 2 — Architect
  const impact = analyzeChangeImpact(graph, proposal.target_files, activeMissionTargets);
  const stage2: PipelineStageResult = {
    stage: "architect",
    order: 2,
    status: impact.overlappingMissions.length > 0 ? "warning" : "passed",
    summary: impact.summary,
    findings: [
      ...impact.databaseCompatibilityRisks,
      ...impact.securityImplications,
      ...impact.overlappingMissions.map((m) => `Overlaps active mission "${m.title}" on ${m.files.join(", ")}.`),
    ],
    evidence: {
      blast_radius_score: impact.blastRadiusScore,
      risk_tier: impact.riskTier,
      dependent_modules: impact.dependentModules,
      cross_layer_api_impacts: impact.crossLayerApiImpacts.length,
      uncovered_files: impact.uncoveredFiles,
    },
  };

  // Stage 3 — Planner
  const planObj = (proposal.plan ?? null) as {
    approach?: unknown;
    recommended_approach?: unknown;
    steps?: unknown;
  } | null;
  const planSteps = Array.isArray(planObj?.steps) ? planObj.steps : [];
  const hasApproach =
    (typeof planObj?.recommended_approach === "string" && planObj.recommended_approach.trim().length > 0) ||
    (typeof planObj?.approach === "string" && planObj.approach.trim().length > 0);
  const hasPlan = Boolean(planObj && (hasApproach || planSteps.length > 0));
  const stage3: PipelineStageResult = {
    stage: "planner",
    order: 3,
    status: hasPlan ? "passed" : "pending",
    summary: hasPlan
      ? `Plan defined with ${planSteps.length} step(s) and ${proposal.dependencies.length} dependency link(s).`
      : "No structured implementation plan generated yet.",
    findings: hasPlan ? [] : ["Run proposal planning before generating code changes."],
    evidence: {
      has_plan: hasPlan,
      steps_count: planSteps.length,
      dependencies: proposal.dependencies,
      acceptance_criteria: proposal.acceptance_criteria,
    },
  };

  // Stage 4 — Developer
  const latestChange = detail.code_changes[0] as Record<string, unknown> | undefined;
  const latestPatches: FileChangeCandidate[] = detail.code_patches
    .filter((p) => !latestChange?.id || String(p.code_change_id) === String(latestChange.id))
    .map((p) => ({
      path: String(p.file_path),
      fromPath: p.from_path ? String(p.from_path) : undefined,
      action: String(p.action) as FileChangeCandidate["action"],
      content: typeof p.content === "string" ? p.content : undefined,
    }));

  const stage4: PipelineStageResult = {
    stage: "developer",
    order: 4,
    status: latestChange ? "passed" : "pending",
    summary: latestChange
      ? `Code change recorded on branch ${String(latestChange.branch_name ?? "unknown")} (${latestPatches.length} patch file(s)).`
      : "No isolated code change generated yet.",
    findings: [],
    evidence: {
      has_code_change: Boolean(latestChange),
      branch_name: latestChange?.branch_name ?? null,
      pr_number: latestChange?.pr_number ?? null,
      patch_file_count: latestPatches.length,
    },
  };

  // Stage 5 — Independent Reviewer (safety + test-guard + dependency/script audit)
  let reviewerStatus: PipelineStageResult["status"] = "pending";
  const reviewerFindings: string[] = [];
  if (latestPatches.length > 0) {
    const safety = evaluateCodeChangesSafety(latestPatches, { allowTestFileUpdate: true });
    const guard = evaluatePatchForTestWeakening(latestPatches, new Map());
    const depFindings = reviewDependencyAndScriptChanges(latestPatches);
    for (const f of [...safety.findings, ...guard.findings, ...depFindings]) {
      reviewerFindings.push(`[${f.severity}] ${f.rule}: ${f.message}`);
    }
    const blocked =
      safety.status === "blocked" ||
      guard.status === "blocked" ||
      depFindings.some((f) => f.severity === "critical" || f.severity === "error");
    reviewerStatus = blocked ? "blocked" : reviewerFindings.length > 0 ? "warning" : "passed";
  }
  const stage5: PipelineStageResult = {
    stage: "reviewer",
    order: 5,
    status: reviewerStatus,
    summary:
      reviewerStatus === "pending"
        ? "Waiting for generated patch set before running independent review."
        : reviewerStatus === "blocked"
        ? `Blocked by ${reviewerFindings.length} safety/policy/dependency finding(s).`
        : reviewerStatus === "warning"
        ? `Passed with ${reviewerFindings.length} warning(s).`
        : "Independent safety, test-guard, dependency, and prompt-injection review passed.",
    findings: reviewerFindings,
    evidence: { findings_count: reviewerFindings.length },
  };

  // Stage 6 — Tester
  const verificationPlan = selectVerificationPlan(impact.affectedFiles);
  const testRuns = detail.test_runs as Array<Record<string, unknown>>;
  const latestRun = testRuns[0];
  const latestRunStatus = latestRun ? String(latestRun.status) : null;
  const stage6: PipelineStageResult = {
    stage: "tester",
    order: 6,
    status:
      latestRunStatus === "passed"
        ? "passed"
        : latestRunStatus === "failed" || latestRunStatus === "blocked" || latestRunStatus === "error"
        ? "blocked"
        : "pending",
    summary: latestRun
      ? `Latest test run "${String(latestRun.suite_name ?? "suite")}" status: ${latestRunStatus} (${verificationPlan.checks.length} planned check(s)).`
      : `Planned ${verificationPlan.checks.length} targeted check(s); no recorded execution yet.`,
    findings:
      impact.uncoveredFiles.length > 0
        ? [`Source file(s) lack linked tests: ${impact.uncoveredFiles.join(", ")}`]
        : [],
    evidence: {
      planned_checks: verificationPlan.checks.length,
      recorded_runs: testRuns.length,
      latest_status: latestRunStatus,
      affected_layers: verificationPlan.affectedLayers,
    },
  };

  // Stage 7 — Failure Investigator
  let failureDiagnosis: FailureRootCauseReport | null = null;
  let stage7: PipelineStageResult;
  if (latestRun && latestRunStatus !== "passed") {
    failureDiagnosis = classifyFailureRootCause({
      suiteName: String(latestRun.suite_name ?? "ci"),
      failureLogText: `${String(latestRun.root_cause_summary ?? "")}\n${String(latestRun.failure_output_excerpt ?? "")}`,
      targetFiles: proposal.target_files,
    });
    stage7 = {
      stage: "failure_investigator",
      order: 7,
      status: failureDiagnosis.codeFixable ? "warning" : "blocked",
      summary: failureDiagnosis.summary,
      findings: [failureDiagnosis.recommendedAction],
      evidence: {
        category: failureDiagnosis.category,
        code_fixable: failureDiagnosis.codeFixable,
        confidence: failureDiagnosis.confidence,
        matched_signals: failureDiagnosis.matchedSignals,
      },
    };
  } else {
    stage7 = {
      stage: "failure_investigator",
      order: 7,
      status: latestRunStatus === "passed" ? "skipped" : "pending",
      summary: latestRunStatus === "passed" ? "No failure to investigate (latest test run passed)." : "No test failure recorded.",
      findings: [],
      evidence: {},
    };
  }

  // Stage 8 — Repair Engineer
  let selectedRepairHypothesis: RepairHypothesis | null = null;
  let stage8: PipelineStageResult;
  if (failureDiagnosis) {
    const failedFps = await listFailedRepairStrategyFingerprints(env.DB, ownerId, proposalId);
    const hyp = await generateRepairHypotheses({
      proposalId,
      targetFiles: proposal.target_files,
      rootCause: failureDiagnosis,
      errorSignature: String(latestRun?.root_cause_summary ?? failureDiagnosis.category),
      failedStrategyFingerprints: failedFps,
    });
    selectedRepairHypothesis = hyp.selected;
    stage8 = {
      stage: "repair_engineer",
      order: 8,
      status: !failureDiagnosis.codeFixable
        ? "blocked"
        : hyp.allExhausted
        ? "blocked"
        : "warning",
      summary: !failureDiagnosis.codeFixable
        ? `Repair skipped: "${failureDiagnosis.category}" is not fixable by application code changes.`
        : hyp.allExhausted
        ? "All distinct repair strategies already failed; halting to prevent wasted retries."
        : `Selected strategy "${hyp.selected?.strategyKey ?? "none"}" (${hyp.hypotheses.length} hypotheses, ${failedFps.length} failed fingerprint(s) suppressed).`,
      findings: hyp.hypotheses.map(
        (h) => `${h.alreadyFailed ? "[SUPPRESSED] " : ""}${h.strategyKey} (safety=${h.safetyScore}): ${h.description}`
      ),
      evidence: {
        prior_attempts: detail.repair_attempts.length,
        suppressed_fingerprints: failedFps.length,
        selected_strategy: hyp.selected?.strategyKey ?? null,
      },
    };
  } else {
    stage8 = {
      stage: "repair_engineer",
      order: 8,
      status: latestRunStatus === "passed" ? "skipped" : "pending",
      summary:
        detail.repair_attempts.length > 0
          ? `${detail.repair_attempts.length} historical repair attempt(s) recorded.`
          : "No repair required at this stage.",
      findings: [],
      evidence: { prior_attempts: detail.repair_attempts.length },
    };
  }

  // Stage 9 — Acceptance Verifier (fail-closed)
  const safetyBlocked = reviewerStatus === "blocked";
  const isVerified = proposal.status === "verified" && latestRunStatus === "passed" && !safetyBlocked;
  const stage9: PipelineStageResult = {
    stage: "acceptance_verifier",
    order: 9,
    status: safetyBlocked
      ? "blocked"
      : isVerified
      ? "passed"
      : latestRunStatus === "failed"
      ? "blocked"
      : "pending",
    summary: safetyBlocked
      ? "Acceptance blocked by safety/policy review findings."
      : isVerified
      ? "All recorded safety checks passed and proposal status is verified."
      : "Awaiting explicit owner approval and/or passing CI verification before acceptance.",
    findings: [],
    evidence: {
      proposal_status: proposal.status,
      requires_owner_approval: proposal.requires_owner_approval,
      safety_blocked: safetyBlocked,
      verified_ci_pass: latestRunStatus === "passed",
    },
  };

  // Stage 10 — Learning System
  const stage10: PipelineStageResult = {
    stage: "learning_system",
    order: 10,
    status: "passed",
    summary: `Memory holds ${memorySummary.verified_facts} verified fact(s), ${memorySummary.hypotheses} hypothesis(es), ${memorySummary.failed_assumptions} failed assumption(s), ${memorySummary.owner_decisions} owner decision(s), ${memorySummary.stale_count} stale.`,
    findings: [],
    evidence: { ...memorySummary },
  };

  const freeConfigured = listProviderDescriptors(env).filter((p) => p.configured && p.zero_cost_compatible);
  const overallStatus: TenStagePipelineReport["overallStatus"] = safetyBlocked
    ? "blocked"
    : isVerified
    ? "verified"
    : failureDiagnosis && !failureDiagnosis.codeFixable
    ? "blocked"
    : latestRunStatus === "failed"
    ? "needs_repair"
    : proposal.status === "awaiting_approval" || (hasPlan && latestChange && !safetyBlocked)
    ? "ready_for_approval"
    : "in_progress";

  return {
    proposalId: proposal.id,
    proposalTitle: proposal.title,
    executionMode: "deterministic_static",
    providerUsed: freeConfigured[0]?.id ?? null,
    modelUsed: freeConfigured[0]?.default_model ?? null,
    overallStatus,
    stages: [stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8, stage9, stage10],
    impact,
    memorySummary,
    failureDiagnosis,
    selectedRepairHypothesis,
    generatedAt: Date.now(),
  };
}
