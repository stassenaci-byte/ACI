/**
 * Owner-authenticated API routes for Multi-Platform Opportunity Discovery,
 * Continuous Monitoring, Transparent Ranking, Completion Guides, Evidence Metadata,
 * Personal Earnings Dashboard, and Opportunity Notifications.
 */
import { runOpportunityMonitorCycle } from "../ai/opportunity-monitor.js";
import { buildTaskCompletionGuide, rankOpportunity } from "../ai/opportunity-ranking.js";
import {
  addOpportunityEvidence,
  computeEarningsDashboard,
  getMonitorSettings,
  getOpportunityById,
  listMonitorRuns,
  listOpportunities,
  listOpportunityEvidence,
  listOpportunityHistory,
  listOpportunityNotifications,
  listPlatformAdapters,
  markAllNotificationsRead,
  markNotificationRead,
  updateMonitorSettings,
  updateOpportunityWorkflow,
  upsertDiscoveredOpportunity,
  upsertPlatformAdapterConfig,
  type OpportunityEvidenceRecord,
  type OpportunityWorkflowState,
} from "../db/opportunities.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { isSafeHttpsUrl } from "../integrations/image-search.js";
import {
  computeOpportunityFingerprint,
  normalizeCategory,
  parseExplicitRewardUsd,
  parseRegionAndNamibiaEligibility,
  type NamibiaEligibilityStatus,
} from "../integrations/opportunity-platforms.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_WORKFLOW_STATES = new Set<OpportunityWorkflowState>([
  "discovered",
  "saved",
  "in_progress",
  "submitted",
  "approved",
  "rejected",
  "expired",
  "dismissed",
]);

const VALID_ELIGIBILITY = new Set<NamibiaEligibilityStatus>([
  "eligible",
  "likely_international",
  "unverified",
  "ineligible",
]);

const VALID_EVIDENCE_KINDS = new Set<OpportunityEvidenceRecord["evidence_kind"]>([
  "screenshot",
  "url",
  "text",
  "image_reference",
  "note",
]);

export async function handleListOpportunityPlatforms(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const platforms = await listPlatformAdapters(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ platforms });
}

export async function handleUpdateOpportunityPlatform(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const platformKey = (ctx.params.platformKey ?? "").trim().toLowerCase();
  const parsed = await readJsonBody<{
    enabled?: boolean;
    namibia_status_override?: string | null;
    owner_notes?: string | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  try {
    await upsertPlatformAdapterConfig(ctx.env.DB, auth.owner.ownerId, platformKey, parsed.data);
  } catch (err) {
    if (err instanceof Error && err.message === "UNKNOWN_PLATFORM") {
      return jsonError(404, "PLATFORM_NOT_FOUND", `Unknown platform key "${platformKey}".`);
    }
    throw err;
  }
  const platforms = await listPlatformAdapters(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ platform: platforms.find((p) => p.platform_key === platformKey) ?? null });
}

export async function handleListOpportunities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const sp = ctx.url.searchParams;
  const rawSort = (sp.get("sort") ?? "rank").trim().toLowerCase();
  const sort =
    rawSort === "reward" || rawSort === "hourly" || rawSort === "newest" || rawSort === "expiring"
      ? rawSort
      : "rank";
  const minReward = Number.parseFloat(sp.get("min_reward") ?? "");
  const minHourly = Number.parseFloat(sp.get("min_hourly") ?? "");
  const limit = Number.parseInt(sp.get("limit") ?? "80", 10);

  const items = await listOpportunities(ctx.env.DB, auth.owner.ownerId, {
    platform: sp.get("platform") ?? undefined,
    eligibility: sp.get("eligibility") ?? undefined,
    category: sp.get("category") ?? undefined,
    state: sp.get("state") ?? undefined,
    region: sp.get("region") ?? undefined,
    q: sp.get("q") ?? undefined,
    sort,
    minReward: Number.isFinite(minReward) ? minReward : undefined,
    minHourly: Number.isFinite(minHourly) ? minHourly : undefined,
    includeExpired: sp.get("include_expired") === "true",
    limit: Number.isInteger(limit) ? limit : 80,
  });

  return jsonOk({ opportunities: items, count: items.length });
}

interface ImportOpportunityBody extends Record<string, unknown> {
  platform_key?: string;
  title?: string;
  description?: string;
  category?: string;
  reward_usd?: number | null;
  reward_text?: string | null;
  region_text?: string | null;
  namibia_eligibility?: string | null;
  source_url?: string | null;
  proof_type?: string | null;
  positions_available?: number | null;
  expires_at?: number | null;
  save_immediately?: boolean;
}

