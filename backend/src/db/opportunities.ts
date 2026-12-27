/**
 * D1 repository for Multi-Platform Opportunity Intelligence, Monitoring, Alerts,
 * History Events, Evidence Metadata, and Personal Earnings Dashboard.
 *
 * Strictly enforces:
 * - Owner scoping on every query.
 * - Confirmed earnings ONLY reflect owner-recorded payouts on approved opportunities.
 * - Estimated / pending / pipeline rewards are strictly separated from confirmed earnings.
 * - Never stores platform passwords or API secrets.
 */
import {
  OPPORTUNITY_PLATFORM_DEFINITIONS,
  type NamibiaEligibilityStatus,
  type PlatformAdapterDefinition,
  type RegionScope,
} from "../integrations/opportunity-platforms.js";
import type { DifficultyLevel, RejectionRiskLevel } from "../ai/opportunity-ranking.js";

export type OpportunityAvailabilityStatus =
  | "available"
  | "reopened"
  | "filling"
  | "expiring"
  | "expired"
  | "unavailable";

export type OpportunityWorkflowState =
  | "discovered"
  | "saved"
  | "in_progress"
  | "submitted"
  | "approved"
  | "rejected"
  | "expired"
  | "dismissed";

export type OpportunityAlertType =
  | "new_high_paying"
  | "new_namibia"
  | "reopened"
  | "expiring_saved"
  | "availability_changed"
  | "monitor_error";

export interface PlatformAdapterView extends PlatformAdapterDefinition {
  enabled: boolean;
  namibia_status_override: string | null;
  owner_notes: string | null;
  last_checked_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
}

export interface MonitorSettingsRecord {
  owner_id: string;
  enabled: boolean;
  interval_minutes: number;
  min_reward_usd: number;
  min_hourly_usd: number;
  notify_namibia_only: boolean;
  notify_min_reward_usd: number;
  notify_high_paying: boolean;
  notify_expiring_saved: boolean;
  last_run_at: number | null;
  next_run_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
  consecutive_failures: number;
  last_sources_checked: number;
  last_discovered_count: number;
  updated_at: number;
}

export interface MonitorRunRecord {
  id: string;
  owner_id: string;
  trigger_source: "manual" | "cron";
  status: "ok" | "partial" | "error";
  sources_checked: number;
  fetched_count: number;
  new_count: number;
  updated_count: number;
  expired_count: number;
  alerts_created: number;
  error_summary: string | null;
  started_at: number;
  finished_at: number;
}

export interface DiscoveredOpportunityRecord {
  id: string;
  owner_id: string;
  platform_key: string;
  external_id: string | null;
  fingerprint: string;
  title: string;
  description: string;
  category: string;
  difficulty: DifficultyLevel;
  reward_usd: number | null;
  reward_raw_text: string | null;
  est_minutes_min: number | null;
  est_minutes_max: number | null;
  est_hourly_usd: number | null;
  is_reward_estimated: boolean;
  is_time_estimated: boolean;
  region_scope: RegionScope;
  countries: string[];
  namibia_eligibility: NamibiaEligibilityStatus;
  positions_available: number | null;
  availability_status: OpportunityAvailabilityStatus;
  source_url: string | null;
  proof_type: string;
  evidence_requirements: string[];
  rejection_risk: RejectionRiskLevel;
  risk_flags: string[];
  rank_score: number;
  rank_reasons: string[];
  is_duplicate: boolean;
  workflow_state: OpportunityWorkflowState;
  time_spent_minutes: number;
  confirmed_earning_usd: number;
  pending_reward_usd: number;
  owner_notes: string | null;
  first_seen_at: number;
  last_seen_at: number;
  expires_at: number | null;
  updated_at: number;
}

export interface OpportunityHistoryEvent {
  id: string;
  opportunity_id: string;
  event_type: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: number;
}

export interface OpportunityEvidenceRecord {
  id: string;
  opportunity_id: string;
  evidence_kind: "screenshot" | "url" | "text" | "image_reference" | "note";
  label: string;
  reference_value: string | null;
  source_attribution: string | null;
  owner_verified: boolean;
  created_at: number;
}

export interface OpportunityNotificationRecord {
  id: string;
  opportunity_id: string | null;
  dedupe_key: string;
  alert_type: OpportunityAlertType;
  title: string;
  body: string;
  severity: "info" | "important" | "warning";
  is_read: boolean;
  created_at: number;
}

export interface PlatformPerformanceSummary {
  platform_key: string;
  display_name: string;
  total_listed: number;
  available_count: number;
  approved_count: number;
  rejected_count: number;
  confirmed_earnings_usd: number;
  pending_rewards_usd: number;
  time_spent_minutes: number;
}

export interface EarningsDashboardSummary {
  total_available: number;
  new_last_24h: number;
  highest_paying_usd: number | null;
  international_count: number;
  namibia_eligible_count: number;
  saved_count: number;
  in_progress_count: number;
  submitted_pending_count: number;
  approved_count: number;
  rejected_count: number;
  expired_count: number;
  // STRICT separation: confirmed vs pending vs estimated pipeline
  confirmed_earnings_usd: number;
  pending_rewards_usd: number;
  estimated_pipeline_rewards_usd: number;
  total_time_spent_minutes: number;
  realized_usd_per_hour: number | null;
  unread_alerts_count: number;
  platform_performance: PlatformPerformanceSummary[];
  currency_note: string;
}

function safeParseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

function safeParseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function roundUsd(val: number): number {
  return Math.round(val * 100) / 100;
}

