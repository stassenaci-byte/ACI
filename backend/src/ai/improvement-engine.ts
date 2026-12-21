import type { CapabilityDescriptor } from "./capabilities.js";

export type ImprovementPriority = "critical" | "high" | "medium" | "low";

export interface ImprovementTask {
  id: string;
  capabilityId: string;
  capabilityName: string;
  priority: ImprovementPriority;
  score: number;
  currentStatus: CapabilityDescriptor["status"];
  nextStep: string;
  acceptanceEvidence: string[];
  blockedByExternalCompute: boolean;
  ownerApprovalRequired: true;
  executionAllowed: false;
}

const IMPACT: Record<string, number> = {
  knowledge_memory: 100,
  autonomous_missions: 98,
  web_research: 94,
  software_factory: 92,
  android_agent: 88,
  provider_routing: 86,
  income_partner: 84,
  publishing: 80,
  chat_history: 78,
  video_generation: 74,
  image_generation: 72,
  audio_music: 68,
  procedural_video: 66,
  three_d: 60,
  digital_identity: 58,
  procedural_graphics: 56,
  signal_analysis: 45,
  chat_reasoning: 90,
};

function nextStepFor(item: CapabilityDescriptor): string {
  if (item.status === "blocked") return "Resolve the documented blocker and add a regression test before enabling this capability.";
  if (item.status === "degraded") return "Identify the failing dependency, add bounded fallback and recovery tests, then re-evaluate.";
  if (item.status === "implemented") return "Add end-to-end operational evidence, failure-path tests and measurable quality/latency benchmarks.";
  return item.requiresExternalCompute
    ? "Build a zero-cost/local procedural baseline first; keep external compute optional and verify provider terms before use."
    : "Implement the smallest end-to-end vertical slice, persist its state, and add owner-scoped tests.";
}

/**
 * Produces a deterministic, evidence-oriented improvement backlog.
 * It does not edit source code, call providers, spend money, or deploy.
 */
export function buildImprovementPlan(capabilities: readonly CapabilityDescriptor[]) {
  const total = capabilities.length;
  const implemented = capabilities.filter((item) => item.status === "implemented").length;
  const degraded = capabilities.filter((item) => item.status === "degraded").length;
  const blocked = capabilities.filter((item) => item.status === "blocked").length;
  const planned = capabilities.filter((item) => item.status === "planned").length;
  const maturityPoints = capabilities.reduce((sum, item) => {
    return sum + (item.status === "implemented" ? 75 : item.status === "degraded" ? 35 : 0);
  }, 0);
  const tasks: ImprovementTask[] = capabilities
    .filter((item) => item.status !== "implemented")
    .map((item) => {
      const impact = IMPACT[item.id] ?? 50;
      const gap = item.status === "blocked" ? 1 : item.status === "degraded" ? 0.8 : 0.65;
      const score = Math.round(impact * gap);
      const priority: ImprovementPriority = score >= 85 ? "critical" : score >= 70 ? "high" : score >= 50 ? "medium" : "low";
      return {
        id: `improve_${item.id}`,
        capabilityId: item.id,
        capabilityName: item.name,
        priority,
        score,
        currentStatus: item.status,
        nextStep: nextStepFor(item),
        acceptanceEvidence: [
          "Automated unit and regression tests pass.",
          "Owner authorization and data isolation are verified.",
          "Failure, retry and cancellation behavior is tested.",
          "Operational benchmark and limitations are recorded.",
        ],
        blockedByExternalCompute: item.requiresExternalCompute,
        ownerApprovalRequired: true as const,
        executionAllowed: false as const,
      };
    })
    .sort((a, b) => b.score - a.score || a.capabilityId.localeCompare(b.capabilityId));

  return {
    generatedAt: new Date().toISOString(),
    mode: "assessment_only",
    summary: {
      total,
      implemented,
      planned,
      degraded,
      blocked,
      provisionalCoveragePercent: total === 0 ? 0 : Math.round(maturityPoints / total),
      coverageMethod: "implemented=75 points, degraded=35, planned/blocked=0; this is a repository maturity estimate, not proof of operational readiness.",
    },
    tasks,
    safeguards: {
      sourceModificationEnabled: false,
      automaticMergeEnabled: false,
      productionDeploymentEnabled: false,
      paidUsageEnabled: false,
      externalAccountCreationEnabled: false,
      ownerApprovalRequiredForExecution: true,
    },
    limitations: [
      "This endpoint creates a prioritized plan only; it does not modify repository files or run background agents.",
      "Capability statuses are repository declarations and must be backed by CI and live operational evidence.",
      "The estimate is intentionally conservative and must not be presented as a verified completion percentage.",
    ],
  };
}
