import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createMockR2Bucket, createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: Parameters<typeof handleWorkerRequest>[1]): Promise<{
  ownerId: string;
  sessionToken: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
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
  assert.equal(res.status, 201);
  const body = (await res.json()) as { owner: { id: string }; session_token: string };
  return { ownerId: body.owner.id, sessionToken: body.session_token };
}

test("Autonomous Storage Manager detects drift, cleans only expired temp files, rebuilds derived artifacts, quarantines safely, and learns procedural policies", async () => {
  const { env, db } = createTestEnv();
  const { ownerId, sessionToken } = await bootstrapOwner(env);

  // 1. Upload two identical ORIGINAL_FILES (duplicate detection — never auto-deleted)
  for (const name of ["personal-original.md", "personal-copy.md"]) {
    const up = await handleWorkerRequest(
      new Request(`https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=${name}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/markdown" },
        body: "Important personal research notes on robotics and autonomy.",
      }),
      env
    );
    assert.equal(up.status, 201);
  }

  // 2. Upload an expired temporary file to DERIVED_FILES (safe to auto-clean)
  const tempRes = await handleWorkerRequest(
    new Request(
      "https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=scratch-cache.txt&bucket=DERIVED_FILES&artifact_kind=temp&ttl_seconds=60",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/plain" },
        body: "ephemeral-temp-payload",
      }
    ),
    env
  );
  assert.equal(tempRes.status, 201);
  const tempJson = (await tempRes.json()) as { file: { id: string; r2_key: string } };
  await env.DERIVED_FILES!.put(tempJson.file.r2_key, "ephemeral-temp-payload", {
    httpMetadata: { contentType: "text/plain" },
    customMetadata: {
      owner_id: ownerId,
      artifact_kind: "temp",
      expires_at: String(Date.now() - 10_000),
    },
  });

  // 3. Seed an orphaned personal object directly in ORIGINAL_FILES (must NOT be auto-deleted!)
  const orphanKey = `owners/${ownerId}/uploads/orphan-obj/keepsake.txt`;
  await env.ORIGINAL_FILES!.put(orphanKey, "unique-unindexed-keepsake");

  // 4. Seed a missing original D1 row (must be safely quarantined, NOT deleted)
  const oldNow = Date.now() - 60_000;
  db.raw
    .prepare(
      `INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'android_upload', NULL, NULL, 'ORIGINAL_FILES', ?, 'vanished.txt', 'text/plain', 42, NULL, 'ingested', NULL, ?, ?)`
    )
    .run("missing-orig-1", ownerId, `owners/${ownerId}/uploads/missing-orig-1/vanished.txt`, oldNow, oldNow);

  // 5. Seed an ingested original linked to drive_file_id='drv-src-1' + a missing derived row that can be rebuilt!
  const origWithDrive = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=source-doc.md", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/markdown" },
      body: "# Source Doc\nKey experimental results preserved safely.",
    }),
    env
  );
  assert.equal(origWithDrive.status, 201);
  const origDriveJson = (await origWithDrive.json()) as { file: { id: string } };
  db.raw
    .prepare("UPDATE files SET drive_file_id = ? WHERE id = ?")
    .run("drv-src-1", origDriveJson.file.id);
  db.raw
    .prepare(
      `INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'derived', 1, 'drv-src-1', 'DERIVED_FILES', ?, 'source-doc-summary.txt', 'text/plain', 10, NULL, 'ingested', NULL, ?, ?)`
    )
    .run("rebuilt-der-1", ownerId, `owners/${ownerId}/derived/rebuilt-der-1/source-doc-summary.txt`, oldNow, oldNow);

  // 6. Seed stale Drive sync lock, expired Drive upload session, and stale-locked background job
  db.raw
    .prepare(
      `INSERT INTO drive_sync_state (id, owner_id, slot_index, sync_status, updated_at)
       VALUES ('dss-1', ?, 1, 'syncing', ?)`
    )
    .run(ownerId, Date.now() - 30 * 60 * 1000);
  db.raw
    .prepare(
      `INSERT INTO drive_upload_sessions (
         id, owner_id, slot_index, file_name, mime_type, total_size_bytes, bytes_uploaded,
         upload_uri_ciphertext, upload_uri_iv, status, expires_at, created_at, updated_at
       ) VALUES ('dus-exp-1', ?, 1, 'big.zip', 'application/zip', 1000, 100, 'c', 'iv', 'active', ?, ?, ?)`
    )
    .run(ownerId, Date.now() - 5_000, oldNow, oldNow);
  db.raw
    .prepare(
      `INSERT INTO background_jobs (
         id, owner_id, job_type, idempotency_key, status, payload_json,
         attempt_count, max_attempts, locked_until, created_at, updated_at
       ) VALUES ('stale-job-1', ?, 'drive_sync', 'k-stale-1', 'running', '{}', 1, 3, ?, ?, ?)`
    )
    .run(ownerId, Date.now() - 5_000, oldNow, oldNow);

  // Status pre-check
  const preStatusRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/storage/status", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(preStatusRes.status, 200);
  const preStatus = (await preStatusRes.json()) as {
    health_status: string;
    anomalies: {
      missing_r2_file_ids: string[];
      orphaned_r2_keys: Array<{ key: string }>;
      expired_temp_keys: string[];
      duplicate_groups: Array<{ file_count: number }>;
      stale_drive_sync_slots: number[];
      expired_drive_upload_session_ids: string[];
      stale_locked_job_ids: string[];
    };
  };
  assert.equal(preStatus.health_status, "attention_required");
  assert.ok(preStatus.anomalies.missing_r2_file_ids.includes("missing-orig-1"));
  assert.ok(preStatus.anomalies.missing_r2_file_ids.includes("rebuilt-der-1"));
  assert.ok(preStatus.anomalies.orphaned_r2_keys.some((o) => o.key === orphanKey));
  assert.deepEqual(preStatus.anomalies.expired_temp_keys, [tempJson.file.r2_key]);
  assert.equal(preStatus.anomalies.duplicate_groups.length, 1);
  assert.equal(preStatus.anomalies.duplicate_groups[0]?.file_count, 2);
  assert.deepEqual(preStatus.anomalies.stale_drive_sync_slots, [1]);
  assert.deepEqual(preStatus.anomalies.expired_drive_upload_session_ids, ["dus-exp-1"]);
  assert.deepEqual(preStatus.anomalies.stale_locked_job_ids, ["stale-job-1"]);

  // Execute Autonomous Maintenance
  const maintRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/storage/maintain", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ idempotency_key: "maint-test-run-1" }),
    }),
    env
  );
  assert.equal(maintRes.status, 200);
  const maintJson = (await maintRes.json()) as {
    job_id: string;
    actions: {
      cleaned_expired_temp_count: number;
      cleaned_d1_temp_rows: number;
      quarantined_file_ids: string[];
      rebuilt_derived_file_ids: string[];
      expired_drive_upload_sessions_closed: number;
      stale_drive_sync_slots_reset: number;
      reclaimed_stale_job_ids: string[];
      orphaned_r2_preserved_count: number;
      duplicate_groups_detected: number;
    };
    episodic_record_id: string;
    procedural_policies_updated: string[];
  };
  assert.equal(maintJson.actions.cleaned_expired_temp_count, 1);
  assert.equal(maintJson.actions.cleaned_d1_temp_rows, 1);
  assert.deepEqual(maintJson.actions.rebuilt_derived_file_ids, ["rebuilt-der-1"]);
  assert.deepEqual(maintJson.actions.quarantined_file_ids, ["missing-orig-1"]);
  assert.equal(maintJson.actions.expired_drive_upload_sessions_closed, 1);
  assert.equal(maintJson.actions.stale_drive_sync_slots_reset, 1);
  assert.deepEqual(maintJson.actions.reclaimed_stale_job_ids, ["stale-job-1"]);
  assert.equal(maintJson.actions.orphaned_r2_preserved_count, 1);
  assert.equal(maintJson.actions.duplicate_groups_detected, 1);
  assert.ok(maintJson.procedural_policies_updated.length >= 1);

  // Confirm expired temp file removed, while orphan keepsake and duplicate originals are 100% preserved!
  assert.equal(await env.DERIVED_FILES!.head(tempJson.file.r2_key), null);
  assert.notEqual(await env.ORIGINAL_FILES!.head(orphanKey), null);
  const rebuiltObj = await env.DERIVED_FILES!.get(
    `owners/${ownerId}/derived/rebuilt-der-1/source-doc-summary.txt`
  );
  assert.ok(rebuiltObj);
  assert.match(await rebuiltObj.text(), /Key experimental results preserved safely/);

  const quarantinedRow = db.raw
    .prepare("SELECT processing_status, processing_error FROM files WHERE id = 'missing-orig-1'")
    .get() as { processing_status: string; processing_error: string };
  assert.equal(quarantinedRow.processing_status, "failed");
  assert.match(quarantinedRow.processing_error, /^\[QUARANTINED\]/);

  // Audit endpoint returns episodic event, procedural policies, and completed job
  const auditRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/storage/audit", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(auditRes.status, 200);
  const auditJson = (await auditRes.json()) as {
    episodic_events: Array<{ id: string }>;
    procedural_policies: Array<{ title: string }>;
    recent_maintenance_jobs: Array<{ id: string; status: string }>;
  };
  assert.ok(auditJson.episodic_events.some((e) => e.id === maintJson.episodic_record_id));
  assert.ok(auditJson.procedural_policies.length >= 2);
  assert.ok(
    auditJson.recent_maintenance_jobs.some((j) => j.id === maintJson.job_id && j.status === "completed")
  );
});

test("Manual file quarantine preserves object, restore verifies SHA-256, and checksum tampering fails closed", async () => {
  const { env } = createTestEnv();
  const { sessionToken } = await bootstrapOwner(env);

  const up = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=verified.txt", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/plain" },
      body: "authentic-payload",
    }),
    env
  );
  assert.equal(up.status, 201);
  const upJson = (await up.json()) as { file: { id: string; r2_key: string } };

  const quar = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/quarantine`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Manual operator inspection" }),
    }),
    env
  );
  assert.equal(quar.status, 200);
  const quarJson = (await quar.json()) as { file: { processing_status: string; processing_error: string } };
  assert.equal(quarJson.file.processing_status, "failed");
  assert.match(quarJson.file.processing_error, /Manual operator inspection/);
  assert.notEqual(await env.ORIGINAL_FILES!.head(upJson.file.r2_key), null);

  // Valid restore verifies SHA-256 and marks ingested
  const restoreOk = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/restore`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(restoreOk.status, 200);
  assert.equal(((await restoreOk.json()) as { file: { processing_status: string } }).file.processing_status, "ingested");

  // Tamper R2 object bytes -> restore rejects with 409 CHECKSUM_MISMATCH & re-quarantines
  await env.ORIGINAL_FILES!.put(upJson.file.r2_key, "tampered-payload");
  const restoreBad = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/restore`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(restoreBad.status, 409);
  assert.equal(((await restoreBad.json()) as { code: string }).code, "CHECKSUM_MISMATCH");
});