interface RawOpportunityRow {
  id: string;
  owner_id: string;
  platform_key: string;
  external_id: string | null;
  fingerprint: string;
  title: string;
  description: string;
  category: string;
  difficulty: DifficultyLevel;
  reward_usd: number | null;
  reward_raw_text: string | null;
  est_minutes_min: number | null;
  est_minutes_max: number | null;
  est_hourly_usd: number | null;
  is_reward_estimated: number;
  is_time_estimated: number;
  region_scope: RegionScope;
  countries_json: string;
  namibia_eligibility: NamibiaEligibilityStatus;
  positions_available: number | null;
  availability_status: OpportunityAvailabilityStatus;
  source_url: string | null;
  proof_type: string;
  evidence_requirements_json: string;
  rejection_risk: RejectionRiskLevel;
  risk_flags_json: string;
  rank_score: number;
  rank_reasons_json: string;
  is_duplicate: number;
  workflow_state: OpportunityWorkflowState;
  time_spent_minutes: number;
  confirmed_earning_usd: number;
  pending_reward_usd: number;
  owner_notes: string | null;
  first_seen_at: number;
  last_seen_at: number;
  expires_at: number | null;
  updated_at: number;
}

function mapOpportunityRow(row: RawOpportunityRow): DiscoveredOpportunityRecord {
  return {
    id: row.id,
    owner_id: row.owner_id,
    platform_key: row.platform_key,
    external_id: row.external_id,
    fingerprint: row.fingerprint,
    title: row.title,
    description: row.description,
    category: row.category,
    difficulty: row.difficulty,
    reward_usd: row.reward_usd,
    reward_raw_text: row.reward_raw_text,
    est_minutes_min: row.est_minutes_min,
    est_minutes_max: row.est_minutes_max,
    est_hourly_usd: row.est_hourly_usd,
    is_reward_estimated: row.is_reward_estimated === 1,
    is_time_estimated: row.is_time_estimated === 1,
    region_scope: row.region_scope,
    countries: safeParseJsonArray(row.countries_json),
    namibia_eligibility: row.namibia_eligibility,
    positions_available: row.positions_available,
    availability_status: row.availability_status,
    source_url: row.source_url,
    proof_type: row.proof_type,
    evidence_requirements: safeParseJsonArray(row.evidence_requirements_json),
    rejection_risk: row.rejection_risk,
    risk_flags: safeParseJsonArray(row.risk_flags_json),
    rank_score: Number(row.rank_score ?? 0),
    rank_reasons: safeParseJsonArray(row.rank_reasons_json),
    is_duplicate: row.is_duplicate === 1,
    workflow_state: row.workflow_state,
    time_spent_minutes: Number(row.time_spent_minutes ?? 0),
    confirmed_earning_usd: roundUsd(Number(row.confirmed_earning_usd ?? 0)),
    pending_reward_usd: roundUsd(Number(row.pending_reward_usd ?? 0)),
    owner_notes: row.owner_notes,
    first_seen_at: row.first_seen_at,
    last_seen_at: row.last_seen_at,
    expires_at: row.expires_at,
    updated_at: row.updated_at,
  };
}

export async function listPlatformAdapters(
  db: D1Database,
  ownerId: string
): Promise<PlatformAdapterView[]> {
  const res = await db
    .prepare("SELECT * FROM platform_adapters_config WHERE owner_id = ?")
    .bind(ownerId)
    .all<{
      platform_key: string;
      enabled: number;
      namibia_status_override: string | null;
      owner_notes: string | null;
      last_checked_at: number | null;
      last_success_at: number | null;
      last_error: string | null;
    }>();

  const map = new Map(res.results.map((r) => [r.platform_key, r]));
  return OPPORTUNITY_PLATFORM_DEFINITIONS.map((def) => {
    const cfg = map.get(def.platform_key);
    return {
      ...def,
      enabled: cfg ? cfg.enabled === 1 : def.default_enabled,
      namibia_status_override: cfg?.namibia_status_override ?? null,
      owner_notes: cfg?.owner_notes ?? null,
      last_checked_at: cfg?.last_checked_at ?? null,
      last_success_at: cfg?.last_success_at ?? null,
      last_error: cfg?.last_error ?? null,
    };
  });
}

