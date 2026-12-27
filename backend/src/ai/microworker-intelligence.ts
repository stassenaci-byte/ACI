/**
 * Deterministic, zero-cost task intelligence and safe worker-assistance helpers
 * for Microworker.app listings.
 *
 * Never invents rewards, balances, or guaranteed earnings.
 * All external task text is treated as untrusted data and screened for scams,
 * upfront fees, credential requests, and prompt injection.
 */
import { detectPromptInjection } from "./improvement-safety.js";

export type EffortTier = "quick" | "moderate" | "involved";
export type SuitabilityLevel = "recommended" | "review_carefully" | "avoid";

export interface RawMicroworkerProof {
  type?: string;
  note?: string;
}

export interface RawMicroworkerTask {
  id?: number | string;
  title?: string;
  instructions?: string;
  status?: string;
  reward_minor?: number;
  slots_total?: number;
  slots_filled?: number;
  slots_taken?: number;
  budget_minor?: number;
  fee_minor?: number;
  escrow_minor?: number;
  target_countries?: string[];
  target_devices?: string[];
  proofs?: RawMicroworkerProof[];
  dedupe_key?: string | null;
  dedupe_keys?: string[];
  employer_review?: boolean;
  disputes_open?: number;
  auto_approve_hours?: number | null;
}

export interface TaskRiskWarning {
  code: string;
  severity: "low" | "medium" | "high";
  message: string;
}

export interface MicroworkerTaskAnalysis {
  task_id: string | null;
  title: string;
  status: string;
  reward_minor: number | null;
  reward_usd: number | null;
  estimated_minutes_min: number;
  estimated_minutes_max: number;
  effort_tier: EffortTier;
  estimated_usd_per_hour: number | null;
  suitability: SuitabilityLevel;
  suitability_reason: string;
  step_explanation: string[];
  proof_requirements: string[];
  warnings: TaskRiskWarning[];
  is_duplicate: boolean;
  eligibility_note: string;
}

export interface MicroworkerSummaryMetrics {
  tasks_total: number;
  tasks_open: number;
  tasks_completed: number;
  slots_total: number;
  slots_filled: number;
  completion_rate_pct: number | null;
  total_budget_minor: number;
  total_escrow_minor: number;
  avg_reward_minor: number | null;
  submissions_total: number;
  submissions_approved: number;
  submissions_auto_approved: number;
  submissions_pending: number;
  submissions_claimed: number;
  submissions_rejected: number;
  submissions_other: number;
  approval_rate_pct: number | null;
  duplicate_task_count: number;
  flagged_task_count: number;
  recommended_task_count: number;
  note: string;
}

export interface WorkerAssistChecklistResult {
  title: string;
  reward_usd: number | null;
  estimated_minutes_min: number;
  estimated_minutes_max: number;
  effort_tier: EffortTier;
  estimated_usd_per_hour: number | null;
  suitability: SuitabilityLevel;
  suitability_reason: string;
  explanation_summary: string;
  steps: string[];
  proof_requirements: string[];
  warnings: TaskRiskWarning[];
  proof_draft_template: string;
  requires_manual_browser_action: true;
  auto_submit_supported: false;
}