test("Cross-service resilience: R2 bucket outage during chat generation falls back to D1 without losing Gemini reply or corrupting existing history on quota exhaustion", async () => {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "test-gemini-key",
    CREATIONS_BUCKET: createMockR2Bucket({ failOn: ["put"] }),
  });
  const { sessionToken } = await bootstrapOwner(env);

  let quotaExhausted = false;
  const mockGemini: typeof fetch = async (input) => {
    const url = String(input);
    assert.ok(url.includes("generativelanguage.googleapis.com"));
    if (quotaExhausted) {
      return new Response(
        JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }),
        { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "45" } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: { parts: [{ text: "Resilient reply preserved despite R2 outage." }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  // Turn 1 hits R2 CREATIONS_BUCKET outage while saving creation -> chat still succeeds 200 & saves D1 fallback!
  const chatRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Draft resilience plan",
        save_as_creation: { title: "Outage Resilient Plan", category: "document" },
      }),
    }),
    env,
    mockGemini
  );
  assert.equal(chatRes.status, 200);
  const chatJson = (await chatRes.json()) as {
    conversation_id: string;
    reply: string;
    warnings: string[];
    saved_creation: { id: string; title: string; r2_bucket: string | null; r2_key: string | null };
  };
  assert.equal(chatJson.reply, "Resilient reply preserved despite R2 outage.");
  assert.equal(chatJson.saved_creation.title, "Outage Resilient Plan");
  assert.equal(chatJson.saved_creation.r2_bucket, null);
  assert.equal(chatJson.saved_creation.r2_key, null);
  assert.ok(chatJson.warnings.some((w) => w.includes("CREATIONS_BUCKET")));

  // Turn 2 triggers Gemini 429 quota exhaustion -> existing conversation & creation remain uncorrupted
  quotaExhausted = true;
  const quotaRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: chatJson.conversation_id,
        prompt: "Second turn during quota exhaustion",
      }),
    }),
    env,
    mockGemini
  );
  assert.equal(quotaRes.status, 429);
  assert.equal(((await quotaRes.json()) as { code: string }).code, "AI_QUOTA_EXHAUSTED");

  const turnsRes = await handleWorkerRequest(
    new Request(
      `https://aci-test.stassenaci.workers.dev/v1/chat/conversations/${chatJson.conversation_id}/turns`,
      { headers: { Authorization: `Bearer ${sessionToken}` } }
    ),
    env
  );
  assert.equal(turnsRes.status, 200);
  const turnsJson = (await turnsRes.json()) as { turns: Array<{ role: string }> };
  assert.equal(turnsJson.turns.length, 2);

  const creationsRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/creations", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(creationsRes.status, 200);
  const creationsJson = (await creationsRes.json()) as { items: Array<{ id: string }> };
  assert.equal(creationsJson.items.length, 1);
});