export async function handleImportOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<ImportOpportunityBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  if (title.length < 3 || title.length > 200) {
    return jsonError(400, "INVALID_TITLE", "Title must be between 3 and 200 characters.");
  }

  const description = (parsed.data.description ?? "").trim().slice(0, 2500);
  const platformKey = (parsed.data.platform_key ?? "manual").trim().toLowerCase().slice(0, 40) || "manual";
  const category = parsed.data.category?.trim()
    ? normalizeCategory(parsed.data.category, title)
    : normalizeCategory("", `${title} ${description}`);

  const explicitReward =
    typeof parsed.data.reward_usd === "number" && Number.isFinite(parsed.data.reward_usd) && parsed.data.reward_usd >= 0
      ? Math.round(parsed.data.reward_usd * 100) / 100
      : null;
  const parsedReward =
    explicitReward !== null
      ? { reward_usd: explicitReward, reward_raw_text: `$${explicitReward.toFixed(2)}`, is_reward_estimated: false }
      : parseExplicitRewardUsd(parsed.data.reward_text ?? description);

  const regionParsed = parseRegionAndNamibiaEligibility(parsed.data.region_text ?? "", description);
  const rawElig = parsed.data.namibia_eligibility?.trim().toLowerCase() as NamibiaEligibilityStatus | undefined;
  const namibiaEligibility: NamibiaEligibilityStatus =
    rawElig && VALID_ELIGIBILITY.has(rawElig) ? rawElig : regionParsed.namibia_eligibility;

  const safeUrl = parsed.data.source_url ? isSafeHttpsUrl(parsed.data.source_url) : null;
  if (parsed.data.source_url && parsed.data.source_url.trim().length > 0 && !safeUrl) {
    return jsonError(400, "INVALID_URL", "source_url must be a valid public HTTPS URL.");
  }

  const settings = await getMonitorSettings(ctx.env.DB, auth.owner.ownerId);
  const fingerprint = await computeOpportunityFingerprint({
    platform_key: platformKey,
    source_url: safeUrl,
    title,
  });

  const positions =
    typeof parsed.data.positions_available === "number" &&
    Number.isFinite(parsed.data.positions_available) &&
    parsed.data.positions_available >= 0
      ? Math.round(parsed.data.positions_available)
      : null;
  const expiresAt =
    typeof parsed.data.expires_at === "number" && Number.isFinite(parsed.data.expires_at)
      ? Math.round(parsed.data.expires_at)
      : null;
  const proofType = parsed.data.proof_type?.trim().slice(0, 60) || "manual";

  const existingRes = await ctx.env.DB
    .prepare(
      "SELECT title, fingerprint FROM discovered_opportunities WHERE owner_id = ? LIMIT 200"
    )
    .bind(auth.owner.ownerId)
    .all<{ title: string; fingerprint: string }>();
  const normImportTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const isDuplicateTitle = existingRes.results.some(
    (r) =>
      r.fingerprint !== fingerprint &&
      r.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === normImportTitle
  );

  const ranked = rankOpportunity(
    {
      title,
      description,
      category,
      reward_usd: parsedReward.reward_usd,
      region_scope: regionParsed.region_scope,
      namibia_eligibility: namibiaEligibility,
      positions_available: positions,
      availability_status: "available",
      proof_type: proofType,
      expires_at: expiresAt,
      is_duplicate: isDuplicateTitle,
    },
    { min_reward_usd: settings.min_reward_usd, min_hourly_usd: settings.min_hourly_usd }
  );

  const upserted = await upsertDiscoveredOpportunity(ctx.env.DB, auth.owner.ownerId, {
    platform_key: platformKey,
    external_id: null,
    fingerprint,
    title,
    description,
    category,
    difficulty: ranked.difficulty,
    reward_usd: parsedReward.reward_usd,
    reward_raw_text: parsedReward.reward_raw_text,
    est_minutes_min: ranked.est_minutes_min,
    est_minutes_max: ranked.est_minutes_max,
    est_hourly_usd: ranked.est_hourly_usd,
    is_reward_estimated: parsedReward.is_reward_estimated,
    is_time_estimated: ranked.is_time_estimated,
    region_scope: regionParsed.region_scope,
    countries: regionParsed.countries,
    namibia_eligibility: namibiaEligibility,
    positions_available: positions,
    availability_status: "available",
    source_url: safeUrl,
    proof_type: proofType,
    evidence_requirements: ranked.evidence_requirements,
    rejection_risk: ranked.rejection_risk,
    risk_flags: ranked.risk_flags,
    rank_score: ranked.rank_score,
    rank_reasons: ranked.rank_reasons,
    is_duplicate: isDuplicateTitle,
    expires_at: expiresAt,
  });

  let finalRecord = upserted.record;
  if (parsed.data.save_immediately && finalRecord.workflow_state === "discovered") {
    const saved = await updateOpportunityWorkflow(ctx.env.DB, auth.owner.ownerId, finalRecord.id, {
      workflow_state: "saved",
    });
    if (saved) finalRecord = saved;
  }

  const guide = buildTaskCompletionGuide({
    title: finalRecord.title,
    description: finalRecord.description,
    category: finalRecord.category,
    reward_usd: finalRecord.reward_usd,
    est_minutes_min: finalRecord.est_minutes_min,
    est_minutes_max: finalRecord.est_minutes_max,
    difficulty: finalRecord.difficulty,
    proof_type: finalRecord.proof_type,
    evidence_requirements: finalRecord.evidence_requirements,
    risk_flags: finalRecord.risk_flags,
    source_url: finalRecord.source_url,
  });

  return jsonOk(
    {
      opportunity: finalRecord,
      outcome: upserted.outcome,
      completion_guide: guide,
    },
    upserted.outcome === "inserted" ? 201 : 200
  );
}

