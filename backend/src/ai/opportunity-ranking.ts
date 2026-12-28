/**
 * Transparent, deterministic opportunity ranking & task completion guide engine.
 *
 * Strictly zero-cost:
 * - Never invents missing rewards (keeps reward_usd / est_hourly_usd null when absent).
 * - Explicitly labels estimated completion times and estimated USD/hr.
 * - Flags suspicious requirements, upfront fees, credential requests, and prompt injection.
 * - Never fabricates proof, answers, screenshots, or auto-submits tasks.
 */
import { assessMicroworkerImageRequirement, type ImageRequirementAssessment } from "./image-intelligence.js";
import { detectPromptInjection } from "./improvement-safety.js";
import type {
  NamibiaEligibilityStatus,
  RegionScope,
} from "../integrations/opportunity-platforms.js";

export type DifficultyLevel = "easy" | "medium" | "hard";
export type RejectionRiskLevel = "low" | "medium" | "high";

export interface RankingPreferences {
  min_reward_usd?: number;
  min_hourly_usd?: number;
}

export interface OpportunityRankingInput {
  title: string;
  description: string;
  category: string;
  reward_usd: number | null;
  region_scope: RegionScope;
  namibia_eligibility: NamibiaEligibilityStatus;
  positions_available: number | null;
  availability_status: string;
  proof_type: string;
  expires_at: number | null;
  is_duplicate?: boolean;
  now?: number;
}

export interface OpportunityRankingResult {
  difficulty: DifficultyLevel;
  est_minutes_min: number;
  est_minutes_max: number;
  est_hourly_usd: number | null;
  is_time_estimated: boolean;
  rejection_risk: RejectionRiskLevel;
  risk_flags: string[];
  evidence_requirements: string[];
  rank_score: number;
  rank_reasons: string[];
}

export interface TaskCompletionGuide {
  summary: string;
  category: string;
  difficulty: DifficultyLevel;
  est_minutes_min: number;
  est_minutes_max: number;
  is_time_estimated: boolean;
  steps: string[];
  required_websites_or_tools: string[];
  required_evidence: string[];
  automatable_steps: string[];
  manual_only_steps: string[];
  risk_flags: string[];
  image_requirement: ImageRequirementAssessment;
  proof_template: string;
  auto_submit_supported: false;
  disclaimer: string;
}

const HIGH_RISK_PATTERNS: ReadonlyArray<{ code: string; regex: RegExp; message: string }> = [
  {
    code: "upfront_fee",
    regex: /\b(?:registration|deposit|activation|onboarding|starter)\s+fee\b|\bpay\s+(?:first|to\s+start|to\s+unlock)\b/i,
    message: "Requests an upfront fee or deposit — violates zero-cost rule.",
  },
  {
    code: "credential_request",
    regex: /\b(?:seed\s+phrase|recovery\s+phrase|private\s+key|bank\s+password|otp\s+code|share\s+your\s+password)\b/i,
    message: "Asks for passwords, OTP codes, or wallet secrets.",
  },
  {
    code: "task_recharge_scam",
    regex: /\b(?:recharge\s+account|combo\s+order|top\s+up\s+balance|unlock\s+withdraw)\b/i,
    message: "Matches known task-recharge scam phrasing.",
  },
  {
    code: "crypto_transfer",
    regex: /\b(?:send\s+(?:usdt|btc|eth|crypto)|wallet\s+transfer|connect\s+wallet)\b/i,
    message: "Requests cryptocurrency transfer or wallet connection.",
  },
];

