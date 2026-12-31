import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import {
  getDriveSlot,
  getDriveSyncCheckpoint,
  getDriveSyncState,
  getDriveTokenHealth,
  getDriveTokenMetadataForSlot,
  listDriveSlotsForOwner,
  tryAcquireDriveRefreshLock,
  upsertDriveFileContentIndex,
  upsertDriveIndexedFile,
} from "../src/db/drive.js";
import {
  DriveAuthExpiredError,
  getValidDriveCredential,
  monitorAndRefreshDriveTokens,
  OAuthConfigurationError,
  refreshDriveSlotToken,
} from "../src/drive/oauth.js";
import { resumePendingDriveSyncs, synchronizeDriveSlot } from "../src/drive/sync.js";
import { inspectGoogleOAuthPolicyStatus } from "../src/env.js";
import { decryptSecret } from "../src/security/crypto.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapAndLinkSlot(
  env: ReturnType<typeof createTestEnv>["env"],
  slotIndex: number,
  options?: {
    email?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    scope?: string;
    existingSession?: string;
  }
): Promise<{ ownerId: string; sessionToken: string; slotId: string }> {
  let sessionToken = options?.existingSession ?? "";
  let ownerId = "";

  if (!sessionToken) {
    const boot = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "owner@aci.local",
          password: "strong-owner-passphrase-123",
          bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
        }),
      }),
      env
    );
    assert.equal(boot.status, 201);
    const bootJson = (await boot.json()) as { owner: { id: string }; session_token: string };
    ownerId = bootJson.owner.id;
    sessionToken = bootJson.session_token;
  } else {
    const ownerRow = await env.DB.prepare("SELECT id FROM aci_owners LIMIT 1").first<{ id: string }>();
    ownerId = ownerRow!.id;
  }

  const startRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/slots/${slotIndex}/oauth/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ access_mode: "readonly" }),
    }),
    env
  );
  assert.equal(startRes.status, 200);
  const startJson = (await startRes.json()) as { authorization_url: string };
  const state = new URL(startJson.authorization_url).searchParams.get("state")!;

  const callbackRes = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_rel_${slotIndex}&state=${encodeURIComponent(state)}`
    ),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: options?.accessToken ?? `ya29.initial-access-${slotIndex}`,
            refresh_token: options?.refreshToken ?? `1//initial-refresh-${slotIndex}`,
            expires_in: options?.expiresIn ?? 3600,
            scope: options?.scope ?? "https://www.googleapis.com/auth/drive.readonly",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          id: `sub-rel-${slotIndex}`,
          email: options?.email ?? `drive${slotIndex}@gmail.com`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(callbackRes.status, 200);
  const slotRow = await getDriveSlot(env.DB, ownerId, slotIndex);
  assert.ok(slotRow);
  return { ownerId, sessionToken, slotId: slotRow.id };
}