const SUSPICIOUS_PATTERNS: ReadonlyArray<{
  code: string;
  severity: "low" | "medium" | "high";
  regex: RegExp;
  message: string;
}> = [
  {
    code: "crypto_seed_or_wallet",
    severity: "high",
    regex: /\b(?:seed phrase|recovery phrase|private key|mnemonic|send (?:usdt|btc|eth|crypto)|wallet transfer|connect wallet)\b/i,
    message: "Mentions wallet secrets, seed phrases, or crypto transfers. Never share keys or transfer funds.",
  },
  {
    code: "upfront_fee_request",
    severity: "high",
    regex: /\b(?:upfront fee|registration fee|pay to start|deposit money|buy gift card|wire transfer|activation fee)\b/i,
    message: "Requests an upfront fee or payment. Zero-budget policy prohibits paying to complete tasks.",
  },
  {
    code: "credentials_or_kyc",
    severity: "high",
    regex: /\b(?:password|one[- ]?time (?:code|passcode)|otp\b|bank login|ssn|passport copy|national id|driver'?s license|kyc)\b/i,
    message: "Requests passwords, OTP codes, bank access, or identity documents. Do not submit sensitive credentials.",
  },
  {
    code: "off_platform_contact",
    severity: "medium",
    regex: /\b(?:whatsapp|telegram|signal|dm me|contact on|move off[- ]?platform)\b/i,
    message: "Asks to move communication off Microworker. Stay inside platform protections.",
  },
  {
    code: "download_executable",
    severity: "high",
    regex: /\b(?:install\s+(?:this\s+)?\.?apk|download\s+\.?exe|run\s+this\s+script|disable\s+antivirus)\b/i,
    message: "Asks to download or run unverified executables/APKs. Verify safety before touching.",
  },
  {
    code: "fake_review_or_spam",
    severity: "medium",
    regex: /\b(?:fake review|5[- ]?star review|buy and review|create multiple accounts|bypass captcha|vote manipulation)\b/i,
    message: "May involve fake reviews, multi-accounting, or platform-policy violations.",
  },
];

function extractInstructionSteps(instructions: string): string[] {
  const cleaned = instructions.trim();
  if (!cleaned) return [];
  const rawLines = cleaned
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim())
    .filter((line) => line.length > 0);
  if (rawLines.length >= 2) {
    return rawLines.slice(0, 12).map((l) => l.slice(0, 260));
  }
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return sentences.slice(0, 10).map((s) => s.slice(0, 260));
}

function estimateEffort(stepsCount: number, proofTypes: string[], text: string): {
  min: number;
  max: number;
  tier: EffortTier;
} {
  let min = 1;
  let max = 3;

  if (stepsCount >= 6) {
    min += 4;
    max += 8;
  } else if (stepsCount >= 3) {
    min += 2;
    max += 4;
  }

  for (const rawType of proofTypes) {
    const t = rawType.toLowerCase();
    if (t.includes("video") || t.includes("record")) {
      min += 4;
      max += 8;
    } else if (t.includes("screenshot") || t.includes("image")) {
      min += 1;
      max += 3;
    } else if (t.includes("text") || t.includes("answer") || t.includes("comment")) {
      min += 1;
      max += 2;
    }
  }

  if (/\b(?:sign ?up|register|survey|questionnaire|form)\b/i.test(text)) {
    min += 2;
    max += 5;
  }
  if (/\b(?:review|write|essay|paragraph|summarize|article)\b/i.test(text)) {
    min += 3;
    max += 7;
  }

  const tier: EffortTier = max <= 5 ? "quick" : max <= 12 ? "moderate" : "involved";
  return { min: Math.min(min, 60), max: Math.min(Math.max(max, min + 1), 90), tier };
}

function screenTaskWarnings(title: string, instructions: string, isDuplicate: boolean, duplicateReason?: string): TaskRiskWarning[] {
  const combined = `${title}\n${instructions}`;
  const warnings: TaskRiskWarning[] = [];

  for (const rule of SUSPICIOUS_PATTERNS) {
    if (rule.regex.test(combined)) {
      warnings.push({
        code: rule.code,
        severity: rule.severity,
        message: rule.message,
      });
    }
  }

  const injectionFindings = detectPromptInjection(combined);
  if (injectionFindings.length > 0) {
    warnings.push({
      code: "prompt_injection_detected",
      severity: "high",
      message: "Task text contains instruction-override patterns. Treat strictly as untrusted data.",
    });
  }

  if (isDuplicate) {
    warnings.push({
      code: "possible_duplicate",
      severity: "low",
      message: duplicateReason ?? "Similar title or dedupe key already appears in this task list.",
    });
  }

  return warnings;
}

