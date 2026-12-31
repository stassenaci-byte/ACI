/**
 * Continuous zero-cost opportunity monitoring runner.
 * Executed manually via API or automatically from Cloudflare Workers Cron Trigger (`scheduled()`).
 *
 * - Runs only enabled live public adapters (no scraping, no CAPTCHA bypass, no paid APIs).
 * - Tolerates partial adapter failures and tracks consecutive errors.
 * - Detects newly discovered, reopened, filling, reward-changed, and expiring saved listings.
 * - Emits deduplicated alerts respecting owner threshold preferences.
 */
import type { Env } from "../env.js";
import {
  computeOpportunityFingerprint,
  getOpportunityPlatformAdapter,
} from "../integrations/opportunity-platforms.js";
import { rankOpportunity } from "./opportunity-ranking.js";
import {
  createOpportunityNotification,
  getMonitorSettings,
  listPlatformAdapters,
  recordMonitorRun,
  updateMonitorSettings,
  upsertDiscoveredOpportunity,
  upsertPlatformAdapterConfig,
} from "../db/opportunities.js";

export interface MonitorCycleResult {
  skipped: boolean;
  skip_reason: string | null;
  status: "ok" | "partial" | "error";
  sources_checked: number;
  fetched_count: number;
  new_count: number;
  updated_count: number;
  expired_count: number;
  alerts_created: number;
  errors: string[];
  started_at: number;
  finished_at: number;
  next_run_at: number;
}