export async function handleGetOpportunityDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = (ctx.params.id ?? "").trim();
  const opp = await getOpportunityById(ctx.env.DB, auth.owner.ownerId, id);
  if (!opp) return jsonError(404, "OPPORTUNITY_NOT_FOUND", "Opportunity not found.");

  const [history, evidence] = await Promise.all([
    listOpportunityHistory(ctx.env.DB, auth.owner.ownerId, id),
    listOpportunityEvidence(ctx.env.DB, auth.owner.ownerId, id),
  ]);

  const guide = buildTaskCompletionGuide({
    title: opp.title,
    description: opp.description,
    category: opp.category,
    reward_usd: opp.reward_usd,
    est_minutes_min: opp.est_minutes_min,
    est_minutes_max: opp.est_minutes_max,
    difficulty: opp.difficulty,
    proof_type: opp.proof_type,
    evidence_requirements: opp.evidence_requirements,
    risk_flags: opp.risk_flags,
    source_url: opp.source_url,
  });

  return jsonOk({
    opportunity: opp,
    completion_guide: guide,
    history,
    evidence,
  });
}

export async function handleUpdateOpportunity(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = (ctx.params.id ?? "").trim();
  const parsed = await readJsonBody<{
    workflow_state?: string;
    time_spent_minutes?: number;
    confirmed_earning_usd?: number;
    pending_reward_usd?: number;
    owner_notes?: string | null;
    namibia_eligibility?: string;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const patch: Parameters<typeof updateOpportunityWorkflow>[3] = {};
  if (parsed.data.workflow_state !== undefined) {
    const st = parsed.data.workflow_state.trim().toLowerCase() as OpportunityWorkflowState;
    if (!VALID_WORKFLOW_STATES.has(st)) {
      return jsonError(400, "INVALID_STATE", `Invalid workflow_state "${parsed.data.workflow_state}".`);
    }
    patch.workflow_state = st;
  }
  if (parsed.data.namibia_eligibility !== undefined) {
    const elig = parsed.data.namibia_eligibility.trim().toLowerCase() as NamibiaEligibilityStatus;
    if (!VALID_ELIGIBILITY.has(elig)) {
      return jsonError(400, "INVALID_ELIGIBILITY", `Invalid namibia_eligibility "${parsed.data.namibia_eligibility}".`);
    }
    patch.namibia_eligibility = elig;
  }
  if (typeof parsed.data.time_spent_minutes === "number" && Number.isFinite(parsed.data.time_spent_minutes)) {
    patch.time_spent_minutes = parsed.data.time_spent_minutes;
  }
  if (typeof parsed.data.confirmed_earning_usd === "number" && Number.isFinite(parsed.data.confirmed_earning_usd)) {
    patch.confirmed_earning_usd = parsed.data.confirmed_earning_usd;
  }
  if (typeof parsed.data.pending_reward_usd === "number" && Number.isFinite(parsed.data.pending_reward_usd)) {
    patch.pending_reward_usd = parsed.data.pending_reward_usd;
  }
  if (parsed.data.owner_notes !== undefined) {
    patch.owner_notes = parsed.data.owner_notes;
  }

  try {
    const updated = await updateOpportunityWorkflow(ctx.env.DB, auth.owner.ownerId, id, patch);
    if (!updated) return jsonError(404, "OPPORTUNITY_NOT_FOUND", "Opportunity not found.");
    return jsonOk({ opportunity: updated });
  } catch (err) {
    if (err instanceof Error && err.message === "CONFIRMED_EARNING_REQUIRES_APPROVED_STATE") {
      return jsonError(
        400,
        "CONFIRMED_EARNING_REQUIRES_APPROVED",
        "Confirmed earnings can only be recorded after marking the opportunity approved."
      );
    }
    throw err;
  }
}

export async function handleAddOpportunityEvidence(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = (ctx.params.id ?? "").trim();
  const opp = await getOpportunityById(ctx.env.DB, auth.owner.ownerId, id);
  if (!opp) return jsonError(404, "OPPORTUNITY_NOT_FOUND", "Opportunity not found.");

  const parsed = await readJsonBody<{
    evidence_kind?: string;
    label?: string;
    reference_value?: string | null;
    source_attribution?: string | null;
    owner_verified?: boolean;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const kind = (parsed.data.evidence_kind ?? "note").trim().toLowerCase() as OpportunityEvidenceRecord["evidence_kind"];
  if (!VALID_EVIDENCE_KINDS.has(kind)) {
    return jsonError(400, "INVALID_EVIDENCE_KIND", "Unsupported evidence_kind.");
  }
  const label = parsed.data.label?.trim() ?? "";
  if (label.length < 2 || label.length > 160) {
    return jsonError(400, "INVALID_LABEL", "Evidence label must be 2 to 160 characters.");
  }

  const record = await addOpportunityEvidence(ctx.env.DB, auth.owner.ownerId, id, {
    evidence_kind: kind,
    label,
    reference_value: parsed.data.reference_value ?? null,
    source_attribution: parsed.data.source_attribution ?? null,
    owner_verified: Boolean(parsed.data.owner_verified),
  });
  return jsonOk({ evidence: record }, 201);
}

export async function handleOpportunityDashboard(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const [dashboard, settings] = await Promise.all([
    computeEarningsDashboard(ctx.env.DB, auth.owner.ownerId),
    getMonitorSettings(ctx.env.DB, auth.owner.ownerId),
  ]);
  return jsonOk({ dashboard, monitor: settings });
}

export async function handleGetMonitorStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const [settings, recentRuns] = await Promise.all([
    getMonitorSettings(ctx.env.DB, auth.owner.ownerId),
    listMonitorRuns(ctx.env.DB, auth.owner.ownerId, 12),
  ]);
  return jsonOk({ settings, recent_runs: recentRuns });
}

export async function handleUpdateMonitorSettings(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    enabled?: boolean;
    interval_minutes?: number;
    min_reward_usd?: number;
    min_hourly_usd?: number;
    notify_namibia_only?: boolean;
    notify_min_reward_usd?: number;
    notify_high_paying?: boolean;
    notify_expiring_saved?: boolean;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const settings = await updateMonitorSettings(ctx.env.DB, auth.owner.ownerId, parsed.data);
  return jsonOk({ settings });
}

export async function handleRunOpportunityMonitorNow(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const result = await runOpportunityMonitorCycle(ctx.env, auth.owner.ownerId, {
    triggerSource: "manual",
    force: true,
    fetchImpl: ctx.fetchImpl,
  });
  return jsonOk({ run: result });
}

export async function handleListOpportunityNotifications(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const unreadOnly = ctx.url.searchParams.get("unread") === "true";
  const notifications = await listOpportunityNotifications(ctx.env.DB, auth.owner.ownerId, {
    unreadOnly,
    limit: 50,
  });
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  return jsonOk({ notifications, unread_count: unreadCount });
}

export async function handleMarkOpportunityNotificationRead(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = (ctx.params.id ?? "").trim();
  const ok = await markNotificationRead(ctx.env.DB, auth.owner.ownerId, id);
  if (!ok) return jsonError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
  return jsonOk({ read: true, id });
}

export async function handleMarkAllOpportunityNotificationsRead(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const count = await markAllNotificationsRead(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ marked_read: count });
}