export async function upsertPlatformAdapterConfig(
  db: D1Database,
  ownerId: string,
  platformKey: string,
  patch: {
    enabled?: boolean;
    namibia_status_override?: string | null;
    owner_notes?: string | null;
    last_checked_at?: number | null;
    last_success_at?: number | null;
    last_error?: string | null;
  },
  now = Date.now()
): Promise<void> {
  const def = OPPORTUNITY_PLATFORM_DEFINITIONS.find((d) => d.platform_key === platformKey);
  if (!def) throw new Error("UNKNOWN_PLATFORM");

  const existing = await db
    .prepare(
      "SELECT * FROM platform_adapters_config WHERE owner_id = ? AND platform_key = ? LIMIT 1"
    )
    .bind(ownerId, platformKey)
    .first<{
      enabled: number;
      namibia_status_override: string | null;
      owner_notes: string | null;
      last_checked_at: number | null;
      last_success_at: number | null;
      last_error: string | null;
    }>();

  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing ? existing.enabled : def.default_enabled ? 1 : 0;
  const override =
    patch.namibia_status_override !== undefined
      ? patch.namibia_status_override?.trim().slice(0, 40) || null
      : existing?.namibia_status_override ?? null;
  const notes =
    patch.owner_notes !== undefined
      ? patch.owner_notes?.trim().slice(0, 500) || null
      : existing?.owner_notes ?? null;
  const lastChecked = patch.last_checked_at !== undefined ? patch.last_checked_at : existing?.last_checked_at ?? null;
  const lastSuccess = patch.last_success_at !== undefined ? patch.last_success_at : existing?.last_success_at ?? null;
  const lastError = patch.last_error !== undefined ? patch.last_error?.slice(0, 400) || null : existing?.last_error ?? null;

  await db
    .prepare(
      `INSERT INTO platform_adapters_config (
         owner_id, platform_key, enabled, namibia_status_override, owner_notes,
         last_checked_at, last_success_at, last_error, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, platform_key) DO UPDATE SET
         enabled = excluded.enabled,
         namibia_status_override = excluded.namibia_status_override,
         owner_notes = excluded.owner_notes,
         last_checked_at = excluded.last_checked_at,
         last_success_at = excluded.last_success_at,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    )
    .bind(ownerId, platformKey, enabled, override, notes, lastChecked, lastSuccess, lastError, now)
    .run();
}

export async function getMonitorSettings(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<MonitorSettingsRecord> {
  const row = await db
    .prepare("SELECT * FROM opportunity_monitor_settings WHERE owner_id = ? LIMIT 1")
    .bind(ownerId)
    .first<{
      owner_id: string;
      enabled: number;
      interval_minutes: number;
      min_reward_usd: number;
      min_hourly_usd: number;
      notify_namibia_only: number;
      notify_min_reward_usd: number;
      notify_high_paying: number;
      notify_expiring_saved: number;
      last_run_at: number | null;
      next_run_at: number | null;
      last_success_at: number | null;
      last_error: string | null;
      consecutive_failures: number;
      last_sources_checked: number;
      last_discovered_count: number;
      updated_at: number;
    }>();

  if (!row) {
    return {
      owner_id: ownerId,
      enabled: true,
      interval_minutes: 60,
      min_reward_usd: 0,
      min_hourly_usd: 0.5,
      notify_namibia_only: false,
      notify_min_reward_usd: 1.0,
      notify_high_paying: true,
      notify_expiring_saved: true,
      last_run_at: null,
      next_run_at: now,
      last_success_at: null,
      last_error: null,
      consecutive_failures: 0,
      last_sources_checked: 0,
      last_discovered_count: 0,
      updated_at: now,
    };
  }

  return {
    owner_id: row.owner_id,
    enabled: row.enabled === 1,
    interval_minutes: row.interval_minutes,
    min_reward_usd: Number(row.min_reward_usd ?? 0),
    min_hourly_usd: Number(row.min_hourly_usd ?? 0.5),
    notify_namibia_only: row.notify_namibia_only === 1,
    notify_min_reward_usd: Number(row.notify_min_reward_usd ?? 1.0),
    notify_high_paying: row.notify_high_paying === 1,
    notify_expiring_saved: row.notify_expiring_saved === 1,
    last_run_at: row.last_run_at,
    next_run_at: row.next_run_at,
    last_success_at: row.last_success_at,
    last_error: row.last_error,
    consecutive_failures: Number(row.consecutive_failures ?? 0),
    last_sources_checked: Number(row.last_sources_checked ?? 0),
    last_discovered_count: Number(row.last_discovered_count ?? 0),
    updated_at: row.updated_at,
  };
}

export async function updateMonitorSettings(
  db: D1Database,
  ownerId: string,
  patch: Partial<{
    enabled: boolean;
    interval_minutes: number;
    min_reward_usd: number;
    min_hourly_usd: number;
    notify_namibia_only: boolean;
    notify_min_reward_usd: number;
    notify_high_paying: boolean;
    notify_expiring_saved: boolean;
    last_run_at: number | null;
    next_run_at: number | null;
    last_success_at: number | null;
    last_error: string | null;
    consecutive_failures: number;
    last_sources_checked: number;
    last_discovered_count: number;
  }>,
  now = Date.now()
): Promise<MonitorSettingsRecord> {
  const cur = await getMonitorSettings(db, ownerId, now);
  const next: MonitorSettingsRecord = {
    ...cur,
    enabled: patch.enabled ?? cur.enabled,
    interval_minutes:
      patch.interval_minutes !== undefined
        ? Math.min(1440, Math.max(15, Math.round(patch.interval_minutes)))
        : cur.interval_minutes,
    min_reward_usd:
      patch.min_reward_usd !== undefined
        ? Math.max(0, roundUsd(patch.min_reward_usd))
        : cur.min_reward_usd,
    min_hourly_usd:
      patch.min_hourly_usd !== undefined
        ? Math.max(0, roundUsd(patch.min_hourly_usd))
        : cur.min_hourly_usd,
    notify_namibia_only: patch.notify_namibia_only ?? cur.notify_namibia_only,
    notify_min_reward_usd:
      patch.notify_min_reward_usd !== undefined
        ? Math.max(0, roundUsd(patch.notify_min_reward_usd))
        : cur.notify_min_reward_usd,
    notify_high_paying: patch.notify_high_paying ?? cur.notify_high_paying,
    notify_expiring_saved: patch.notify_expiring_saved ?? cur.notify_expiring_saved,
    last_run_at: patch.last_run_at !== undefined ? patch.last_run_at : cur.last_run_at,
    next_run_at: patch.next_run_at !== undefined ? patch.next_run_at : cur.next_run_at,
    last_success_at: patch.last_success_at !== undefined ? patch.last_success_at : cur.last_success_at,
    last_error: patch.last_error !== undefined ? patch.last_error : cur.last_error,
    consecutive_failures:
      patch.consecutive_failures !== undefined ? patch.consecutive_failures : cur.consecutive_failures,
    last_sources_checked:
      patch.last_sources_checked !== undefined ? patch.last_sources_checked : cur.last_sources_checked,
    last_discovered_count:
      patch.last_discovered_count !== undefined ? patch.last_discovered_count : cur.last_discovered_count,
    updated_at: now,
  };

  await db
    .prepare(
      `INSERT INTO opportunity_monitor_settings (
         owner_id, enabled, interval_minutes, min_reward_usd, min_hourly_usd,
         notify_namibia_only, notify_min_reward_usd, notify_high_paying, notify_expiring_saved,
         last_run_at, next_run_at, last_success_at, last_error, consecutive_failures,
         last_sources_checked, last_discovered_count, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET
         enabled = excluded.enabled,
         interval_minutes = excluded.interval_minutes,
         min_reward_usd = excluded.min_reward_usd,
         min_hourly_usd = excluded.min_hourly_usd,
         notify_namibia_only = excluded.notify_namibia_only,
         notify_min_reward_usd = excluded.notify_min_reward_usd,
         notify_high_paying = excluded.notify_high_paying,
         notify_expiring_saved = excluded.notify_expiring_saved,
         last_run_at = excluded.last_run_at,
         next_run_at = excluded.next_run_at,
         last_success_at = excluded.last_success_at,
         last_error = excluded.last_error,
         consecutive_failures = excluded.consecutive_failures,
         last_sources_checked = excluded.last_sources_checked,
         last_discovered_count = excluded.last_discovered_count,
         updated_at = excluded.updated_at`
    )
    .bind(
      ownerId,
      next.enabled ? 1 : 0,
      next.interval_minutes,
      next.min_reward_usd,
      next.min_hourly_usd,
      next.notify_namibia_only ? 1 : 0,
      next.notify_min_reward_usd,
      next.notify_high_paying ? 1 : 0,
      next.notify_expiring_saved ? 1 : 0,
      next.last_run_at,
      next.next_run_at,
      next.last_success_at,
      next.last_error?.slice(0, 500) ?? null,
      next.consecutive_failures,
      next.last_sources_checked,
      next.last_discovered_count,
      now
    )
    .run();

  return next;
}

export async function recordMonitorRun(
  db: D1Database,
  run: Omit<MonitorRunRecord, "id">
): Promise<MonitorRunRecord> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO opportunity_monitor_runs (
         id, owner_id, trigger_source, status, sources_checked, fetched_count,
         new_count, updated_count, expired_count, alerts_created, error_summary,
         started_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      run.owner_id,
      run.trigger_source,
      run.status,
      run.sources_checked,
      run.fetched_count,
      run.new_count,
      run.updated_count,
      run.expired_count,
      run.alerts_created,
      run.error_summary?.slice(0, 800) ?? null,
      run.started_at,
      run.finished_at
    )
    .run();
  return { id, ...run };
}

export async function listMonitorRuns(
  db: D1Database,
  ownerId: string,
  limit = 15
): Promise<MonitorRunRecord[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT * FROM opportunity_monitor_runs
       WHERE owner_id = ?
       ORDER BY started_at DESC
       LIMIT ?`
    )
    .bind(ownerId, safeLimit)
    .all<MonitorRunRecord>();
  return res.results;
}

export async function appendOpportunityEvent(
  db: D1Database,
  params: {
    ownerId: string;
    opportunityId: string;
    eventType: string;
    summary: string;
    details?: Record<string, unknown>;
    now?: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO opportunity_history_events (
         id, owner_id, opportunity_id, event_type, summary, details_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.opportunityId,
      params.eventType,
      params.summary.slice(0, 300),
      JSON.stringify(params.details ?? {}),
      params.now ?? Date.now()
    )
    .run();
}

export async function upsertDiscoveredOpportunity(
  db: D1Database,
  ownerId: string,
  input: {
    platform_key: string;
    external_id: string | null;
    fingerprint: string;
    title: string;
    description: string;
    category: string;
    difficulty: DifficultyLevel;
    reward_usd: number | null;
    reward_raw_text: string | null;
    est_minutes_min: number | null;
    est_minutes_max: number | null;
    est_hourly_usd: number | null;
    is_reward_estimated: boolean;
    is_time_estimated: boolean;
    region_scope: RegionScope;
    countries: string[];
    namibia_eligibility: NamibiaEligibilityStatus;
    positions_available: number | null;
    availability_status: OpportunityAvailabilityStatus;
    source_url: string | null;
    proof_type: string;
    evidence_requirements: string[];
    rejection_risk: RejectionRiskLevel;
    risk_flags: string[];
    rank_score: number;
    rank_reasons: string[];
    is_duplicate: boolean;
    expires_at: number | null;
  },
  now = Date.now()
): Promise<{
  record: DiscoveredOpportunityRecord;
  outcome: "inserted" | "updated" | "reopened" | "reward_changed" | "unchanged";
}> {
  const existing = await db
    .prepare(
      "SELECT * FROM discovered_opportunities WHERE owner_id = ? AND fingerprint = ? LIMIT 1"
    )
    .bind(ownerId, input.fingerprint)
    .first<RawOpportunityRow>();

  if (!existing) {
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO discovered_opportunities (
           id, owner_id, platform_key, external_id, fingerprint, title, description, category,
           difficulty, reward_usd, reward_raw_text, est_minutes_min, est_minutes_max,
           est_hourly_usd, is_reward_estimated, is_time_estimated, region_scope, countries_json,
           namibia_eligibility, positions_available, availability_status, source_url, proof_type,
           evidence_requirements_json, rejection_risk, risk_flags_json, rank_score, rank_reasons_json,
           is_duplicate, workflow_state, time_spent_minutes, confirmed_earning_usd,
           pending_reward_usd, owner_notes, first_seen_at, last_seen_at, expires_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', 0, 0, 0, NULL, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        input.platform_key,
        input.external_id,
        input.fingerprint,
        input.title.slice(0, 200),
        input.description.slice(0, 2500),
        input.category,
        input.difficulty,
        input.reward_usd,
        input.reward_raw_text,
        input.est_minutes_min,
        input.est_minutes_max,
        input.est_hourly_usd,
        input.is_reward_estimated ? 1 : 0,
        input.is_time_estimated ? 1 : 0,
        input.region_scope,
        JSON.stringify(input.countries),
        input.namibia_eligibility,
        input.positions_available,
        input.availability_status,
        input.source_url,
        input.proof_type,
        JSON.stringify(input.evidence_requirements),
        input.rejection_risk,
        JSON.stringify(input.risk_flags),
        input.rank_score,
        JSON.stringify(input.rank_reasons),
        input.is_duplicate ? 1 : 0,
        now,
        now,
        input.expires_at,
        now
      )
      .run();

    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: id,
      eventType: "discovered",
      summary: `Discovered on ${input.platform_key} (rank ${input.rank_score}).`,
      details: { reward_usd: input.reward_usd, namibia_eligibility: input.namibia_eligibility },
      now,
    });

    const created = await getOpportunityById(db, ownerId, id);
    if (!created) throw new Error("Failed to read inserted opportunity.");
    return { record: created, outcome: "inserted" };
  }

  let nextAvailability: OpportunityAvailabilityStatus = input.availability_status;
  let outcome: "updated" | "reopened" | "reward_changed" | "unchanged" = "unchanged";

  if (
    (existing.availability_status === "expired" || existing.availability_status === "unavailable") &&
    input.availability_status === "available"
  ) {
    nextAvailability = "reopened";
    outcome = "reopened";
  } else if (
    existing.positions_available !== null &&
    input.positions_available !== null &&
    input.positions_available < existing.positions_available &&
    input.positions_available <= 10
  ) {
    nextAvailability = "filling";
    outcome = "updated";
  } else if (existing.reward_usd !== input.reward_usd) {
    outcome = "reward_changed";
  } else if (
    existing.availability_status !== input.availability_status ||
    existing.rank_score !== input.rank_score ||
    existing.title !== input.title
  ) {
    outcome = "updated";
  }

  await db
    .prepare(
      `UPDATE discovered_opportunities
       SET title = ?, description = ?, category = ?, difficulty = ?,
           reward_usd = ?, reward_raw_text = ?, est_minutes_min = ?, est_minutes_max = ?,
           est_hourly_usd = ?, is_reward_estimated = ?, is_time_estimated = ?,
           region_scope = ?, countries_json = ?, namibia_eligibility = ?,
           positions_available = ?, availability_status = ?, source_url = ?,
           evidence_requirements_json = ?, rejection_risk = ?, risk_flags_json = ?,
           rank_score = ?, rank_reasons_json = ?, is_duplicate = ?,
           last_seen_at = ?, expires_at = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      input.title.slice(0, 200),
      input.description.slice(0, 2500),
      input.category,
      input.difficulty,
      input.reward_usd,
      input.reward_raw_text,
      input.est_minutes_min,
      input.est_minutes_max,
      input.est_hourly_usd,
      input.is_reward_estimated ? 1 : 0,
      input.is_time_estimated ? 1 : 0,
      input.region_scope,
      JSON.stringify(input.countries),
      input.namibia_eligibility,
      input.positions_available,
      nextAvailability,
      input.source_url,
      JSON.stringify(input.evidence_requirements),
      input.rejection_risk,
      JSON.stringify(input.risk_flags),
      input.rank_score,
      JSON.stringify(input.rank_reasons),
      input.is_duplicate ? 1 : 0,
      now,
      input.expires_at,
      now,
      existing.id,
      ownerId
    )
    .run();

  if (outcome === "reopened") {
    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: existing.id,
      eventType: "reopened",
      summary: "Previously expired/unavailable listing reopened.",
      now,
    });
  } else if (outcome === "reward_changed") {
    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: existing.id,
      eventType: "reward_changed",
      summary: `Reward changed from ${existing.reward_usd ?? "none"} to ${input.reward_usd ?? "none"}.`,
      details: { previous: existing.reward_usd, current: input.reward_usd },
      now,
    });
  } else if (nextAvailability === "filling" && existing.availability_status !== "filling") {
    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: existing.id,
      eventType: "filling",
      summary: `Slots filling (${input.positions_available} remaining).`,
      now,
    });
  }

  const updated = await getOpportunityById(db, ownerId, existing.id);
  if (!updated) throw new Error("Failed to read updated opportunity.");
  return { record: updated, outcome };
}

export async function getOpportunityById(
  db: D1Database,
  ownerId: string,
  id: string
): Promise<DiscoveredOpportunityRecord | null> {
  const row = await db
    .prepare("SELECT * FROM discovered_opportunities WHERE id = ? AND owner_id = ? LIMIT 1")
    .bind(id, ownerId)
    .first<RawOpportunityRow>();
  return row ? mapOpportunityRow(row) : null;
}

export async function listOpportunities(
  db: D1Database,
  ownerId: string,
  filters: {
    platform?: string;
    eligibility?: string;
    category?: string;
    state?: string;
    region?: string;
    q?: string;
    sort?: "rank" | "reward" | "hourly" | "newest" | "expiring";
    minReward?: number;
    minHourly?: number;
    includeExpired?: boolean;
    limit?: number;
  } = {}
): Promise<DiscoveredOpportunityRecord[]> {
  const clauses: string[] = ["owner_id = ?"];
  const binds: unknown[] = [ownerId];

  if (filters.platform) {
    clauses.push("platform_key = ?");
    binds.push(filters.platform.trim().toLowerCase());
  }
  if (filters.eligibility) {
    if (filters.eligibility === "namibia_ready") {
      clauses.push("namibia_eligibility IN ('eligible', 'likely_international')");
    } else {
      clauses.push("namibia_eligibility = ?");
      binds.push(filters.eligibility);
    }
  }
  if (filters.category) {
    clauses.push("category = ?");
    binds.push(filters.category);
  }
  if (filters.state) {
    clauses.push("workflow_state = ?");
    binds.push(filters.state);
  } else if (!filters.includeExpired) {
    clauses.push("workflow_state != 'dismissed'");
  }
  if (filters.region) {
    clauses.push("region_scope = ?");
    binds.push(filters.region);
  }
  if (!filters.includeExpired && !filters.state) {
    clauses.push("availability_status != 'expired'");
  }
  if (filters.minReward !== undefined && filters.minReward > 0) {
    clauses.push("reward_usd IS NOT NULL AND reward_usd >= ?");
    binds.push(filters.minReward);
  }
  if (filters.minHourly !== undefined && filters.minHourly > 0) {
    clauses.push("est_hourly_usd IS NOT NULL AND est_hourly_usd >= ?");
    binds.push(filters.minHourly);
  }
  if (filters.q && filters.q.trim()) {
    clauses.push("(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(platform_key) LIKE ?)");
    const like = `%${filters.q.trim().toLowerCase()}%`;
    binds.push(like, like, like);
  }

  let orderBy = "rank_score DESC, updated_at DESC";
  switch (filters.sort) {
    case "reward":
      orderBy = "COALESCE(reward_usd, -1) DESC, rank_score DESC";
      break;
    case "hourly":
      orderBy = "COALESCE(est_hourly_usd, -1) DESC, rank_score DESC";
      break;
    case "newest":
      orderBy = "first_seen_at DESC, rank_score DESC";
      break;
    case "expiring":
      orderBy = "CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END, expires_at ASC, rank_score DESC";
      break;
  }

  const limit = Math.min(200, Math.max(1, filters.limit ?? 80));
  binds.push(limit);

  const res = await db
    .prepare(
      `SELECT * FROM discovered_opportunities
       WHERE ${clauses.join(" AND ")}
       ORDER BY ${orderBy}
       LIMIT ?`
    )
    .bind(...binds)
    .all<RawOpportunityRow>();
  return res.results.map(mapOpportunityRow);
}

export async function updateOpportunityWorkflow(
  db: D1Database,
  ownerId: string,
  id: string,
  patch: {
    workflow_state?: OpportunityWorkflowState;
    time_spent_minutes?: number;
    confirmed_earning_usd?: number;
    pending_reward_usd?: number;
    owner_notes?: string | null;
    namibia_eligibility?: NamibiaEligibilityStatus;
  },
  now = Date.now()
): Promise<DiscoveredOpportunityRecord | null> {
  const existing = await getOpportunityById(db, ownerId, id);
  if (!existing) return null;

  const nextState = patch.workflow_state ?? existing.workflow_state;
  const nextTime =
    patch.time_spent_minutes !== undefined
      ? Math.max(0, Math.round(patch.time_spent_minutes))
      : existing.time_spent_minutes;

  // STRICT rule: confirmed earnings are only kept non-zero on approved records.
  let nextConfirmed =
    patch.confirmed_earning_usd !== undefined
      ? Math.max(0, roundUsd(patch.confirmed_earning_usd))
      : existing.confirmed_earning_usd;
  let nextPending =
    patch.pending_reward_usd !== undefined
      ? Math.max(0, roundUsd(patch.pending_reward_usd))
      : existing.pending_reward_usd;

  if (nextState === "approved" && patch.confirmed_earning_usd === undefined && nextConfirmed === 0) {
    if (nextPending > 0) {
      nextConfirmed = nextPending;
      nextPending = 0;
    } else if (existing.reward_usd !== null && existing.reward_usd > 0) {
      nextConfirmed = existing.reward_usd;
    }
  }
  if (nextState === "submitted" && patch.pending_reward_usd === undefined && nextPending === 0) {
    nextPending = existing.reward_usd ?? 0;
  }
  if (nextState === "rejected") {
    nextPending = 0;
    if (patch.confirmed_earning_usd === undefined) nextConfirmed = 0;
  }
  if (nextState !== "approved" && patch.confirmed_earning_usd !== undefined && patch.confirmed_earning_usd > 0) {
    throw new Error("CONFIRMED_EARNING_REQUIRES_APPROVED_STATE");
  }

  const nextNotes =
    patch.owner_notes !== undefined ? patch.owner_notes?.slice(0, 2000) || null : existing.owner_notes;
  const nextEligibility = patch.namibia_eligibility ?? existing.namibia_eligibility;

  await db
    .prepare(
      `UPDATE discovered_opportunities
       SET workflow_state = ?, time_spent_minutes = ?, confirmed_earning_usd = ?,
           pending_reward_usd = ?, owner_notes = ?, namibia_eligibility = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      nextState,
      nextTime,
      nextConfirmed,
      nextPending,
      nextNotes,
      nextEligibility,
      now,
      id,
      ownerId
    )
    .run();

  if (nextState !== existing.workflow_state) {
    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: id,
      eventType: "state_changed",
      summary: `State changed from ${existing.workflow_state} to ${nextState}.`,
      details: { previous: existing.workflow_state, current: nextState },
      now,
    });
  }
  if (nextConfirmed !== existing.confirmed_earning_usd) {
    await appendOpportunityEvent(db, {
      ownerId,
      opportunityId: id,
      eventType: "earning_recorded",
      summary: `Confirmed earning updated to $${nextConfirmed.toFixed(2)}.`,
      details: { previous: existing.confirmed_earning_usd, current: nextConfirmed },
      now,
    });
  }

  return getOpportunityById(db, ownerId, id);
}