export async function runOpportunityMonitorCycle(
  env: Env,
  ownerId: string,
  options: {
    triggerSource: "manual" | "cron";
    force?: boolean;
    fetchImpl?: typeof fetch;
    now?: number;
  }
): Promise<MonitorCycleResult> {
  const startedAt = options.now ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const settings = await getMonitorSettings(env.DB, ownerId, startedAt);

  if (!options.force) {
    if (!settings.enabled) {
      return {
        skipped: true,
        skip_reason: "Opportunity monitoring is paused.",
        status: "ok",
        sources_checked: 0,
        fetched_count: 0,
        new_count: 0,
        updated_count: 0,
        expired_count: 0,
        alerts_created: 0,
        errors: [],
        started_at: startedAt,
        finished_at: startedAt,
        next_run_at: settings.next_run_at ?? startedAt + settings.interval_minutes * 60_000,
      };
    }
    if (settings.next_run_at !== null && startedAt < settings.next_run_at) {
      return {
        skipped: true,
        skip_reason: "Not due yet based on configured interval.",
        status: "ok",
        sources_checked: 0,
        fetched_count: 0,
        new_count: 0,
        updated_count: 0,
        expired_count: 0,
        alerts_created: 0,
        errors: [],
        started_at: startedAt,
        finished_at: startedAt,
        next_run_at: settings.next_run_at,
      };
    }
  }

  const adaptersView = await listPlatformAdapters(env.DB, ownerId);
  const liveAdapters = adaptersView.filter(
    (a) => a.enabled && a.access_mode === "live_public_api"
  );

  let sourcesChecked = 0;
  let fetchedCount = 0;
  let newCount = 0;
  let updatedCount = 0;
  let expiredCount = 0;
  let alertsCreated = 0;
  const errors: string[] = [];

  // Track titles seen in this batch for cross-platform duplicate detection
  const seenTitles = new Set<string>();

  // Fetch independent public feeds concurrently, but keep D1 writes ordered below.
  // This reduces discovery latency without introducing write races in owner-scoped
  // deduplication, notification creation, or per-platform health state.
  const adapterFetches = await Promise.all(
    liveAdapters.map(async (adapterView) => {
      const adapter = getOpportunityPlatformAdapter(adapterView.platform_key);
      if (!adapter?.fetchListings) return null;
      try {
        const result = await adapter.fetchListings(fetchImpl, 25);
        return { adapterView, result, error: null as string | null };
      } catch (err) {
        return {
          adapterView,
          result: null,
          error: err instanceof Error ? err.message : "Adapter fetch error",
        };
      }
    })
  );

  sourcesChecked = adapterFetches.filter((entry) => entry !== null).length;

  for (const fetched of adapterFetches) {
    if (!fetched) continue;
    const { adapterView, result, error } = fetched;
    if (error || !result) {
      const msg = error ?? "Adapter returned no result.";
      errors.push(`${adapterView.platform_key}: ${msg}`);
      await upsertPlatformAdapterConfig(
        env.DB,
        ownerId,
        adapterView.platform_key,
        { last_checked_at: startedAt, last_error: msg },
        startedAt
      );
      continue;
    }

    fetchedCount += result.items.length;

      for (const raw of result.items) {
        const fingerprint = await computeOpportunityFingerprint({
          platform_key: raw.platform_key,
          external_id: raw.external_id,
          source_url: raw.source_url,
          title: raw.title,
        });
        const normTitle = raw.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const isDuplicate = normTitle.length >= 12 && seenTitles.has(normTitle);
        seenTitles.add(normTitle);

        const ranked = rankOpportunity(
          {
            title: raw.title,
            description: raw.description,
            category: raw.category,
            reward_usd: raw.reward_usd,
            region_scope: raw.region_scope,
            namibia_eligibility: raw.namibia_eligibility,
            positions_available: raw.positions_available,
            availability_status: raw.availability_status,
            proof_type: raw.proof_type,
            expires_at: raw.expires_at,
            is_duplicate: isDuplicate,
            now: startedAt,
          },
          {
            min_reward_usd: settings.min_reward_usd,
            min_hourly_usd: settings.min_hourly_usd,
          }
        );

        const upserted = await upsertDiscoveredOpportunity(
          env.DB,
          ownerId,
          {
            platform_key: raw.platform_key,
            external_id: raw.external_id,
            fingerprint,
            title: raw.title,
            description: raw.description,
            category: raw.category,
            difficulty: ranked.difficulty,
            reward_usd: raw.reward_usd,
            reward_raw_text: raw.reward_raw_text,
            est_minutes_min: ranked.est_minutes_min,
            est_minutes_max: ranked.est_minutes_max,
            est_hourly_usd: ranked.est_hourly_usd,
            is_reward_estimated: raw.is_reward_estimated,
            is_time_estimated: ranked.is_time_estimated,
            region_scope: raw.region_scope,
            countries: raw.countries,
            namibia_eligibility: raw.namibia_eligibility,
            positions_available: raw.positions_available,
            availability_status: raw.availability_status,
            source_url: raw.source_url,
            proof_type: raw.proof_type,
            evidence_requirements: ranked.evidence_requirements,
            rejection_risk: ranked.rejection_risk,
            risk_flags: ranked.risk_flags,
            rank_score: ranked.rank_score,
            rank_reasons: ranked.rank_reasons,
            is_duplicate: isDuplicate,
            expires_at: raw.expires_at,
          },
          startedAt
        );

        if (upserted.outcome === "inserted") {
          newCount++;
          const isNamibiaReady =
            upserted.record.namibia_eligibility === "eligible" ||
            upserted.record.namibia_eligibility === "likely_international";
          const meetsThreshold =
            upserted.record.reward_usd !== null &&
            upserted.record.reward_usd >= settings.notify_min_reward_usd;

          if (
            settings.notify_high_paying &&
            meetsThreshold &&
            (!settings.notify_namibia_only || isNamibiaReady) &&
            ranked.rejection_risk !== "high"
          ) {
            const created = await createOpportunityNotification(env.DB, {
              ownerId,
              opportunityId: upserted.record.id,
              dedupeKey: `new_high_paying:${upserted.record.fingerprint}`,
              alertType: "new_high_paying",
              title: `New $${upserted.record.reward_usd!.toFixed(2)} listing (${raw.platform_key})`,
              body: `${upserted.record.title} • Rank ${ranked.rank_score}`,
              severity: "important",
              now: startedAt,
            });
            if (created) alertsCreated++;
          } else if (
            isNamibiaReady &&
            ranked.rank_score >= 65 &&
            ranked.rejection_risk !== "high" &&
            upserted.record.namibia_eligibility === "eligible"
          ) {
            const created = await createOpportunityNotification(env.DB, {
              ownerId,
              opportunityId: upserted.record.id,
              dedupeKey: `new_namibia:${upserted.record.fingerprint}`,
              alertType: "new_namibia",
              title: `Namibia-eligible opportunity found`,
              body: `${upserted.record.title} (${raw.platform_key})`,
              severity: "info",
              now: startedAt,
            });
            if (created) alertsCreated++;
          }
        } else if (upserted.outcome === "reopened") {
          updatedCount++;
          const created = await createOpportunityNotification(env.DB, {
            ownerId,
            opportunityId: upserted.record.id,
            dedupeKey: `reopened:${upserted.record.fingerprint}:${Math.floor(startedAt / 3600_000)}`,
            alertType: "reopened",
            title: `Opportunity reopened`,
            body: `${upserted.record.title} is available again.`,
            severity: "important",
            now: startedAt,
          });
          if (created) alertsCreated++;
        } else if (upserted.outcome === "updated" || upserted.outcome === "reward_changed") {
          updatedCount++;
        }
      }

      await upsertPlatformAdapterConfig(
        env.DB,
        ownerId,
        adapterView.platform_key,
        {
          last_checked_at: startedAt,
          last_success_at: startedAt,
          last_error: result.warning,
        },
        startedAt
      );
  }

  // Flag saved/in-progress listings expiring within 24 hours
  if (settings.notify_expiring_saved) {
    const expiringRes = await env.DB
      .prepare(
        `SELECT id, title, fingerprint, expires_at FROM discovered_opportunities
         WHERE owner_id = ?
           AND workflow_state IN ('saved', 'in_progress')
           AND expires_at IS NOT NULL
           AND expires_at > ?
           AND expires_at <= ?`
      )
      .bind(ownerId, startedAt, startedAt + 24 * 3600_000)
      .all<{ id: string; title: string; fingerprint: string; expires_at: number }>();

    for (const row of expiringRes.results) {
      const created = await createOpportunityNotification(env.DB, {
        ownerId,
        opportunityId: row.id,
        dedupeKey: `expiring:${row.fingerprint}:${Math.floor(row.expires_at / 86400_000)}`,
        alertType: "expiring_saved",
        title: "Saved opportunity expiring soon",
        body: `${row.title} expires within 24 hours.`,
        severity: "warning",
        now: startedAt,
      });
      if (created) alertsCreated++;
    }
  }

  // Mark listings whose explicit expires_at passed as expired
  const expUpdate = await env.DB
    .prepare(
      `UPDATE discovered_opportunities
       SET availability_status = 'expired', updated_at = ?
       WHERE owner_id = ?
         AND availability_status != 'expired'
         AND expires_at IS NOT NULL
         AND expires_at <= ?`
    )
    .bind(startedAt, ownerId, startedAt)
    .run();
  expiredCount = Number(expUpdate.meta.changes ?? 0);

  const finishedAt = Date.now();
  const status: "ok" | "partial" | "error" =
    errors.length === 0
      ? "ok"
      : errors.length < sourcesChecked
        ? "partial"
        : sourcesChecked === 0
          ? "ok"
          : "error";

  const errorSummary = errors.length > 0 ? errors.join(" | ").slice(0, 800) : null;
  const nextRunAt = startedAt + settings.interval_minutes * 60_000;

  if (status === "error" && settings.consecutive_failures >= 1) {
    const created = await createOpportunityNotification(env.DB, {
      ownerId,
      dedupeKey: `monitor_error:${Math.floor(startedAt / 3600_000)}`,
      alertType: "monitor_error",
      title: "Opportunity monitor encountered errors",
      body: errorSummary ?? "All enabled public feeds failed on the latest check.",
      severity: "warning",
      now: finishedAt,
    });
    if (created) alertsCreated++;
  }

  await updateMonitorSettings(
    env.DB,
    ownerId,
    {
      last_run_at: startedAt,
      next_run_at: nextRunAt,
      last_success_at: status === "error" ? settings.last_success_at : finishedAt,
      last_error: errorSummary,
      consecutive_failures: status === "error" ? settings.consecutive_failures + 1 : 0,
      last_sources_checked: sourcesChecked,
      last_discovered_count: fetchedCount,
    },
    finishedAt
  );

  await recordMonitorRun(env.DB, {
    owner_id: ownerId,
    trigger_source: options.triggerSource,
    status,
    sources_checked: sourcesChecked,
    fetched_count: fetchedCount,
    new_count: newCount,
    updated_count: updatedCount,
    expired_count: expiredCount,
    alerts_created: alertsCreated,
    error_summary: errorSummary,
    started_at: startedAt,
    finished_at: finishedAt,
  });

  return {
    skipped: false,
    skip_reason: null,
    status,
    sources_checked: sourcesChecked,
    fetched_count: fetchedCount,
    new_count: newCount,
    updated_count: updatedCount,
    expired_count: expiredCount,
    alerts_created: alertsCreated,
    errors,
    started_at: startedAt,
    finished_at: finishedAt,
    next_run_at: nextRunAt,
  };
}
