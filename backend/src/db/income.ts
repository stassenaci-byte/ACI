export type NamibiaEligibility = "verified" | "unverified" | "ineligible";
export type ScamRiskLevel = "low" | "medium" | "high" | "critical";
export type IncomeOpportunityStatus =
  | "researching"
  | "shortlisted"
  | "approved"
  | "applied"
  | "active"
  | "completed"
  | "rejected"
  | "archived";

export interface IncomeOpportunityRecord {
  id: string;
  owner_id: string;
  title: string;
  platform: string;
  category: string;
  source_url: string | null;
  upfront_cost_usd: number;
  estimated_payout_usd: number | null;
  currency: string;
  namibia_eligibility: NamibiaEligibility;
  payment_methods: string[];
  fees_notes: string | null;
  scam_risk_level: ScamRiskLevel;
  scam_risk_flags: string[];
  status: IncomeOpportunityStatus;
  owner_approved: boolean;
  proposal_draft: string | null;
  earned_amount: number;
  expense_amount: number;
  net_amount: number;
  notes: string | null;
  created_at: number;
  updated_at: number;
}

interface RawIncomeRow {
  id: string;
  owner_id: string;
  title: string;
  platform: string;
  category: string;
  source_url: string | null;
  upfront_cost_usd: number;
  estimated_payout_usd: number | null;
  currency: string;
  namibia_eligibility: NamibiaEligibility;
  payment_methods_json: string;
  fees_notes: string | null;
  scam_risk_level: ScamRiskLevel;
  scam_risk_flags_json: string;
  status: IncomeOpportunityStatus;
  owner_approved: number;
  proposal_draft: string | null;
  earned_amount: number;
  expense_amount: number;
  notes: string | null;
  created_at: number;
  updated_at: number;
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

function mapIncomeRow(row: RawIncomeRow): IncomeOpportunityRecord {
  const earned = Number(row.earned_amount ?? 0);
  const expense = Number(row.expense_amount ?? 0);
  return {
    id: row.id,
    owner_id: row.owner_id,
    title: row.title,
    platform: row.platform,
    category: row.category,
    source_url: row.source_url,
    upfront_cost_usd: Number(row.upfront_cost_usd ?? 0),
    estimated_payout_usd: row.estimated_payout_usd,
    currency: row.currency,
    namibia_eligibility: row.namibia_eligibility,
    payment_methods: safeParseStringArray(row.payment_methods_json),
    fees_notes: row.fees_notes,
    scam_risk_level: row.scam_risk_level,
    scam_risk_flags: safeParseStringArray(row.scam_risk_flags_json),
    status: row.status,
    owner_approved: row.owner_approved === 1,
    proposal_draft: row.proposal_draft,
    earned_amount: earned,
    expense_amount: expense,
    net_amount: Math.round((earned - expense) * 100) / 100,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface RiskAssessmentResult {
  scam_risk_level: ScamRiskLevel;
  scam_risk_flags: string[];
  zero_cost_compliant: boolean;
  recommended_action: "shortlist_candidate" | "verify_manually" | "reject";
  summary: string;
}

const SCAM_TEXT_PATTERNS: ReadonlyArray<{ flag: string; weight: number; regex: RegExp }> = [
  { flag: "upfront_fee_requested", weight: 3, regex: /\b(?:registration|activation|onboarding|deposit|starter)\s+fee\b|\bpay\s+(?:first|to\s+unlock|to\s+start)\b/i },
  { flag: "guaranteed_easy_income", weight: 2, regex: /\b(?:guaranteed|100%\s+sure|instant\s+wealth|passive\s+income\s+overnight|get\s+rich\s+quick)\b/i },
  { flag: "unusual_payment_rail", weight: 3, regex: /\b(?:gift\s+card|western\s+union|moneygram|wire\s+transfer\s+to\s+agent|send\s+crypto\s+first|telegram\s+payout)\b/i },
  { flag: "off_platform_pressure", weight: 2, regex: /\b(?:move\s+to\s+whatsapp|contact\s+on\s+telegram\s+immediately|urgent\s+act\s+now|limited\s+slots\s+expire\s+today)\b/i },
  { flag: "credential_or_seed_request", weight: 4, regex: /\b(?:seed\s+phrase|private\s+key|bank\s+password|otp\s+code|login\s+credentials)\b/i },
  { flag: "task_scam_recharge", weight: 4, regex: /\b(?:recharge\s+account|top\s+up\s+commission|combo\s+order|unlock\s+withdrawn?\s+funds)\b/i },
];

export function assessIncomeOpportunityRisk(input: {
  title: string;
  description?: string;
  platform?: string;
  upfrontCostUsd?: number;
  namibiaEligibility?: NamibiaEligibility;
  paymentMethods?: string[];
  feesNotes?: string;
}): RiskAssessmentResult {
  const combinedText = [input.title, input.description ?? "", input.platform ?? "", input.feesNotes ?? ""].join(" ");
  const flags: string[] = [];
  let score = 0;

  const upfrontCost = Number(input.upfrontCostUsd ?? 0);
  if (upfrontCost > 0) {
    flags.push("nonzero_upfront_cost");
    score += 4;
  }

  for (const rule of SCAM_TEXT_PATTERNS) {
    if (rule.regex.test(combinedText)) {
      flags.push(rule.flag);
      score += rule.weight;
    }
  }

  if (input.namibiaEligibility === "ineligible") {
    flags.push("namibia_ineligible");
    score += 3;
  } else if (!input.namibiaEligibility || input.namibiaEligibility === "unverified") {
    flags.push("namibia_eligibility_unverified");
    score += 1;
  }

  if (!input.paymentMethods || input.paymentMethods.length === 0) {
    flags.push("payment_method_unspecified");
    score += 1;
  }

  const level: ScamRiskLevel =
    score >= 5 ? "critical" : score >= 3 ? "high" : score >= 1 ? "medium" : "low";
  const zeroCostCompliant = upfrontCost <= 0;
  const recommendedAction: RiskAssessmentResult["recommended_action"] =
    !zeroCostCompliant || input.namibiaEligibility === "ineligible" || level === "critical" || level === "high"
      ? "reject"
      : level === "low"
        ? "shortlist_candidate"
        : "verify_manually";

  return {
    scam_risk_level: level,
    scam_risk_flags: Array.from(new Set(flags)),
    zero_cost_compliant: zeroCostCompliant,
    recommended_action: recommendedAction,
    summary:
      recommendedAction === "reject"
        ? "Flagged high risk, nonzero upfront cost, or ineligible for Namibia. Do not spend money or share credentials."
        : recommendedAction === "shortlist_candidate"
          ? "No automated scam flags triggered, zero upfront cost, and Namibia eligibility marked verified. Verify official terms before applying."
          : "Requires manual verification of Namibia payout eligibility, platform fees, and official terms before applying.",
  };
}

export async function listIncomeOpportunities(
  db: D1Database,
  ownerId: string,
  options?: { status?: IncomeOpportunityStatus; limit?: number }
): Promise<IncomeOpportunityRecord[]> {
  const limit = Math.min(200, Math.max(1, options?.limit ?? 50));
  if (options?.status) {
    const res = await db
      .prepare(
        `SELECT * FROM income_opportunities
         WHERE owner_id = ? AND status = ?
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .bind(ownerId, options.status, limit)
      .all<RawIncomeRow>();
    return res.results.map(mapIncomeRow);
  }
  const res = await db
    .prepare(
      `SELECT * FROM income_opportunities
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .bind(ownerId, limit)
    .all<RawIncomeRow>();
  return res.results.map(mapIncomeRow);
}

export async function getIncomeOpportunityById(
  db: D1Database,
  ownerId: string,
  id: string
): Promise<IncomeOpportunityRecord | null> {
  const row = await db
    .prepare("SELECT * FROM income_opportunities WHERE id = ? AND owner_id = ? LIMIT 1")
    .bind(id, ownerId)
    .first<RawIncomeRow>();
  return row ? mapIncomeRow(row) : null;
}

export async function createIncomeOpportunity(
  db: D1Database,
  params: {
    ownerId: string;
    title: string;
    platform: string;
    category?: string;
    sourceUrl?: string | null;
    upfrontCostUsd?: number;
    estimatedPayoutUsd?: number | null;
    currency?: string;
    namibiaEligibility?: NamibiaEligibility;
    paymentMethods?: string[];
    feesNotes?: string | null;
    proposalDraft?: string | null;
    notes?: string | null;
    now?: number;
  }
): Promise<IncomeOpportunityRecord> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const eligibility: NamibiaEligibility = params.namibiaEligibility ?? "unverified";
  const paymentMethods = (params.paymentMethods ?? []).map((v) => v.trim()).filter(Boolean).slice(0, 12);
  const assessment = assessIncomeOpportunityRisk({
    title: params.title,
    description: params.notes ?? "",
    platform: params.platform,
    upfrontCostUsd: params.upfrontCostUsd,
    namibiaEligibility: eligibility,
    paymentMethods,
    feesNotes: params.feesNotes ?? "",
  });

  await db
    .prepare(
      `INSERT INTO income_opportunities (
         id, owner_id, title, platform, category, source_url,
         upfront_cost_usd, estimated_payout_usd, currency,
         namibia_eligibility, payment_methods_json, fees_notes,
         scam_risk_level, scam_risk_flags_json, status, owner_approved,
         proposal_draft, earned_amount, expense_amount, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'researching', 0, ?, 0, 0, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.title.trim().slice(0, 200),
      params.platform.trim().slice(0, 120),
      (params.category ?? "freelance").trim().slice(0, 64),
      params.sourceUrl?.trim().slice(0, 500) || null,
      Math.max(0, Number(params.upfrontCostUsd ?? 0)),
      params.estimatedPayoutUsd !== undefined && params.estimatedPayoutUsd !== null
        ? Math.max(0, Number(params.estimatedPayoutUsd))
        : null,
      (params.currency ?? "USD").trim().toUpperCase().slice(0, 8) || "USD",
      eligibility,
      JSON.stringify(paymentMethods),
      params.feesNotes?.trim().slice(0, 1000) || null,
      assessment.scam_risk_level,
      JSON.stringify(assessment.scam_risk_flags),
      params.proposalDraft?.trim().slice(0, 8000) || null,
      params.notes?.trim().slice(0, 2000) || null,
      now,
      now
    )
    .run();

  const created = await getIncomeOpportunityById(db, params.ownerId, id);
  if (!created) throw new Error("Failed to read created income opportunity.");
  return created;
}

export async function updateIncomeOpportunity(
  db: D1Database,
  ownerId: string,
  id: string,
  patch: {
    status?: IncomeOpportunityStatus;
    ownerApproved?: boolean;
    namibiaEligibility?: NamibiaEligibility;
    paymentMethods?: string[];
    feesNotes?: string | null;
    proposalDraft?: string | null;
    earnedAmount?: number;
    expenseAmount?: number;
    notes?: string | null;
  },
  now = Date.now()
): Promise<IncomeOpportunityRecord | null> {
  const existing = await getIncomeOpportunityById(db, ownerId, id);
  if (!existing) return null;

  const ownerApproved = patch.ownerApproved !== undefined ? patch.ownerApproved : existing.owner_approved;
  const nextStatus = patch.status ?? existing.status;

  // Never allow moving to 'applied' or 'active' without explicit owner approval
  if ((nextStatus === "applied" || nextStatus === "active") && !ownerApproved) {
    throw new Error("OWNER_APPROVAL_REQUIRED");
  }

  const nextEligibility = patch.namibiaEligibility ?? existing.namibia_eligibility;
  const nextPaymentMethods = patch.paymentMethods ?? existing.payment_methods;
  const nextFeesNotes = patch.feesNotes !== undefined ? patch.feesNotes : existing.fees_notes;
  const nextNotes = patch.notes !== undefined ? patch.notes : existing.notes;
  const reassessment = assessIncomeOpportunityRisk({
    title: existing.title,
    description: nextNotes ?? "",
    platform: existing.platform,
    upfrontCostUsd: existing.upfront_cost_usd,
    namibiaEligibility: nextEligibility,
    paymentMethods: nextPaymentMethods,
    feesNotes: nextFeesNotes ?? "",
  });

  await db
    .prepare(
      `UPDATE income_opportunities
       SET status = ?,
           owner_approved = ?,
           namibia_eligibility = ?,
           payment_methods_json = ?,
           fees_notes = ?,
           scam_risk_level = ?,
           scam_risk_flags_json = ?,
           proposal_draft = ?,
           earned_amount = ?,
           expense_amount = ?,
           notes = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      nextStatus,
      ownerApproved ? 1 : 0,
      nextEligibility,
      JSON.stringify(nextPaymentMethods.slice(0, 12)),
      nextFeesNotes,
      reassessment.scam_risk_level,
      JSON.stringify(reassessment.scam_risk_flags),
      patch.proposalDraft !== undefined ? patch.proposalDraft : existing.proposal_draft,
      patch.earnedAmount !== undefined ? Math.max(0, Number(patch.earnedAmount)) : existing.earned_amount,
      patch.expenseAmount !== undefined ? Math.max(0, Number(patch.expenseAmount)) : existing.expense_amount,
      nextNotes,
      now,
      id,
      ownerId
    )
    .run();

  return getIncomeOpportunityById(db, ownerId, id);
}

export async function deleteIncomeOpportunity(
  db: D1Database,
  ownerId: string,
  id: string
): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM income_opportunities WHERE id = ? AND owner_id = ?")
    .bind(id, ownerId)
    .run();
  return Number(res.meta.changes ?? 0) > 0;
}