export async function listOpportunityHistory(
  db: D1Database,
  ownerId: string,
  opportunityId: string
): Promise<OpportunityHistoryEvent[]> {
  const res = await db
    .prepare(
      `SELECT id, opportunity_id, event_type, summary, details_json, created_at
       FROM opportunity_history_events
       WHERE owner_id = ? AND opportunity_id = ?
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .bind(ownerId, opportunityId)
    .all<{
      id: string;
      opportunity_id: string;
      event_type: string;
      summary: string;
      details_json: string;
      created_at: number;
    }>();
  return res.results.map((r) => ({
    id: r.id,
    opportunity_id: r.opportunity_id,
    event_type: r.event_type,
    summary: r.summary,
    details: safeParseJsonObject(r.details_json),
    created_at: r.created_at,
  }));
}

export async function listOpportunityEvidence(
  db: D1Database,
  ownerId: string,
  opportunityId: string
): Promise<OpportunityEvidenceRecord[]> {
  const res = await db
    .prepare(
      `SELECT * FROM opportunity_evidence
       WHERE owner_id = ? AND opportunity_id = ?
       ORDER BY created_at DESC
       LIMIT 40`
    )
    .bind(ownerId, opportunityId)
    .all<{
      id: string;
      opportunity_id: string;
      evidence_kind: OpportunityEvidenceRecord["evidence_kind"];
      label: string;
      reference_value: string | null;
      source_attribution: string | null;
      owner_verified: number;
      created_at: number;
    }>();
  return res.results.map((r) => ({
    id: r.id,
    opportunity_id: r.opportunity_id,
    evidence_kind: r.evidence_kind,
    label: r.label,
    reference_value: r.reference_value,
    source_attribution: r.source_attribution,
    owner_verified: r.owner_verified === 1,
    created_at: r.created_at,
  }));
}

export async function addOpportunityEvidence(
  db: D1Database,
  ownerId: string,
  opportunityId: string,
  input: {
    evidence_kind: OpportunityEvidenceRecord["evidence_kind"];
    label: string;
    reference_value?: string | null;
    source_attribution?: string | null;
    owner_verified?: boolean;
  },
  now = Date.now()
): Promise<OpportunityEvidenceRecord> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO opportunity_evidence (
         id, owner_id, opportunity_id, evidence_kind, label, reference_value,
         source_attribution, owner_verified, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      ownerId,
      opportunityId,
      input.evidence_kind,
      input.label.trim().slice(0, 160),
      input.reference_value?.trim().slice(0, 600) || null,
      input.source_attribution?.trim().slice(0, 240) || null,
      input.owner_verified ? 1 : 0,
      now
    )
    .run();

  await appendOpportunityEvent(db, {
    ownerId,
    opportunityId,
    eventType: "evidence_added",
    summary: `Evidence metadata added: ${input.label.trim().slice(0, 120)}`,
    now,
  });

  return {
    id,
    opportunity_id: opportunityId,
    evidence_kind: input.evidence_kind,
    label: input.label.trim().slice(0, 160),
    reference_value: input.reference_value?.trim().slice(0, 600) || null,
    source_attribution: input.source_attribution?.trim().slice(0, 240) || null,
    owner_verified: Boolean(input.owner_verified),
    created_at: now,
  };
}

export async function createOpportunityNotification(
  db: D1Database,
  params: {
    ownerId: string;
    opportunityId?: string | null;
    dedupeKey: string;
    alertType: OpportunityAlertType;
    title: string;
    body: string;
    severity?: "info" | "important" | "warning";
    now?: number;
  }
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO opportunity_notifications (
         id, owner_id, opportunity_id, dedupe_key, alert_type, title, body, severity, is_read, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.opportunityId ?? null,
      params.dedupeKey.slice(0, 180),
      params.alertType,
      params.title.slice(0, 160),
      params.body.slice(0, 500),
      params.severity ?? "info",
      params.now ?? Date.now()
    )
    .run();
  return Number(res.meta.changes ?? 0) > 0;
}

export async function listOpportunityNotifications(
  db: D1Database,
  ownerId: string,
  options?: { unreadOnly?: boolean; limit?: number }
): Promise<OpportunityNotificationRecord[]> {
  const limit = Math.min(100, Math.max(1, options?.limit ?? 40));
  const where = options?.unreadOnly ? "owner_id = ? AND is_read = 0" : "owner_id = ?";
  const res = await db
    .prepare(
      `SELECT id, opportunity_id, dedupe_key, alert_type, title, body, severity, is_read, created_at
       FROM opportunity_notifications
       WHERE ${where}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, limit)
    .all<{
      id: string;
      opportunity_id: string | null;
      dedupe_key: string;
      alert_type: OpportunityAlertType;
      title: string;
      body: string;
      severity: "info" | "important" | "warning";
      is_read: number;
      created_at: number;
    }>();
  return res.results.map((r) => ({
    ...r,
    is_read: r.is_read === 1,
  }));
}

