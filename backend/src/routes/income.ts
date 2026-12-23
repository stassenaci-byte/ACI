import {
  assessIncomeOpportunityRisk,
  createIncomeOpportunity,
  deleteIncomeOpportunity,
  listIncomeOpportunities,
  updateIncomeOpportunity,
  type IncomeOpportunityStatus,
  type NamibiaEligibility,
} from "../db/income.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_ELIGIBILITY = new Set<NamibiaEligibility>(["verified", "unverified", "ineligible"]);
const VALID_STATUSES = new Set<IncomeOpportunityStatus>([
  "researching",
  "shortlisted",
  "approved",
  "applied",
  "active",
  "completed",
  "rejected",
  "archived",
]);

export async function handleListIncomeOpportunities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const rawStatus = ctx.url.searchParams.get("status")?.trim();
  const status = rawStatus && VALID_STATUSES.has(rawStatus as IncomeOpportunityStatus)
    ? (rawStatus as IncomeOpportunityStatus)
    : undefined;
  if (rawStatus && !status) {
    return jsonError(400, "INVALID_STATUS", "Invalid opportunity status filter.");
  }

  const opportunities = await listIncomeOpportunities(ctx.env.DB, auth.owner.ownerId, { status });
  const totals = opportunities.reduce(
    (acc, item) => {
      acc.total_earned += item.earned_amount;
      acc.total_expenses += item.expense_amount;
      return acc;
    },
    { total_earned: 0, total_expenses: 0 }
  );

  return jsonOk({
    opportunities,
    summary: {
      count: opportunities.length,
      total_earned: Math.round(totals.total_earned * 100) / 100,
      total_expenses: Math.round(totals.total_expenses * 100) / 100,
      net_total: Math.round((totals.total_earned - totals.total_expenses) * 100) / 100,
    },
  });
}

export async function handleCreateIncomeOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    platform?: string;
    category?: string;
    source_url?: string | null;
    upfront_cost_usd?: number;
    estimated_payout_usd?: number | null;
    currency?: string;
    namibia_eligibility?: string;
    payment_methods?: string[];
    fees_notes?: string | null;
    proposal_draft?: string | null;
    notes?: string | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  const platform = parsed.data.platform?.trim() ?? "";
  if (!title || !platform) {
    return jsonError(400, "INVALID_OPPORTUNITY", "Both title and platform are required.");
  }

  const rawEligibility = parsed.data.namibia_eligibility?.trim() ?? "unverified";
  if (!VALID_ELIGIBILITY.has(rawEligibility as NamibiaEligibility)) {
    return jsonError(400, "INVALID_ELIGIBILITY", "namibia_eligibility must be verified, unverified, or ineligible.");
  }

  const opportunity = await createIncomeOpportunity(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    title,
    platform,
    category: parsed.data.category,
    sourceUrl: parsed.data.source_url,
    upfrontCostUsd: parsed.data.upfront_cost_usd,
    estimatedPayoutUsd: parsed.data.estimated_payout_usd,
    currency: parsed.data.currency,
    namibiaEligibility: rawEligibility as NamibiaEligibility,
    paymentMethods: Array.isArray(parsed.data.payment_methods) ? parsed.data.payment_methods : [],
    feesNotes: parsed.data.fees_notes,
    proposalDraft: parsed.data.proposal_draft,
    notes: parsed.data.notes,
  });

  return jsonOk({ opportunity }, 201);
}

export async function handleUpdateIncomeOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = ctx.params.opportunityId?.trim();
  if (!id) return jsonError(400, "INVALID_OPPORTUNITY_ID", "Missing opportunityId.");

  const parsed = await readJsonBody<{
    status?: string;
    owner_approved?: boolean;
    namibia_eligibility?: string;
    payment_methods?: string[];
    fees_notes?: string | null;
    proposal_draft?: string | null;
    earned_amount?: number;
    expense_amount?: number;
    notes?: string | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  let status: IncomeOpportunityStatus | undefined;
  if (parsed.data.status !== undefined) {
    const raw = parsed.data.status.trim();
    if (!VALID_STATUSES.has(raw as IncomeOpportunityStatus)) {
      return jsonError(400, "INVALID_STATUS", "Invalid opportunity status.");
    }
    status = raw as IncomeOpportunityStatus;
  }

  let namibiaEligibility: NamibiaEligibility | undefined;
  if (parsed.data.namibia_eligibility !== undefined) {
    const raw = parsed.data.namibia_eligibility.trim();
    if (!VALID_ELIGIBILITY.has(raw as NamibiaEligibility)) {
      return jsonError(400, "INVALID_ELIGIBILITY", "Invalid namibia_eligibility value.");
    }
    namibiaEligibility = raw as NamibiaEligibility;
  }

  try {
    const updated = await updateIncomeOpportunity(ctx.env.DB, auth.owner.ownerId, id, {
      status,
      ownerApproved: parsed.data.owner_approved,
      namibiaEligibility,
      paymentMethods: Array.isArray(parsed.data.payment_methods) ? parsed.data.payment_methods : undefined,
      feesNotes: parsed.data.fees_notes,
      proposalDraft: parsed.data.proposal_draft,
      earnedAmount: parsed.data.earned_amount,
      expenseAmount: parsed.data.expense_amount,
      notes: parsed.data.notes,
    });
    if (!updated) return jsonError(404, "OPPORTUNITY_NOT_FOUND", "Income opportunity not found.");
    return jsonOk({ opportunity: updated });
  } catch (err) {
    if (err instanceof Error && err.message === "OWNER_APPROVAL_REQUIRED") {
      return jsonError(
        403,
        "OWNER_APPROVAL_REQUIRED",
        "Explicit owner_approved=true is required before marking an opportunity as applied or active."
      );
    }
    throw err;
  }
}

export async function handleDeleteIncomeOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = ctx.params.opportunityId?.trim();
  if (!id) return jsonError(400, "INVALID_OPPORTUNITY_ID", "Missing opportunityId.");

  const deleted = await deleteIncomeOpportunity(ctx.env.DB, auth.owner.ownerId, id);
  if (!deleted) return jsonError(404, "OPPORTUNITY_NOT_FOUND", "Income opportunity not found.");
  return jsonOk({ deleted: true, id });
}

export async function handleAssessIncomeOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    description?: string;
    platform?: string;
    upfront_cost_usd?: number;
    namibia_eligibility?: string;
    payment_methods?: string[];
    fees_notes?: string;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  if (!title) return jsonError(400, "INVALID_TITLE", "title is required.");

  const rawEligibility = parsed.data.namibia_eligibility?.trim() ?? "unverified";
  const eligibility = VALID_ELIGIBILITY.has(rawEligibility as NamibiaEligibility)
    ? (rawEligibility as NamibiaEligibility)
    : "unverified";

  const assessment = assessIncomeOpportunityRisk({
    title,
    description: parsed.data.description,
    platform: parsed.data.platform,
    upfrontCostUsd: parsed.data.upfront_cost_usd,
    namibiaEligibility: eligibility,
    paymentMethods: Array.isArray(parsed.data.payment_methods) ? parsed.data.payment_methods : [],
    feesNotes: parsed.data.fees_notes,
  });

  return jsonOk({ assessment });
}