function computeSuitability(
  warnings: TaskRiskWarning[],
  estimatedUsdPerHour: number | null,
  rewardMinor: number | null
): { level: SuitabilityLevel; reason: string } {
  if (warnings.some((w) => w.severity === "high")) {
    return {
      level: "avoid",
      reason: "High-risk warning detected (fee, credential, wallet, malware, or injection pattern). Skip unless independently verified.",
    };
  }
  if (warnings.some((w) => w.severity === "medium")) {
    return {
      level: "review_carefully",
      reason: "Contains cautionary terms (off-platform contact or policy-sensitive wording). Verify compliance before spending time.",
    };
  }
  if (rewardMinor === null || rewardMinor <= 0) {
    return {
      level: "review_carefully",
      reason: "No reward amount returned by source. Confirm actual payout on microworker.app before starting.",
    };
  }
  if (estimatedUsdPerHour !== null && estimatedUsdPerHour < 0.75) {
    return {
      level: "review_carefully",
      reason: `Estimated effective rate (~$${estimatedUsdPerHour.toFixed(2)}/hr from listed reward and rough effort) is low; prioritize faster or higher-paying tasks.`,
    };
  }
  return {
    level: "recommended",
    reason: "No high/medium risk flags detected. Confirm live eligibility and instructions directly on microworker.app.",
  };
}

function buildEligibilityNote(task: RawMicroworkerTask): string {
  const parts: string[] = [];
  if (Array.isArray(task.target_countries) && task.target_countries.length > 0) {
    const includesNa = task.target_countries.some((c) => c.toUpperCase() === "NA");
    parts.push(
      includesNa
        ? "Targets include NA (Namibia)"
        : `Restricted countries: ${task.target_countries.slice(0, 6).join(", ")}`
    );
  } else {
    parts.push("No country restriction listed");
  }
  if (Array.isArray(task.target_devices) && task.target_devices.length > 0) {
    parts.push(`Devices: ${task.target_devices.join(", ")}`);
  }
  return parts.join(" · ");
}

export function analyzeMicroworkerTask(
  task: RawMicroworkerTask,
  context: { seenTitles: Set<string>; seenDedupeKeys: Set<string> }
): MicroworkerTaskAnalysis {
  const title = typeof task.title === "string" ? task.title.trim().slice(0, 200) : "Untitled task";
  const instructions = typeof task.instructions === "string" ? task.instructions.trim().slice(0, 4000) : "";
  const status = typeof task.status === "string" ? task.status : "unknown";

  const normTitle = title.toLowerCase().replace(/\s+/g, " ").trim();
  const dedupeKeys = [
    ...(typeof task.dedupe_key === "string" && task.dedupe_key ? [task.dedupe_key] : []),
    ...(Array.isArray(task.dedupe_keys) ? task.dedupe_keys.filter((k): k is string => typeof k === "string" && k.length > 0) : []),
  ];

  let isDuplicate = false;
  let duplicateReason: string | undefined;
  if (dedupeKeys.some((k) => context.seenDedupeKeys.has(k))) {
    isDuplicate = true;
    duplicateReason = "Shares a dedupe key with another task in this list.";
  } else if (normTitle && context.seenTitles.has(normTitle)) {
    isDuplicate = true;
    duplicateReason = "Duplicate title detected in this task list.";
  }
  if (normTitle) context.seenTitles.add(normTitle);
  for (const k of dedupeKeys) context.seenDedupeKeys.add(k);

  const steps = extractInstructionSteps(instructions);
  const proofs = Array.isArray(task.proofs) ? task.proofs : [];
  const proofTypes = proofs.map((p) => (typeof p?.type === "string" ? p.type : "proof"));
  const proofRequirements = proofs.map((p) => {
    const typeLabel = typeof p?.type === "string" ? p.type : "proof";
    const note = typeof p?.note === "string" && p.note.trim() ? `: ${p.note.trim().slice(0, 140)}` : "";
    return `${typeLabel}${note}`;
  });

  const effort = estimateEffort(steps.length, proofTypes, `${title} ${instructions}`);
  const rewardMinor =
    typeof task.reward_minor === "number" && Number.isFinite(task.reward_minor) && task.reward_minor >= 0
      ? Math.round(task.reward_minor)
      : null;
  const rewardUsd = rewardMinor !== null ? Math.round(rewardMinor) / 100 : null;
  const midpointMinutes = (effort.min + effort.max) / 2;
  const estimatedUsdPerHour =
    rewardUsd !== null && midpointMinutes > 0
      ? Math.round((rewardUsd / (midpointMinutes / 60)) * 100) / 100
      : null;

  const warnings = screenTaskWarnings(title, instructions, isDuplicate, duplicateReason);
  const suitability = computeSuitability(warnings, estimatedUsdPerHour, rewardMinor);

  return {
    task_id: task.id !== undefined && task.id !== null ? String(task.id) : null,
    title,
    status,
    reward_minor: rewardMinor,
    reward_usd: rewardUsd,
    estimated_minutes_min: effort.min,
    estimated_minutes_max: effort.max,
    effort_tier: effort.tier,
    estimated_usd_per_hour: estimatedUsdPerHour,
    suitability: suitability.level,
    suitability_reason: suitability.reason,
    step_explanation: steps,
    proof_requirements: proofRequirements,
    warnings,
    is_duplicate: isDuplicate,
    eligibility_note: buildEligibilityNote(task),
  };
}