export async function markNotificationRead(
  db: D1Database,
  ownerId: string,
  notificationId: string
): Promise<boolean> {
  const res = await db
    .prepare("UPDATE opportunity_notifications SET is_read = 1 WHERE id = ? AND owner_id = ?")
    .bind(notificationId, ownerId)
    .run();
  return Number(res.meta.changes ?? 0) > 0;
}

export async function markAllNotificationsRead(
  db: D1Database,
  ownerId: string
): Promise<number> {
  const res = await db
    .prepare("UPDATE opportunity_notifications SET is_read = 1 WHERE owner_id = ? AND is_read = 0")
    .bind(ownerId)
    .run();
  return Number(res.meta.changes ?? 0);
}

export async function computeEarningsDashboard(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<EarningsDashboardSummary> {
  const all = await db
    .prepare("SELECT * FROM discovered_opportunities WHERE owner_id = ?")
    .bind(ownerId)
    .all<RawOpportunityRow>();
  const rows = all.results.map(mapOpportunityRow);
  const unreadRow = await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM opportunity_notifications WHERE owner_id = ? AND is_read = 0"
    )
    .bind(ownerId)
    .first<{ cnt: number }>();

  const dayAgo = now - 24 * 3600_000;
  let totalAvailable = 0;
  let newLast24h = 0;
  let highestPay: number | null = null;
  let internationalCount = 0;
  let namibiaCount = 0;
  let savedCount = 0;
  let inProgressCount = 0;
  let submittedPendingCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let expiredCount = 0;
  let confirmedTotal = 0;
  let pendingTotal = 0;
  let estimatedPipelineTotal = 0;
  let timeSpentTotal = 0;
  let approvedTimeSpent = 0;

  const platformMap = new Map<string, PlatformPerformanceSummary>();
  for (const def of OPPORTUNITY_PLATFORM_DEFINITIONS) {
    platformMap.set(def.platform_key, {
      platform_key: def.platform_key,
      display_name: def.display_name,
      total_listed: 0,
      available_count: 0,
      approved_count: 0,
      rejected_count: 0,
      confirmed_earnings_usd: 0,
      pending_rewards_usd: 0,
      time_spent_minutes: 0,
    });
  }

  for (const r of rows) {
    const isActiveListing =
      r.availability_status !== "expired" &&
      r.availability_status !== "unavailable" &&
      r.workflow_state !== "dismissed";

    if (isActiveListing) {
      totalAvailable++;
      if (r.first_seen_at >= dayAgo) newLast24h++;
      if (r.reward_usd !== null && (highestPay === null || r.reward_usd > highestPay)) {
        highestPay = r.reward_usd;
      }
      if (r.region_scope === "worldwide" || r.region_scope === "international") {
        internationalCount++;
      }
      if (r.namibia_eligibility === "eligible" || r.namibia_eligibility === "likely_international") {
        namibiaCount++;
      }
    }

    switch (r.workflow_state) {
      case "saved":
        savedCount++;
        if (r.reward_usd !== null) estimatedPipelineTotal += r.reward_usd;
        break;
      case "in_progress":
        inProgressCount++;
        if (r.reward_usd !== null) estimatedPipelineTotal += r.reward_usd;
        break;
      case "submitted":
        submittedPendingCount++;
        pendingTotal += r.pending_reward_usd > 0 ? r.pending_reward_usd : (r.reward_usd ?? 0);
        break;
      case "approved":
        approvedCount++;
        confirmedTotal += r.confirmed_earning_usd;
        approvedTimeSpent += r.time_spent_minutes;
        break;
      case "rejected":
        rejectedCount++;
        break;
      case "expired":
        expiredCount++;
        break;
      default:
        break;
    }

    if (r.availability_status === "expired" && r.workflow_state !== "expired") {
      expiredCount++;
    }

    timeSpentTotal += r.time_spent_minutes;

    const bucket = platformMap.get(r.platform_key) ?? {
      platform_key: r.platform_key,
      display_name: r.platform_key,
      total_listed: 0,
      available_count: 0,
      approved_count: 0,
      rejected_count: 0,
      confirmed_earnings_usd: 0,
      pending_rewards_usd: 0,
      time_spent_minutes: 0,
    };
    bucket.total_listed++;
    if (isActiveListing) bucket.available_count++;
    if (r.workflow_state === "approved") {
      bucket.approved_count++;
      bucket.confirmed_earnings_usd = roundUsd(bucket.confirmed_earnings_usd + r.confirmed_earning_usd);
    }
    if (r.workflow_state === "submitted") {
      bucket.pending_rewards_usd = roundUsd(
        bucket.pending_rewards_usd + (r.pending_reward_usd > 0 ? r.pending_reward_usd : (r.reward_usd ?? 0))
      );
    }
    if (r.workflow_state === "rejected") bucket.rejected_count++;
    bucket.time_spent_minutes += r.time_spent_minutes;
    platformMap.set(r.platform_key, bucket);
  }

  const realizedHourly =
    approvedTimeSpent > 0 && confirmedTotal > 0
      ? roundUsd(confirmedTotal / (approvedTimeSpent / 60))
      : null;

  return {
    total_available: totalAvailable,
    new_last_24h: newLast24h,
    highest_paying_usd: highestPay !== null ? roundUsd(highestPay) : null,
    international_count: internationalCount,
    namibia_eligible_count: namibiaCount,
    saved_count: savedCount,
    in_progress_count: inProgressCount,
    submitted_pending_count: submittedPendingCount,
    approved_count: approvedCount,
    rejected_count: rejectedCount,
    expired_count: expiredCount,
    confirmed_earnings_usd: roundUsd(confirmedTotal),
    pending_rewards_usd: roundUsd(pendingTotal),
    estimated_pipeline_rewards_usd: roundUsd(estimatedPipelineTotal),
    total_time_spent_minutes: timeSpentTotal,
    realized_usd_per_hour: realizedHourly,
    unread_alerts_count: Number(unreadRow?.cnt ?? 0),
    platform_performance: Array.from(platformMap.values()).filter(
      (p) => p.total_listed > 0 || p.platform_key === "remotive" || p.platform_key === "arbeitnow" || p.platform_key === "microworker"
    ),
    currency_note:
      "Confirmed earnings reflect only owner-marked approved payouts. Pending and estimated pipeline values are shown separately and are never guaranteed.",
  };
}