const MEDIUM_RISK_PATTERNS: ReadonlyArray<{ code: string; regex: RegExp; message: string }> = [
  {
    code: "off_platform_contact",
    regex: /\b(?:whatsapp|telegram|signal)\b/i,
    message: "Mentions moving communication off-platform; verify legitimacy carefully.",
  },
  {
    code: "id_kyc_sensitive",
    regex: /\b(?:passport|national\s+id|driver'?s?\s+license|selfie\s+with\s+id|kyc)\b/i,
    message: "May request sensitive identity documents; verify official platform policy.",
  },
  {
    code: "account_creation",
    regex: /\b(?:create\s+(?:an?\s+)?account|sign\s+up\s+with\s+email|referral\s+code)\b/i,
    message: "Requires creating an account; avoid reusing passwords.",
  },
];

function estimateMinutesForCategory(
  category: string,
  description: string
): { min: number; max: number; difficulty: DifficultyLevel } {
  const len = description.length;
  switch (category) {
    case "survey":
      return { min: 5, max: 15, difficulty: "easy" };
    case "image_classification":
    case "categorization":
      return { min: 3, max: 10, difficulty: "easy" };
    case "data_entry":
      return { min: 5, max: 20, difficulty: "easy" };
    case "text_extraction":
      return { min: 8, max: 20, difficulty: "medium" };
    case "website_testing":
      return { min: 10, max: 25, difficulty: "medium" };
    case "research":
      return { min: 12, max: 35, difficulty: "medium" };
    case "remote_work":
      return { min: 30, max: 60, difficulty: "hard" };
    default:
      if (len > 700) return { min: 15, max: 30, difficulty: "medium" };
      return { min: 5, max: 15, difficulty: "medium" };
  }
}

function inferEvidenceRequirements(category: string, proofType: string, text: string): string[] {
  const reqs = new Set<string>();
  const lower = `${proofType} ${text}`.toLowerCase();
  if (lower.includes("screenshot") || lower.includes("image") || lower.includes("photo")) {
    reqs.add("Genuine screenshot or image proof captured during real work");
  }
  if (lower.includes("url") || lower.includes("link") || proofType === "application_url") {
    reqs.add("Verified URL or completion reference");
  }
  if (lower.includes("code") || lower.includes("confirmation")) {
    reqs.add("Actual completion confirmation code");
  }
  if (category === "survey") reqs.add("Survey completion code or ending screen note");
  if (category === "website_testing") reqs.add("Clear bug/UX notes with exact URL and device");
  if (reqs.size === 0) reqs.add(`Follow exact proof requirement (${proofType || "manual"})`);
  return Array.from(reqs);
}

export function rankOpportunity(
  input: OpportunityRankingInput,
  prefs: RankingPreferences = {}
): OpportunityRankingResult {
  const now = input.now ?? Date.now();
  const combined = `${input.title} ${input.description}`;
  const timeEst = estimateMinutesForCategory(input.category, input.description);
  const avgMin = (timeEst.min + timeEst.max) / 2;
  const estHourly =
    input.reward_usd !== null && input.reward_usd > 0 && avgMin > 0
      ? Math.round((input.reward_usd / (avgMin / 60)) * 100) / 100
      : null;

  const riskFlags: string[] = [];
  let highRiskCount = 0;
  let mediumRiskCount = 0;

  for (const rule of HIGH_RISK_PATTERNS) {
    if (rule.regex.test(combined)) {
      riskFlags.push(rule.code);
      highRiskCount++;
    }
  }
  for (const rule of MEDIUM_RISK_PATTERNS) {
    if (rule.regex.test(combined)) {
      riskFlags.push(rule.code);
      mediumRiskCount++;
    }
  }
  const injection = detectPromptInjection(combined);
  if (injection.length > 0) {
    riskFlags.push("prompt_injection_detected");
    highRiskCount++;
  }

  const rejectionRisk: RejectionRiskLevel =
    highRiskCount > 0 || input.namibia_eligibility === "ineligible"
      ? "high"
      : mediumRiskCount > 0 || input.category === "website_testing"
        ? "medium"
        : "low";

  // Transparent weighted scoring (0..100)
  let score = 40;
  const reasons: string[] = [];

  // 1. Namibia & worldwide eligibility
  if (input.namibia_eligibility === "eligible") {
    score += 22;
    reasons.push("+22 Namibia explicitly eligible");
  } else if (input.namibia_eligibility === "likely_international") {
    score += 8;
    reasons.push("+8 Listing says worldwide/international; verify actual Namibia access and payout");
  } else if (input.namibia_eligibility === "unverified") {
    score -= 8;
    reasons.push("-8 Namibia eligibility is unverified; confirm country access before investing time");
  } else {
    score -= 35;
    reasons.push("-35 Ineligible or restricted region");
  }

  // 2. Reward & estimated USD/hr (never invented!)
  const minReward = Math.max(0, prefs.min_reward_usd ?? 0);
  const minHourly = Math.max(0, prefs.min_hourly_usd ?? 0.5);
  if (input.reward_usd !== null) {
    if (input.reward_usd >= Math.max(5, minReward)) {
      score += 16;
      reasons.push(`+16 Reward listed: $${input.reward_usd.toFixed(2)}`);
    } else if (input.reward_usd >= Math.max(1, minReward)) {
      score += 10;
      reasons.push(`+10 Reward listed: $${input.reward_usd.toFixed(2)}`);
    } else if (input.reward_usd >= minReward) {
      score += 5;
      reasons.push(`+5 Low reward listed: $${input.reward_usd.toFixed(2)}`);
    } else {
      score -= 8;
      reasons.push(`-8 Below min reward threshold ($${minReward.toFixed(2)})`);
    }
  } else {
    score -= 12;
    reasons.push("-12 No explicit USD reward listed; do not treat this listing as paid work until compensation is verified");
  }

  // 2b. Net payout and time-to-first-payment evidence
  // Current public adapters do not consistently expose withdrawal fees, payout rails,
  // or payment timing. Apply a visible confidence penalty instead of inventing them.
  score -= 8;
  reasons.push("-8 Net payout route, withdrawal fees, and time-to-first-payment are not verified by the listing data");

  if (estHourly !== null) {
    if (estHourly >= Math.max(6, minHourly)) {
      score += 12;
      reasons.push(`+12 Est. ~$${estHourly.toFixed(2)}/hr`);
    } else if (estHourly >= Math.max(2, minHourly)) {
      score += 6;
      reasons.push(`+6 Est. ~$${estHourly.toFixed(2)}/hr`);
    } else if (estHourly < minHourly) {
      score -= 6;
      reasons.push(`-6 Est. $${estHourly.toFixed(2)}/hr below min $${minHourly.toFixed(2)}/hr`);
    }
  }

  // 3. Difficulty / effort
  if (timeEst.difficulty === "easy") {
    score += 6;
    reasons.push(`+6 Easy effort (est. ${timeEst.min}-${timeEst.max}m)`);
  } else if (timeEst.difficulty === "medium") {
    score += 2;
    reasons.push(`+2 Medium effort (est. ${timeEst.min}-${timeEst.max}m)`);
  }

  // 4. Availability & expiration
  if (input.availability_status === "reopened") {
    score += 6;
    reasons.push("+6 Recently reopened");
  } else if (input.availability_status === "filling") {
    score += 3;
    reasons.push("+3 Slots filling quickly");
  } else if (input.availability_status === "expired" || input.availability_status === "unavailable") {
    score -= 40;
    reasons.push(`-40 Listing is ${input.availability_status}`);
  }
  if (input.expires_at !== null && input.expires_at > now && input.expires_at - now < 6 * 3600_000) {
    score -= 5;
    reasons.push("-5 Expires within 6 hours");
  }
  if (input.positions_available !== null && input.positions_available > 0 && input.positions_available <= 5) {
    reasons.push(`! Only ${input.positions_available} slot(s) reported open`);
  }

  // 5. Risk & duplicate penalties
  if (highRiskCount > 0) {
    score -= 45;
    reasons.push(`-45 High-risk flags: ${riskFlags.join(", ")}`);
  } else if (mediumRiskCount > 0) {
    score -= 10;
    reasons.push(`-10 Review risk flags: ${riskFlags.join(", ")}`);
  }
  if (input.is_duplicate) {
    score -= 15;
    reasons.push("-15 Possible duplicate listing");
  }

  const boundedScore = Math.max(0, Math.min(100, Math.round(score * 10) / 10));

  return {
    difficulty: timeEst.difficulty,
    est_minutes_min: timeEst.min,
    est_minutes_max: timeEst.max,
    est_hourly_usd: estHourly,
    is_time_estimated: true,
    rejection_risk: rejectionRisk,
    risk_flags: Array.from(new Set(riskFlags)),
    evidence_requirements: inferEvidenceRequirements(input.category, input.proof_type, combined),
    rank_score: boundedScore,
    rank_reasons: reasons,
  };
}

function categorySteps(category: string): {
  steps: string[];
  automatable: string[];
  manual: string[];
} {
  switch (category) {
    case "survey":
      return {
        steps: [
          "Verify Namibia / region eligibility before answering screening questions.",
          "Read each question carefully; answer honestly and consistently.",
          "Watch for attention-check questions to prevent rejection.",
          "Capture the real completion code or confirmation message at the end.",
        ],
        automatable: ["Risk screening", "Time vs reward ranking", "Proof checklist formatting"],
        manual: ["Answering survey honestly", "Submitting inside official platform browser"],
      };
    case "website_testing":
      return {
        steps: [
          "Open the official test link in an updated browser (avoid reusing sensitive passwords).",
          "Follow the exact test scenarios step by step and note any broken flows.",
          "Record clear reproduction steps: URL, device, expected vs actual behavior.",
          "Attach genuine screenshots taken during your own test session.",
        ],
        automatable: ["Bug-report formatting", "UX checklist drafting", "Image inspection via Vision Studio"],
        manual: ["Actual site navigation & testing", "Capturing real screenshots", "Submitting proof"],
      };
    case "image_classification":
    case "categorization":
      return {
        steps: [
          "Read the exact labeling rubric and edge-case rules before classifying.",
          "Inspect each image clearly (use Image Studio if checking licensed references or resizing).",
          "Double-check ambiguous items against the employer's definitions.",
          "Record verified labels and submit manually inside the platform.",
        ],
        automatable: ["Image search (licensed only) & local resizing", "Vision-assisted object/OCR check", "Checklist formatting"],
        manual: ["Final label verification", "Submitting answers inside platform"],
      };
    case "data_entry":
    case "text_extraction":
      return {
        steps: [
          "Confirm required output columns, formatting, and capitalization rules.",
          "Extract only information explicitly present in the provided source.",
          "Cross-check spellings, numbers, dates, and URLs before saving.",
          "Format the final result cleanly and review against instructions.",
        ],
        automatable: ["Text structuring & validation checks", "OCR/Vision text extraction via Image Studio", "Formatting checklist"],
        manual: ["Final accuracy review", "Uploading/submitting on official platform"],
      };
    case "research":
      return {
        steps: [
          "Break the prompt into specific factual fields required by the employer.",
          "Use official, authoritative sources and record exact HTTPS source URLs.",
          "Do not guess missing facts — mark unavailable items honestly.",
          "Double-check every link opens cleanly before submitting.",
        ],
        automatable: ["Requirement breakdown", "Risk & pay-rate check", "Proof summary formatting"],
        manual: ["Verifying live web facts", "Submitting proof on official platform"],
      };
    default:
      return {
        steps: [
          "Open the official listing and confirm exact country eligibility and payout rules.",
          "Verify zero upfront cost and check any flagged warnings before claiming.",
          "Complete all required steps manually and gather real required proof.",
          "Review the proof draft carefully before submitting inside the platform.",
        ],
        automatable: ["Risk & scam screening", "Reward/effort ranking", "Checklist & proof template drafting"],
        manual: ["Executing the real task", "Capturing genuine proof", "Submitting on official platform"],
      };
  }
}

export function buildTaskCompletionGuide(input: {
  title: string;
  description: string;
  category: string;
  reward_usd: number | null;
  est_minutes_min: number | null;
  est_minutes_max: number | null;
  difficulty: DifficultyLevel;
  proof_type: string;
  evidence_requirements: string[];
  risk_flags: string[];
  source_url: string | null;
}): TaskCompletionGuide {
  const est =
    input.est_minutes_min !== null && input.est_minutes_max !== null
      ? { min: input.est_minutes_min, max: input.est_minutes_max }
      : estimateMinutesForCategory(input.category, input.description);
  const plan = categorySteps(input.category);
  const imageRequirement = assessMicroworkerImageRequirement({
    title: input.title,
    instructions: input.description,
  });

  const tools: string[] = ["Official platform browser session"];
  if (input.source_url) tools.push(input.source_url);
  if (imageRequirement.existing_image_policy !== "not_required") {
    tools.push("ACI Image Studio (licensed retrieval, local resize/crop, optional vision check)");
  }

  const rewardLabel =
    input.reward_usd !== null
      ? `Listed reward: $${input.reward_usd.toFixed(2)}.`
      : "No explicit USD reward listed — confirm pay on the official page before starting.";
  const riskLabel =
    input.risk_flags.length > 0
      ? `Caution: ${input.risk_flags.length} risk flag(s) detected (${input.risk_flags.join(", ")}).`
      : "No common scam or credential-risk phrases detected.";

  const proofLines = [
    `Task: ${input.title}`,
    `Category: ${input.category}`,
    `Required proof: ${input.proof_type}`,
    "",
    "Checklist (tick ONLY after real completion):",
    ...plan.steps.map((s, idx) => `[ ] ${idx + 1}. ${s}`),
    "",
    "Verified proof notes (do NOT fabricate):",
    "- Official listing / completed URL: ",
    "- Timestamp (UTC): ",
    "- Real screenshot / file reference: ",
    "- Actual summary of completed work: ",
  ];

  return {
    summary: `Category: ${input.category} (${input.difficulty}, est. ${est.min}–${est.max} min). ${rewardLabel} ${riskLabel}`,
    category: input.category,
    difficulty: input.difficulty,
    est_minutes_min: est.min,
    est_minutes_max: est.max,
    is_time_estimated: true,
    steps: plan.steps,
    required_websites_or_tools: tools,
    required_evidence:
      input.evidence_requirements.length > 0
        ? input.evidence_requirements
        : [`Genuine proof matching: ${input.proof_type}`],
    automatable_steps: plan.automatable,
    manual_only_steps: plan.manual,
    risk_flags: input.risk_flags,
    image_requirement: imageRequirement,
    proof_template: proofLines.join("\n"),
    auto_submit_supported: false,
    disclaimer:
      "ACI never fabricates proof, answers, or screenshots and never auto-submits tasks. Review and submit manually on the official platform.",
  };
}