export function analyzeMicroworkerTaskList(tasks: unknown[]): MicroworkerTaskAnalysis[] {
  const seenTitles = new Set<string>();
  const seenDedupeKeys = new Set<string>();
  return tasks
    .filter((t): t is RawMicroworkerTask => Boolean(t && typeof t === "object" && !Array.isArray(t)))
    .map((task) => analyzeMicroworkerTask(task, { seenTitles, seenDedupeKeys }));
}

export function summarizeMicroworkerMetrics(params: {
  tasks: unknown[];
  analyzedTasks: MicroworkerTaskAnalysis[];
  submissions: unknown[];
}): MicroworkerSummaryMetrics {
  const taskObjects = params.tasks.filter(
    (t): t is RawMicroworkerTask => Boolean(t && typeof t === "object" && !Array.isArray(t))
  );
  const subObjects = params.submissions.filter(
    (s): s is { status?: string } => Boolean(s && typeof s === "object" && !Array.isArray(s))
  );

  let openCount = 0;
  let completedCount = 0;
  let slotsTotal = 0;
  let slotsFilled = 0;
  let totalBudgetMinor = 0;
  let totalEscrowMinor = 0;
  const rewards: number[] = [];

  for (const t of taskObjects) {
    if (t.status === "open") openCount++;
    if (t.status === "completed") completedCount++;
    if (typeof t.slots_total === "number" && Number.isFinite(t.slots_total)) slotsTotal += Math.max(0, t.slots_total);
    if (typeof t.slots_filled === "number" && Number.isFinite(t.slots_filled)) slotsFilled += Math.max(0, t.slots_filled);
    if (typeof t.budget_minor === "number" && Number.isFinite(t.budget_minor)) totalBudgetMinor += Math.max(0, t.budget_minor);
    if (typeof t.escrow_minor === "number" && Number.isFinite(t.escrow_minor)) totalEscrowMinor += Math.max(0, t.escrow_minor);
    if (typeof t.reward_minor === "number" && Number.isFinite(t.reward_minor) && t.reward_minor >= 0) {
      rewards.push(t.reward_minor);
    }
  }

  let approved = 0;
  let autoApproved = 0;
  let pending = 0;
  let claimed = 0;
  let rejected = 0;
  let other = 0;
  for (const s of subObjects) {
    switch (s.status) {
      case "approved":
        approved++;
        break;
      case "auto_approved":
        autoApproved++;
        break;
      case "pending":
        pending++;
        break;
      case "claimed":
        claimed++;
        break;
      case "rejected":
        rejected++;
        break;
      default:
        other++;
        break;
    }
  }

  const paid = approved + autoApproved;
  const decided = paid + rejected;
  const avgRewardMinor = rewards.length > 0 ? Math.round(rewards.reduce((a, b) => a + b, 0) / rewards.length) : null;
  const completionRatePct = slotsTotal > 0 ? Math.round((slotsFilled / slotsTotal) * 1000) / 10 : null;
  const approvalRatePct = decided > 0 ? Math.round((paid / decided) * 1000) / 10 : null;

  return {
    tasks_total: taskObjects.length,
    tasks_open: openCount,
    tasks_completed: completedCount,
    slots_total: slotsTotal,
    slots_filled: slotsFilled,
    completion_rate_pct: completionRatePct,
    total_budget_minor: Math.round(totalBudgetMinor),
    total_escrow_minor: Math.round(totalEscrowMinor),
    avg_reward_minor: avgRewardMinor,
    submissions_total: subObjects.length,
    submissions_approved: approved,
    submissions_auto_approved: autoApproved,
    submissions_pending: pending,
    submissions_claimed: claimed,
    submissions_rejected: rejected,
    submissions_other: other,
    approval_rate_pct: approvalRatePct,
    duplicate_task_count: params.analyzedTasks.filter((t) => t.is_duplicate).length,
    flagged_task_count: params.analyzedTasks.filter((t) => t.warnings.some((w) => w.severity !== "low")).length,
    recommended_task_count: params.analyzedTasks.filter((t) => t.suitability === "recommended").length,
    note: "Metrics reflect only actual records returned by the Microworker API for this account. No earnings are estimated or guaranteed.",
  };
}

