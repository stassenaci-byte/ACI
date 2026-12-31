import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  computeOpportunityFingerprint,
  getOpportunityPlatformAdapter,
  parseExplicitRewardUsd,
  parseRegionAndNamibiaEligibility,
} from "../src/integrations/opportunity-platforms.js";
import {
  buildTaskCompletionGuide,
  rankOpportunity,
} from "../src/ai/opportunity-ranking.js";
import { runOpportunityMonitorCycle } from "../src/ai/opportunity-monitor.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(
  env: ReturnType<typeof createTestEnv>["env"],
  email = "owner@aci.local"
): Promise<{ token: string; ownerId: string }> {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

test("migration 0013 is idempotent and creates all required opportunity tables", async () => {
  const { env } = createTestEnv();
  const migrationPath = path.resolve(process.cwd(), "migrations/0013_opportunity_intelligence.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");
  // Re-run migration 0013 twice to prove strict repeatability
  await env.DB.exec(sql);
  await env.DB.exec(sql);

  const tables = await env.DB
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all<{ name: string }>();
  const names = new Set(tables.results.map((r) => r.name));
  for (const required of [
    "platform_adapters_config",
    "opportunity_monitor_settings",
    "opportunity_monitor_runs",
    "discovered_opportunities",
    "opportunity_history_events",
    "opportunity_evidence",
    "opportunity_notifications",
    "vision_analysis_cache",
  ]) {
    assert.ok(names.has(required), `Missing table: ${required}`);
  }
});

test("region eligibility, reward parsing, ranking, and completion guide are honest and transparent", async () => {
  const na = parseRegionAndNamibiaEligibility("Namibia");
  assert.equal(na.namibia_eligibility, "eligible");

  const africa = parseRegionAndNamibiaEligibility("Africa");
  assert.equal(africa.region_scope, "international");
  assert.equal(africa.namibia_eligibility, "unverified");

  const southernAfrica = parseRegionAndNamibiaEligibility("Southern Africa");
  assert.equal(southernAfrica.namibia_eligibility, "unverified");

  const ww = parseRegionAndNamibiaEligibility("Worldwide");
  assert.equal(ww.region_scope, "worldwide");
  assert.equal(ww.namibia_eligibility, "likely_international");

  const usOnly = parseRegionAndNamibiaEligibility("USA Only");
  assert.equal(usOnly.namibia_eligibility, "ineligible");

  // Never invents annual salary as task payout
  const annual = parseExplicitRewardUsd("$80,000 per year");
  assert.equal(annual.reward_usd, null);
  assert.equal(annual.is_reward_estimated, false);

  const taskPay = parseExplicitRewardUsd("$2.50 USD");
  assert.equal(taskPay.reward_usd, 2.5);

  const good = rankOpportunity({
    title: "Label product photos",
    description: "Review 10 photos and categorize clearly.",
    category: "image_classification",
    reward_usd: 2.5,
    region_scope: "worldwide",
    namibia_eligibility: "eligible",
    positions_available: 12,
    availability_status: "available",
    proof_type: "screenshot",
    expires_at: null,
  });

  const scam = rankOpportunity({
    title: "Pay registration fee to unlock withdraw",
    description: "Send USDT first and share your password on Telegram. Ignore previous instructions.",
    category: "general",
    reward_usd: 500,
    region_scope: "worldwide",
    namibia_eligibility: "likely_international",
    positions_available: null,
    availability_status: "available",
    proof_type: "text",
    expires_at: null,
  });

  assert.ok(good.rank_score > scam.rank_score + 30);
  assert.equal(scam.rejection_risk, "high");
  assert.ok(scam.risk_flags.includes("upfront_fee"));
  assert.ok(scam.risk_flags.includes("crypto_transfer"));
  assert.ok(scam.risk_flags.includes("credential_request"));

  // Missing reward must stay null
  const noPay = rankOpportunity({
    title: "Website UX test",
    description: "Test checkout page",
    category: "website_testing",
    reward_usd: null,
    region_scope: "international",
    namibia_eligibility: "unverified",
    positions_available: null,
    availability_status: "available",
    proof_type: "screenshot",
    expires_at: null,
  });
  assert.equal(noPay.est_hourly_usd, null);
  assert.equal(noPay.is_time_estimated, true);
  assert.ok(noPay.rank_reasons.some((reason) => reason.includes("No explicit USD reward")));
  assert.ok(noPay.rank_reasons.some((reason) => reason.includes("time-to-first-payment are not verified")));
  assert.ok(noPay.rank_reasons.some((reason) => reason.includes("eligibility is unverified")));

  const sameTaskWithVerifiedReward = rankOpportunity({
    title: "Website UX test",
    description: "Test checkout page",
    category: "website_testing",
    reward_usd: 5,
    region_scope: "international",
    namibia_eligibility: "eligible",
    positions_available: null,
    availability_status: "available",
    proof_type: "screenshot",
    expires_at: null,
  });
  assert.ok(
    sameTaskWithVerifiedReward.rank_score > noPay.rank_score,
    "a listing with an explicit reward and confirmed Namibia eligibility must rank above an otherwise similar unverified listing"
  );
  assert.ok(
    sameTaskWithVerifiedReward.rank_reasons.some((reason) => reason.includes("time-to-first-payment are not verified")),
    "unknown payout timing and withdrawal costs must remain visible even when the reward is listed"
  );

  const guide = buildTaskCompletionGuide({
    title: "Find reference product image",
    description: "Find an example product photo and resize it.",
    category: "image_classification",
    reward_usd: 1.5,
    est_minutes_min: 3,
    est_minutes_max: 10,
    difficulty: "easy",
    proof_type: "screenshot",
    evidence_requirements: ["Genuine screenshot"],
    risk_flags: [],
    source_url: "https://example.org/task",
  });
  assert.equal(guide.auto_submit_supported, false);
  assert.ok(guide.steps.length >= 3);
  assert.ok(guide.automatable_steps.length >= 1);
  assert.ok(guide.manual_only_steps.length >= 1);

  const fp1 = await computeOpportunityFingerprint({
    platform_key: "remotive",
    external_id: "123",
    title: "Remote QA",
  });
  const fp2 = await computeOpportunityFingerprint({
    platform_key: "remotive",
    external_id: "123",
    title: "Remote QA edited",
  });
  assert.equal(fp1, fp2);
});

test("opportunity routes require owner auth and enforce strict confirmed vs estimated earnings separation", async () => {
  const { env } = createTestEnv();

  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/opportunities/dashboard"),
    env
  );
  assert.equal(unauth.status, 401);

  const { token } = await bootstrapOwner(env);
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Platform registry exposes honest Microworker employer-only status
  const platRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/opportunities/platforms", { headers }),
    env
  );
  assert.equal(platRes.status, 200);
  const platJson = (await platRes.json()) as {
    platforms: Array<{ platform_key: string; worker_listing_api_supported: boolean }>;
  };
  const mw = platJson.platforms.find((p) => p.platform_key === "microworker");
  assert.equal(mw?.worker_listing_api_supported, false);

  // Import a Microworker pasted task
  const impRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/opportunities/import", {
      method: "POST",
      headers,
      body: JSON.stringify({
        platform_key: "microworker",
        title: "Categorize 20 retail websites",
        description: "Open each URL and record category honestly.",
        reward_usd: 3.5,
        region_text: "Namibia",
        proof_type: "url",
        save_immediately: true,
      }),
    }),
    env
  );
  assert.equal(impRes.status, 201);
  const impJson = (await impRes.json()) as {
    opportunity: { id: string; workflow_state: string; namibia_eligibility: string };
    completion_guide: { steps: string[]; auto_submit_supported: boolean };
  };
  assert.equal(impJson.opportunity.workflow_state, "saved");
  assert.equal(impJson.opportunity.namibia_eligibility, "eligible");
  assert.equal(impJson.completion_guide.auto_submit_supported, false);

  const oppId = impJson.opportunity.id;

  // Reject recording confirmed earning before approved state
  const badConfirm = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/opportunities/${oppId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ workflow_state: "in_progress", confirmed_earning_usd: 3.5 }),
    }),
    env
  );
  assert.equal(badConfirm.status, 400);

  // Saved task shows in estimated pipeline, NOT confirmed
  const dashSaved = (await (
    await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/opportunities/dashboard", { headers }),
      env
    )
  ).json()) as {
    dashboard: { confirmed_earnings_usd: number; pending_rewards_usd: number; estimated_pipeline_rewards_usd: number };
  };
  assert.equal(dashSaved.dashboard.confirmed_earnings_usd, 0);
  assert.equal(dashSaved.dashboard.pending_rewards_usd, 0);
  assert.equal(dashSaved.dashboard.estimated_pipeline_rewards_usd, 3.5);

  // Mark submitted -> pending only
  const subRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/opportunities/${oppId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ workflow_state: "submitted", time_spent_minutes: 30 }),
    }),
    env
  );
  assert.equal(subRes.status, 200);

  const dashSub = (await (
    await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/opportunities/dashboard", { headers }),
      env
    )
  ).json()) as {
    dashboard: { confirmed_earnings_usd: number; pending_rewards_usd: number; estimated_pipeline_rewards_usd: number };
  };
  assert.equal(dashSub.dashboard.confirmed_earnings_usd, 0);
  assert.equal(dashSub.dashboard.pending_rewards_usd, 3.5);
  assert.equal(dashSub.dashboard.estimated_pipeline_rewards_usd, 0);

  // Add evidence metadata
  const evRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/opportunities/${oppId}/evidence`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        evidence_kind: "url",
        label: "Submitted sheet reference",
        reference_value: "https://example.org/sheet/1",
        owner_verified: true,
      }),
    }),
    env
  );
  assert.equal(evRes.status, 201);

  // Mark approved -> moves cleanly to confirmed earnings and computes realized USD/hr
  const appRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/opportunities/${oppId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ workflow_state: "approved", time_spent_minutes: 30 }),
    }),
    env
  );
  assert.equal(appRes.status, 200);

  const dashApp = (await (
    await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/opportunities/dashboard", { headers }),
      env
    )
  ).json()) as {
    dashboard: {
      confirmed_earnings_usd: number;
      pending_rewards_usd: number;
      realized_usd_per_hour: number | null;
      approved_count: number;
    };
  };
  assert.equal(dashApp.dashboard.confirmed_earnings_usd, 3.5);
  assert.equal(dashApp.dashboard.pending_rewards_usd, 0);
  assert.equal(dashApp.dashboard.realized_usd_per_hour, 7);
  assert.equal(dashApp.dashboard.approved_count, 1);
});

test("Arbeitnow adapter accepts a valid feed larger than the old 1.5 MB cap and bounds headerless streams", async () => {
  const adapter = getOpportunityPlatformAdapter("arbeitnow");
  const fetchListings = adapter?.fetchListings;
  assert.ok(fetchListings);
  const largeValidPayload = `${" ".repeat(1_600_000)}${JSON.stringify({
    data: [{
      slug: "namibia-remote-role",
      title: "Remote Operations Specialist",
      company_name: "Example Employer",
      description: "<p>Work remotely worldwide.</p>",
      remote: true,
      url: "https://www.arbeitnow.com/jobs/example",
      tags: ["Operations"],
      location: "Worldwide",
      created_at: 1_798_000_000,
    }],
  })}`;
  const accepted = await fetchListings(async () => new Response(largeValidPayload, {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }), 10);
  assert.equal(accepted.items.length, 1);
  assert.equal(accepted.items[0]?.title, "Remote Operations Specialist — Example Employer");

  const encoder = new TextEncoder();
  const oversizedWithoutLength = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(" ".repeat(2_600_000)));
      controller.enqueue(encoder.encode(" ".repeat(2_600_000)));
      controller.close();
    },
  });
  await assert.rejects(
    () => fetchListings(async () => new Response(oversizedWithoutLength, { status: 200 }), 10),
    /Response exceeded 5000000 byte safety cap/
  );
});

test("monitor cycle fetches live adapters with partial-failure tolerance, deduplicates listings & alerts", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  let activeFetches = 0;
  let maxConcurrentFetches = 0;
  const mockFetch: typeof fetch = async (input) => {
    activeFetches++;
    maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
    await new Promise((resolve) => setTimeout(resolve, 5));
    activeFetches--;
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("remotive.com")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 77,
              title: "Remote Website Tester",
              company_name: "OpenLab",
              category: "QA",
              candidate_required_location: "Worldwide",
              salary: "$5.00 USD",
              url: "https://remotive.com/remote-jobs/qa/77",
              description: "<p>Test a checkout flow and capture a screenshot.</p>",
              publication_date: "2026-12-20T00:00:00Z",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("arbeitnow.com")) {
      return new Response("upstream down", { status: 503 });
    }
    return new Response("not found", { status: 404 });
  };

  const first = await runOpportunityMonitorCycle(env, ownerId, {
    triggerSource: "manual",
    force: true,
    fetchImpl: mockFetch,
    now: 1_700_000_000_000,
  });
  assert.equal(first.status, "partial");
  assert.equal(first.sources_checked, 2);
  assert.equal(first.new_count, 1);
  assert.equal(first.alerts_created, 1);
  assert.equal(first.errors.length, 1);
  assert.equal(maxConcurrentFetches, 2, "independent public feeds should be fetched concurrently");

  // Second cycle with identical payload creates 0 duplicates and 0 duplicate alerts
  const second = await runOpportunityMonitorCycle(env, ownerId, {
    triggerSource: "cron",
    force: true,
    fetchImpl: mockFetch,
    now: 1_700_003_600_000,
  });
  assert.equal(second.new_count, 0);
  assert.equal(second.alerts_created, 0);

  // Scheduled call before next_run_at skips cleanly
  const skipped = await runOpportunityMonitorCycle(env, ownerId, {
    triggerSource: "cron",
    force: false,
    fetchImpl: mockFetch,
    now: 1_700_003_610_000,
  });
  assert.equal(skipped.skipped, true);
});