test("Concurrent token refresh serializes via durable lock, saves rotated refresh token, and preserves it when omitted later", async () => {
  const { env } = createTestEnv();
  const now = Date.now();
  const { ownerId, slotId } = await bootstrapAndLinkSlot(env, 1, {
    refreshToken: "1//original-refresh-token",
    accessToken: "ya29.expired-access-token",
    expiresIn: -120,
  });

  // Backdate expiry so both concurrent calls require refresh
  await env.DB.prepare("UPDATE drive_token_metadata SET token_expires_at = ? WHERE slot_id = ?")
    .bind(now - 60_000, slotId)
    .run();

  let googleRefreshCalls = 0;
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://oauth2.googleapis.com/token") {
      googleRefreshCalls++;
      await new Promise((r) => setTimeout(r, 80));
      return new Response(
        JSON.stringify({
          access_token: "ya29.rotated-access-1",
          refresh_token: "1//rotated-refresh-1",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const [credA, credB] = await Promise.all([
    getValidDriveCredential(env, ownerId, 1, { fetchImpl: mockFetch, now }),
    getValidDriveCredential(env, ownerId, 1, { fetchImpl: mockFetch, now }),
  ]);

  assert.equal(googleRefreshCalls, 1, "Only one concurrent caller should hit Google token endpoint");
  assert.equal(credA.accessToken, "ya29.rotated-access-1");
  assert.equal(credB.accessToken, "ya29.rotated-access-1");
  // Verify fresh scopes are returned instead of stale pre-refresh scopes
  assert.equal(credA.accessMode, "readwrite");
  assert.ok(credA.scopes.includes("https://www.googleapis.com/auth/drive"));

  const metaAfterRotation = await getDriveTokenMetadataForSlot(env.DB, ownerId, slotId);
  const decryptedRotated = await decryptSecret(
    {
      ciphertext: metaAfterRotation!.encrypted_refresh_token,
      iv: metaAfterRotation!.refresh_token_iv,
    },
    env.TOKEN_ENCRYPTION_KEY!
  );
  assert.equal(decryptedRotated, "1//rotated-refresh-1");

  // Second refresh where Google omits refresh_token must NOT overwrite stored refresh token with null
  await refreshDriveSlotToken(
    env,
    ownerId,
    1,
    async () =>
      new Response(
        JSON.stringify({
          access_token: "ya29.rotated-access-2",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    now + 10_000,
    { retryBaseBackoffMs: 0 }
  );

  const metaAfterNoRotation = await getDriveTokenMetadataForSlot(env.DB, ownerId, slotId);
  const decryptedPreserved = await decryptSecret(
    {
      ciphertext: metaAfterNoRotation!.encrypted_refresh_token,
      iv: metaAfterNoRotation!.refresh_token_iv,
    },
    env.TOKEN_ENCRYPTION_KEY!
  );
  assert.equal(decryptedPreserved, "1//rotated-refresh-1");
});

test("Expired refresh lock recovers cleanly after simulated Worker crash", async () => {
  const { env } = createTestEnv();
  const now = Date.now();
  const { ownerId, slotId } = await bootstrapAndLinkSlot(env, 1);

  const acquiredOld = await tryAcquireDriveRefreshLock(env.DB, {
    slotId,
    ownerId,
    lockToken: "crashed-worker-token",
    ttlMs: 1_000,
    now: now - 5_000,
  });
  assert.equal(acquiredOld, true);

  const refreshed = await refreshDriveSlotToken(
    env,
    ownerId,
    1,
    async () =>
      new Response(
        JSON.stringify({
          access_token: "ya29.recovered-token",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    now,
    { retryBaseBackoffMs: 0, lockWaitMs: 5, lockWaitAttempts: 1 }
  );
  assert.equal(refreshed.accessToken, "ya29.recovered-token");
});

test("Transient 503/429 refresh errors retry with backoff and keep account linked as temporary_error", async () => {
  const { env } = createTestEnv();
  const now = Date.now();
  const { ownerId, slotId } = await bootstrapAndLinkSlot(env, 2);

  let attempts = 0;
  await assert.rejects(
    () =>
      refreshDriveSlotToken(
        env,
        ownerId,
        2,
        async () => {
          attempts++;
          return new Response(
            JSON.stringify({
              error: "temporarily_unavailable",
              error_description: "Upstream busy ya29.secret_should_redact 1//secret_should_redact",
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          );
        },
        now,
        { retryBaseBackoffMs: 1 }
      ),
    /Temporary Google error/i
  );

  assert.equal(attempts, 3, "Should perform bounded retries on 503");
  const slot = await getDriveSlot(env.DB, ownerId, 2);
  assert.equal(slot?.status, "linked", "Temporary Google outages must NOT mark account token_expired");
  const health = await getDriveTokenHealth(env.DB, ownerId, slotId);
  assert.equal(health?.health_status, "temporary_error");
  assert.ok(health?.consecutive_failures === 1);
  assert.ok(!health?.last_refresh_error?.includes("ya29.secret_should_redact"));
  assert.ok(!health?.last_refresh_error?.includes("1//secret_should_redact"));
});

test("invalid_grant marks token_expired with honest 7-day Testing hint, while invalid_client marks configuration_error", async () => {
  const { env } = createTestEnv();
  env.GOOGLE_OAUTH_APP_MODE = "testing";
  const policy = inspectGoogleOAuthPolicyStatus(env);
  assert.equal(policy.sevenDayRefreshExpiryApplies, true);
  assert.match(policy.guidance, /7 days/i);

  const now = Date.now();
  const { ownerId, slotId: slot1Id } = await bootstrapAndLinkSlot(env, 1);
  const { slotId: slot2Id, sessionToken } = await bootstrapAndLinkSlot(env, 2, {
    existingSession: (
      await handleWorkerRequest(
        new Request("https://aci.example.workers.dev/v1/owner/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "owner@aci.local",
            password: "strong-owner-passphrase-123",
          }),
        }),
        env
      ).then((r) => r.json()) as { session_token: string }
    ).session_token,
  });

  await assert.rejects(
    () =>
      refreshDriveSlotToken(
        env,
        ownerId,
        1,
        async () =>
          new Response(
            JSON.stringify({
              error: "invalid_grant",
              error_description: "Token has been expired or revoked.",
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          ),
        now,
        { retryBaseBackoffMs: 0 }
      ),
    DriveAuthExpiredError
  );

  const slot1 = await getDriveSlot(env.DB, ownerId, 1);
  assert.equal(slot1?.status, "token_expired");
  const health1 = await getDriveTokenHealth(env.DB, ownerId, slot1Id);
  assert.equal(health1?.health_status, "revoked_or_expired");
  assert.match(health1?.last_refresh_error ?? "", /7 days/i);

  await assert.rejects(
    () =>
      refreshDriveSlotToken(
        env,
        ownerId,
        2,
        async () =>
          new Response(
            JSON.stringify({
              error: "invalid_client",
              error_description: "The OAuth client was not found.",
            }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          ),
        now,
        { retryBaseBackoffMs: 0 }
      ),
    OAuthConfigurationError
  );

  const slot2 = await getDriveSlot(env.DB, ownerId, 2);
  assert.equal(slot2?.status, "linked", "Client config error must not falsely mark user token expired");
  const health2 = await getDriveTokenHealth(env.DB, ownerId, slot2Id);
  assert.equal(health2?.health_status, "configuration_error");

  // Verify /v1/drive/slots includes oauth_policy & never leaks tokens
  const slotsRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(slotsRes.status, 200);
  const bodyText = await slotsRes.text();
  assert.ok(!bodyText.includes("ya29."));
  assert.ok(!bodyText.includes("1//"));
  const slotsJson = JSON.parse(bodyText) as {
    oauth_policy: { app_mode: string; seven_day_refresh_expiry_applies: boolean };
    slots: Array<{ slot_index: number; token_health?: string }>;
  };
  assert.equal(slotsJson.oauth_policy.app_mode, "testing");
  assert.equal(slotsJson.oauth_policy.seven_day_refresh_expiry_applies, true);
  assert.equal(slotsJson.slots.find((s) => s.slot_index === 1)?.token_health, "revoked_or_expired");
  assert.equal(slotsJson.slots.find((s) => s.slot_index === 2)?.token_health, "configuration_error");
});

test("Proactive monitorAndRefreshDriveTokens refreshes expiring tokens and leaves healthy ones alone", async () => {
  const { env } = createTestEnv();
  const now = Date.now();
  const { ownerId, slotId: slot1Id } = await bootstrapAndLinkSlot(env, 1);
  const login = (await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
      }),
    }),
    env
  ).then((r) => r.json())) as { session_token: string };
  await bootstrapAndLinkSlot(env, 2, { existingSession: login.session_token, expiresIn: 3600 });

  // Slot 1 expires in 3 minutes (within 10-minute proactive window)
  await env.DB.prepare("UPDATE drive_token_metadata SET token_expires_at = ? WHERE slot_id = ?")
    .bind(now + 3 * 60_000, slot1Id)
    .run();

  let refreshCount = 0;
  const summary = await monitorAndRefreshDriveTokens(env, ownerId, {
    now,
    retryBaseBackoffMs: 0,
    fetchImpl: async () => {
      refreshCount++;
      return new Response(
        JSON.stringify({
          access_token: "ya29.proactive-fresh",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });

  assert.equal(summary.checked, 2);
  assert.equal(summary.refreshed, 1);
  assert.equal(summary.healthy, 2);
  assert.equal(summary.expired, 0);
  assert.equal(refreshCount, 1);
});

test("Full sync past 10 pages resumes durably across runs without dropping files or falsely completing", async () => {
  const { env } = createTestEnv();
  const { ownerId, sessionToken } = await bootstrapAndLinkSlot(env, 1);

  const TOTAL_PAGES = 14;
  const makeDriveFetch = (failOnPage?: number): typeof fetch => {
    return async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname.endsWith("/changes/startPageToken")) {
        return new Response(JSON.stringify({ startPageToken: "baseline-token-42" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/drive/v3/files")) {
        const token = url.searchParams.get("pageToken");
        const pageNum = token ? Number(token.replace("p", "")) : 1;
        if (failOnPage && pageNum === failOnPage) {
          return new Response(JSON.stringify({ error: "backend_error" }), { status: 500 });
        }
        const files = [
          {
            id: `file-${pageNum}-a`,
            name: `Doc_${pageNum}_A.md`,
            mimeType: "text/markdown",
            size: String(100 + pageNum),
            parents: ["root"],
            trashed: false,
          },
          {
            id: `file-${pageNum}-b`,
            name: `Doc_${pageNum}_B.txt`,
            mimeType: "text/plain",
            size: String(200 + pageNum),
            parents: ["root"],
            trashed: false,
          },
        ];
        const nextPageToken = pageNum < TOTAL_PAGES ? `p${pageNum + 1}` : undefined;
        return new Response(JSON.stringify({ files, nextPageToken }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${url.toString()}`);
    };
  };

  // Run 1: default 10-page cap hits partial state honestly
  const run1 = await synchronizeDriveSlot(env, ownerId, 1, {
    mode: "full",
    maxPagesPerRun: 10,
    fetchImpl: makeDriveFetch(),
  });
  assert.equal(run1.status, "partial");
  assert.equal(run1.hasMorePages, true);
  assert.equal(run1.pagesProcessedThisRun, 10);
  assert.equal(run1.totalActiveIndexed, 20);
  assert.equal(run1.nextPendingPageToken, "p11");
  assert.equal(run1.startPageToken, null, "Must NOT promote startPageToken before all pages finish");

  const statusMidRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/sync", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(statusMidRes.status, 200);
  const statusMid = (await statusMidRes.json()) as {
    active_indexed_count: number;
    state: { sync_status: string; has_more_pages: boolean; pages_processed_this_cycle: number };
  };
  assert.equal(statusMid.state.sync_status, "partial");
  assert.equal(statusMid.state.has_more_pages, true);
  assert.equal(statusMid.state.pages_processed_this_cycle, 10);
  assert.equal(statusMid.active_indexed_count, 20);

  // Run 2 fails transiently on page 12 — must preserve checkpoint at page 12
  await assert.rejects(() =>
    synchronizeDriveSlot(env, ownerId, 1, {
      mode: "auto",
      maxPagesPerRun: 10,
      fetchImpl: makeDriveFetch(12),
    })
  );
  const cpAfterErr = await getDriveSyncCheckpoint(env.DB, ownerId, 1);
  assert.equal(cpAfterErr?.sync_phase, "full_resuming");
  assert.equal(cpAfterErr?.pending_list_page_token, "p12");
  assert.equal(cpAfterErr?.last_sync_summary_status, "error");

  // Scheduled resume completes pages 12..14 cleanly
  const resumeSummary = await resumePendingDriveSyncs(env, ownerId, {
    maxPagesPerRun: 5,
    fetchImpl: makeDriveFetch(),
  });
  assert.equal(resumeSummary.resumed, 1);
  assert.equal(resumeSummary.completed, 1);
  assert.equal(resumeSummary.stillPartial, 0);

  const finalState = await getDriveSyncState(env.DB, ownerId, 1);
  assert.equal(finalState?.sync_status, "completed");
  assert.equal(finalState?.start_page_token, "baseline-token-42");
  assert.equal(finalState?.indexed_file_count, TOTAL_PAGES * 2);

  // Also test incremental sync past 10 pages with deletions
  const incFetch: typeof fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.pathname.endsWith("/drive/v3/changes")) {
      const token = url.searchParams.get("pageToken")!;
      const pageNum = token === "baseline-token-42" ? 1 : Number(token.replace("c", ""));
      const changes =
        pageNum === 12
          ? [{ fileId: "file-1-a", removed: true }]
          : [
              {
                fileId: `inc-file-${pageNum}`,
                removed: false,
                file: {
                  id: `inc-file-${pageNum}`,
                  name: `Inc_${pageNum}.md`,
                  mimeType: "text/markdown",
                  size: "50",
                  parents: ["root"],
                  trashed: false,
                },
              },
            ];
      return new Response(
        JSON.stringify({
          changes,
          nextPageToken: pageNum < 12 ? `c${pageNum + 1}` : undefined,
          newStartPageToken: pageNum === 12 ? "after-inc-99" : undefined,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected URL: ${url.toString()}`);
  };

  const inc1 = await synchronizeDriveSlot(env, ownerId, 1, {
    mode: "incremental",
    maxPagesPerRun: 10,
    fetchImpl: incFetch,
  });
  assert.equal(inc1.status, "partial");
  assert.equal(inc1.startPageToken, "baseline-token-42", "Must NOT advance incremental start token early");

  const inc2 = await synchronizeDriveSlot(env, ownerId, 1, {
    mode: "auto",
    maxPagesPerRun: 10,
    fetchImpl: incFetch,
  });
  assert.equal(inc2.status, "completed");
  assert.equal(inc2.resumedFromCheckpoint, true);
  assert.equal(inc2.startPageToken, "after-inc-99");
  assert.equal(inc2.filesRemoved, 1);
  // 28 original + 11 new incremental - 1 removed = 38 active
  assert.equal(inc2.totalActiveIndexed, 38);
});

test("Cross-account content search, duplicate detection, and scalable >5 account registry work with owner auth", async () => {
  const { env } = createTestEnv();
  const { ownerId, sessionToken } = await bootstrapAndLinkSlot(env, 1, { email: "alpha@gmail.com" });
  await bootstrapAndLinkSlot(env, 2, { existingSession: sessionToken, email: "beta@gmail.com" });

  // Unauthenticated access rejected
  assert.equal(
    (await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/drive/search?q=quantum"), env)).status,
    401
  );
  assert.equal(
    (await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/drive/duplicates"), env)).status,
    401
  );
  assert.equal(
    (await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/drive/accounts"), env)).status,
    401
  );

  // Seed files across slot 1 and slot 2 with duplicate SHA-256 and searchable extracted text
  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex: 1,
    driveFileId: "dup-a",
    name: "Architecture_Notes.md",
    mimeType: "text/markdown",
    sizeBytes: 1200,
    parentIds: ["root"],
    modifiedTime: "2026-12-01T10:00:00Z",
    sha256Checksum: "deadbeef1234567890",
    isFolder: false,
    trashed: false,
    contentCategory: "text_markdown",
  });
  await upsertDriveFileContentIndex(env.DB, {
    ownerId,
    slotIndex: 1,
    driveFileId: "dup-a",
    fileName: "Architecture_Notes.md",
    mimeType: "text/markdown",
    contentCategory: "text_markdown",
    sha256Checksum: "deadbeef1234567890",
    extractedText: "This document covers quantum error correction strategies for distributed storage.",
  });
  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex: 2,
    driveFileId: "dup-b",
    name: "Backup_Copy.md",
    mimeType: "text/markdown",
    sizeBytes: 1200,
    parentIds: ["root"],
    modifiedTime: "2026-12-02T10:00:00Z",
    sha256Checksum: "deadbeef1234567890",
    isFolder: false,
    trashed: false,
    contentCategory: "text_markdown",
  });

  // Search by content term NOT in filename
  const searchRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/search?q=quantum", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(searchRes.status, 200);
  const searchJson = (await searchRes.json()) as {
    count: number;
    results: Array<{ slot_index: number; drive_file_id: string; match_source: string }>;
  };
  assert.equal(searchJson.count, 1);
  assert.equal(searchJson.results[0]?.drive_file_id, "dup-a");
  assert.equal(searchJson.results[0]?.match_source, "content");

  // Duplicate detection finds same SHA-256 across slot 1 & slot 2
  const dupRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/duplicates", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(dupRes.status, 200);
  const dupJson = (await dupRes.json()) as {
    group_count: number;
    groups: Array<{ checksum_type: string; occurrences: Array<{ slot_index: number }> }>;
  };
  assert.equal(dupJson.group_count, 1);
  assert.equal(dupJson.groups[0]?.checksum_type, "sha256");
  assert.equal(dupJson.groups[0]?.occurrences.length, 2);

  // Add a 6th account record directly to drive_accounts_registry to prove >5 scaling architecture
  await env.DB.prepare(
    `INSERT INTO drive_accounts_registry (
       account_id, owner_id, legacy_slot_index, display_label, linked_email,
       status, access_mode, health_status, last_synced_at, indexed_file_count,
       created_at, updated_at
     ) VALUES (?, ?, NULL, 'Drive Pool 6', 'sixth@workspace.org', 'linked', 'readonly', 'healthy', NULL, 42, ?, ?)`
  )
    .bind("acct-uuid-6", ownerId, Date.now(), Date.now())
    .run();

  const acctRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/accounts?limit=20&offset=0", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(acctRes.status, 200);
  const acctJson = (await acctRes.json()) as {
    total: number;
    supports_expansion_beyond_five: boolean;
    accounts: Array<{ account_id: string; linked_email: string | null }>;
  };
  assert.equal(acctJson.supports_expansion_beyond_five, true);
  assert.equal(acctJson.total, 6);
  assert.ok(acctJson.accounts.some((a) => a.linked_email === "sixth@workspace.org"));
  const slots = await listDriveSlotsForOwner(env.DB, ownerId);
  assert.equal(slots.length, 5, "Legacy 5-slot API remains completely intact and backward-compatible");
});