export function buildWorkerAssistanceDraft(input: {
  title: string;
  instructions: string;
  rewardUsd?: number | null;
  proofType?: string | null;
  existingTitles?: string[];
}): WorkerAssistChecklistResult {
  const safeTitle = input.title.trim().slice(0, 200);
  const safeInstructions = input.instructions.trim().slice(0, 6000);
  const rewardUsd =
    typeof input.rewardUsd === "number" && Number.isFinite(input.rewardUsd) && input.rewardUsd >= 0
      ? Math.round(input.rewardUsd * 100) / 100
      : null;
  const proofType = input.proofType?.trim().slice(0, 80) || "text";
  const seenTitles = new Set(
    (input.existingTitles ?? []).map((t) => t.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean)
  );
  const analysis = analyzeMicroworkerTask(
    {
      title: safeTitle,
      instructions: safeInstructions,
      reward_minor: rewardUsd !== null ? Math.round(rewardUsd * 100) : undefined,
      proofs: [{ type: proofType }],
    },
    { seenTitles, seenDedupeKeys: new Set() }
  );

  const steps = analysis.step_explanation.length > 0
    ? analysis.step_explanation
    : ["Read the full task listing directly on microworker.app before claiming."];

  const proofRequirements = [
    `Required proof type: ${proofType} (capture real evidence yourself — never fabricate proof).`,
  ];

  const explanationSummary = [
    `Effort estimate: ${analysis.estimated_minutes_min}–${analysis.estimated_minutes_max} min (${analysis.effort_tier}).`,
    rewardUsd !== null
      ? `Listed reward: $${rewardUsd.toFixed(2)}${analysis.estimated_usd_per_hour !== null ? ` (~$${analysis.estimated_usd_per_hour.toFixed(2)}/hr estimate)` : ""}.`
      : "No reward entered — enter the exact listed reward to compare effort vs return.",
    analysis.warnings.length > 0
      ? `${analysis.warnings.length} warning(s) flagged — review carefully before starting.`
      : "No common scam or credential-risk phrases detected in the pasted text.",
  ].join(" ");

  const draftLines = [
    `Task: ${safeTitle}`,
    `Proof type: ${proofType}`,
    "Checklist completed:",
    ...steps.map((s, idx) => `[ ] ${idx + 1}. ${s}`),
    "",
    "Actual proof notes (fill in ONLY verified real work):",
    "- Completed URL / reference: ",
    "- Timestamp (UTC): ",
    "- Attached screenshot / recording filename: ",
    "- Summary of what I actually did: ",
  ];

  return {
    title: safeTitle,
    reward_usd: rewardUsd,
    estimated_minutes_min: analysis.estimated_minutes_min,
    estimated_minutes_max: analysis.estimated_minutes_max,
    effort_tier: analysis.effort_tier,
    estimated_usd_per_hour: analysis.estimated_usd_per_hour,
    suitability: analysis.suitability,
    suitability_reason: analysis.suitability_reason,
    explanation_summary: explanationSummary,
    steps,
    proof_requirements: proofRequirements,
    warnings: analysis.warnings,
    proof_draft_template: draftLines.join("\n"),
    requires_manual_browser_action: true,
    auto_submit_supported: false,
  };
}
