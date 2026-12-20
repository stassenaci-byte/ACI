import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createMockR2Bucket, createTestEnv } from "./helpers/sqliteD1.js";
async function bootstrapOwner(env) {
    const res = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "owner@aci.local",
            password: "strong-owner-passphrase-123",
            bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
        }),
    }), env);
    assert.equal(res.status, 201);
    const body = (await res.json());
    return { ownerId: body.owner.id, sessionToken: body.session_token };
}
test("Autonomous Storage Manager detects drift, cleans only expired temp files, rebuilds derived artifacts, quarantines safely, and learns procedural policies", async () => {
    const { env, db } = createTestEnv();
    const { ownerId, sessionToken } = await bootstrapOwner(env);
    // 1. Upload two identical ORIGINAL_FILES (duplicate detection — never auto-deleted)
    for (const name of ["personal-original.md", "personal-copy.md"]) {
        const up = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=${name}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/markdown" },
            body: "Important personal research notes on robotics and autonomy.",
        }), env);
        assert.equal(up.status, 201);
    }
    // 2. Upload an expired temporary file to DERIVED_FILES (safe to auto-clean)
    const tempRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=scratch-cache.txt&bucket=DERIVED_FILES&artifact_kind=temp&ttl_seconds=60", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/plain" },
        body: "ephemeral-temp-payload",
    }), env);
    assert.equal(tempRes.status, 201);
    const tempJson = (await tempRes.json());
    await env.DERIVED_FILES.put(tempJson.file.r2_key, "ephemeral-temp-payload", {
        httpMetadata: { contentType: "text/plain" },
        customMetadata: {
            owner_id: ownerId,
            artifact_kind: "temp",
            expires_at: String(Date.now() - 10_000),
        },
    });
    // 3. Seed an orphaned personal object directly in ORIGINAL_FILES (must NOT be auto-deleted!)
    const orphanKey = `owners/${ownerId}/uploads/orphan-obj/keepsake.txt`;
    await env.ORIGINAL_FILES.put(orphanKey, "unique-unindexed-keepsake");
    // 4. Seed a missing original D1 row (must be safely quarantined, NOT deleted)
    const oldNow = Date.now() - 60_000;
    db.raw
        .prepare(`INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'android_upload', NULL, NULL, 'ORIGINAL_FILES', ?, 'vanished.txt', 'text/plain', 42, NULL, 'ingested', NULL, ?, ?)`)
        .run("missing-orig-1", ownerId, `owners/${ownerId}/uploads/missing-orig-1/vanished.txt`, oldNow, oldNow);
    // 5. Seed an ingested original linked to drive_file_id='drv-src-1' + a missing derived row that can be rebuilt!
    const origWithDrive = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=source-doc.md", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/markdown" },
        body: "# Source Doc\nKey experimental results preserved safely.",
    }), env);
    assert.equal(origWithDrive.status, 201);
    const origDriveJson = (await origWithDrive.json());
    db.raw
        .prepare("UPDATE files SET drive_file_id = ? WHERE id = ?")
        .run("drv-src-1", origDriveJson.file.id);
    db.raw
        .prepare(`INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'derived', 1, 'drv-src-1', 'DERIVED_FILES', ?, 'source-doc-summary.txt', 'text/plain', 10, NULL, 'ingested', NULL, ?, ?)`)
        .run("rebuilt-der-1", ownerId, `owners/${ownerId}/derived/rebuilt-der-1/source-doc-summary.txt`, oldNow, oldNow);
    // 6. Seed stale Drive sync lock, expired Drive upload session, and stale-locked background job
    db.raw
        .prepare(`INSERT INTO drive_sync_state (id, owner_id, slot_index, sync_status, updated_at)
       VALUES ('dss-1', ?, 1, 'syncing', ?)`)
        .run(ownerId, Date.now() - 30 * 60 * 1000);
    db.raw
        .prepare(`INSERT INTO drive_upload_sessions (
         id, owner_id, slot_index, file_name, mime_type, total_size_bytes, bytes_uploaded,
         upload_uri_ciphertext, upload_uri_iv, status, expires_at, created_at, updated_at
       ) VALUES ('dus-exp-1', ?, 1, 'big.zip', 'application/zip', 1000, 100, 'c', 'iv', 'active', ?, ?, ?)`)
        .run(ownerId, Date.now() - 5_000, oldNow, oldNow);
    db.raw
        .prepare(`INSERT INTO background_jobs (
         id, owner_id, job_type, idempotency_key, status, payload_json,
         attempt_count, max_attempts, locked_until, created_at, updated_at
       ) VALUES ('stale-job-1', ?, 'drive_sync', 'k-stale-1', 'running', '{}', 1, 3, ?, ?, ?)`)
        .run(ownerId, Date.now() - 5_000, oldNow, oldNow);
    // Status pre-check
    const preStatusRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/status", {
        headers: { Authorization: `Bearer ${sessionToken}` },
    }), env);
    assert.equal(preStatusRes.status, 200);
    const preStatus = (await preStatusRes.json());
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
    const maintRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/maintain", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ idempotency_key: "maint-test-run-1" }),
    }), env);
    assert.equal(maintRes.status, 200);
    const maintJson = (await maintRes.json());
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
    assert.equal(await env.DERIVED_FILES.head(tempJson.file.r2_key), null);
    assert.notEqual(await env.ORIGINAL_FILES.head(orphanKey), null);
    const rebuiltObj = await env.DERIVED_FILES.get(`owners/${ownerId}/derived/rebuilt-der-1/source-doc-summary.txt`);
    assert.ok(rebuiltObj);
    assert.match(await rebuiltObj.text(), /Key experimental results preserved safely/);
    const quarantinedRow = db.raw
        .prepare("SELECT processing_status, processing_error FROM files WHERE id = 'missing-orig-1'")
        .get();
    assert.equal(quarantinedRow.processing_status, "failed");
    assert.match(quarantinedRow.processing_error, /^\[QUARANTINED\]/);
    // Audit endpoint returns episodic event, procedural policies, and completed job
    const auditRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/audit", {
        headers: { Authorization: `Bearer ${sessionToken}` },
    }), env);
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json());
    assert.ok(auditJson.episodic_events.some((e) => e.id === maintJson.episodic_record_id));
    assert.ok(auditJson.procedural_policies.length >= 2);
    assert.ok(auditJson.recent_maintenance_jobs.some((j) => j.id === maintJson.job_id && j.status === "completed"));
});
test("Manual file quarantine preserves object, restore verifies SHA-256, and checksum tampering fails closed", async () => {
    const { env } = createTestEnv();
    const { sessionToken } = await bootstrapOwner(env);
    const up = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=verified.txt", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "text/plain" },
        body: "authentic-payload",
    }), env);
    assert.equal(up.status, 201);
    const upJson = (await up.json());
    const quar = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/quarantine`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Manual operator inspection" }),
    }), env);
    assert.equal(quar.status, 200);
    const quarJson = (await quar.json());
    assert.equal(quarJson.file.processing_status, "failed");
    assert.match(quarJson.file.processing_error, /Manual operator inspection/);
    assert.notEqual(await env.ORIGINAL_FILES.head(upJson.file.r2_key), null);
    // Valid restore verifies SHA-256 and marks ingested
    const restoreOk = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
    }), env);
    assert.equal(restoreOk.status, 200);
    assert.equal((await restoreOk.json()).file.processing_status, "ingested");
    // Tamper R2 object bytes -> restore rejects with 409 CHECKSUM_MISMATCH & re-quarantines
    await env.ORIGINAL_FILES.put(upJson.file.r2_key, "tampered-payload");
    const restoreBad = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/storage/files/${upJson.file.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
    }), env);
    assert.equal(restoreBad.status, 409);
    assert.equal((await restoreBad.json()).code, "CHECKSUM_MISMATCH");
});
test("Cross-service resilience: R2 bucket outage during chat generation falls back to D1 without losing Gemini reply or corrupting existing history on quota exhaustion", async () => {
    const { env } = createTestEnv({
        GEMINI_API_KEY: "test-gemini-key",
        CREATIONS_BUCKET: createMockR2Bucket({ failOn: ["put"] }),
    });
    const { sessionToken } = await bootstrapOwner(env);
    let quotaExhausted = false;
    const mockGemini = async (input) => {
        const url = String(input);
        assert.ok(url.includes("generativelanguage.googleapis.com"));
        if (quotaExhausted) {
            return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "45" } });
        }
        return new Response(JSON.stringify({
            candidates: [
                {
                    content: { parts: [{ text: "Resilient reply preserved despite R2 outage." }] },
                    finishReason: "STOP",
                },
            ],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    // Turn 1 hits R2 CREATIONS_BUCKET outage while saving creation -> chat still succeeds 200 & saves D1 fallback!
    const chatRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            prompt: "Draft resilience plan",
            save_as_creation: { title: "Outage Resilient Plan", category: "document" },
        }),
    }), env, mockGemini);
    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json());
    assert.equal(chatJson.reply, "Resilient reply preserved despite R2 outage.");
    assert.equal(chatJson.saved_creation.title, "Outage Resilient Plan");
    assert.equal(chatJson.saved_creation.r2_bucket, null);
    assert.equal(chatJson.saved_creation.r2_key, null);
    assert.ok(chatJson.warnings.some((w) => w.includes("CREATIONS_BUCKET")));
    // Turn 2 triggers Gemini 429 quota exhaustion -> existing conversation & creation remain uncorrupted
    quotaExhausted = true;
    const quotaRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            conversation_id: chatJson.conversation_id,
            prompt: "Second turn during quota exhaustion",
        }),
    }), env, mockGemini);
    assert.equal(quotaRes.status, 429);
    assert.equal((await quotaRes.json()).code, "AI_QUOTA_EXHAUSTED");
    const turnsRes = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/chat/conversations/${chatJson.conversation_id}/turns`, { headers: { Authorization: `Bearer ${sessionToken}` } }), env);
    assert.equal(turnsRes.status, 200);
    const turnsJson = (await turnsRes.json());
    assert.equal(turnsJson.turns.length, 2);
    const creationsRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/creations", {
        headers: { Authorization: `Bearer ${sessionToken}` },
    }), env);
    assert.equal(creationsRes.status, 200);
    const creationsJson = (await creationsRes.json());
    assert.equal(creationsJson.items.length, 1);
});
test("R2-independent mode: missing R2 bindings return honest 503 errors while preserving D1, Drive, quarantine, audit, and creation fallback", async () => {
    const { env, db } = createTestEnv({
        ORIGINAL_FILES: undefined,
        DERIVED_FILES: undefined,
        CREATIONS_BUCKET: undefined,
        GEMINI_API_KEY: "test-gemini-key",
    });
    const { ownerId, sessionToken } = await bootstrapOwner(env);
    const headers = { Authorization: `Bearer ${sessionToken}` };
    // 1. Health reports 200 ok with R2 optional & unconfigured
    const healthRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/health"), env);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json());
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.d1_ready, true);
    assert.equal(healthJson.r2_ready, false);
    assert.equal(healthJson.r2_optional, true);
    assert.equal(healthJson.checks.r2.status, "unconfigured");
    assert.equal(healthJson.checks.r2.configured, false);
    // 2. Presign & direct upload fail cleanly with 503 R2_NOT_CONFIGURED and leave zero orphan D1 rows
    const presignRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/presign", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ file_name: "notes.txt", mime_type: "text/plain", size_bytes: 5 }),
    }), env);
    assert.equal(presignRes.status, 503);
    assert.equal((await presignRes.json()).code, "R2_NOT_CONFIGURED");
    const directUpRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=direct.txt", {
        method: "POST",
        headers: { ...headers, "Content-Type": "text/plain" },
        body: "hello",
    }), env);
    assert.equal(directUpRes.status, 503);
    assert.equal((await directUpRes.json()).code, "R2_NOT_CONFIGURED");
    const emptyListRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files", { headers }), env);
    assert.equal(emptyListRes.status, 200);
    assert.equal((await emptyListRes.json()).items.length, 0);
    // 3. Seed an existing ingested original and a pending upload slot
    const now = Date.now();
    db.raw
        .prepare(`INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'android_upload', NULL, NULL, 'ORIGINAL_FILES', ?, 'keepsake.md', 'text/markdown', 12, 'abc123', 'ingested', NULL, ?, ?)`)
        .run("orig-unbound-1", ownerId, `owners/${ownerId}/uploads/orig-unbound-1/keepsake.md`, now, now);
    db.raw
        .prepare(`INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, 'android_upload', NULL, NULL, 'ORIGINAL_FILES', ?, 'queued.txt', 'text/plain', 5, NULL, 'pending', NULL, ?, ?)`)
        .run("pend-unbound-1", ownerId, `owners/${ownerId}/uploads/pend-unbound-1/queued.txt`, now, now);
    // PUT upload while R2 unbound returns 503 and preserves 'pending' status (retryable later)
    const putRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/pend-unbound-1/upload", {
        method: "PUT",
        headers: { ...headers, "Content-Type": "text/plain" },
        body: "hello",
    }), env);
    assert.equal(putRes.status, 503);
    assert.equal((await putRes.json()).code, "R2_NOT_CONFIGURED");
    const pendRow = db.raw
        .prepare("SELECT processing_status FROM files WHERE id = 'pend-unbound-1'")
        .get();
    assert.equal(pendRow.processing_status, "pending");
    // GET metadata succeeds honestly with storage.bound=false
    const metaRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/orig-unbound-1", { headers }), env);
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json());
    assert.equal(metaJson.storage.bound, false);
    assert.equal(metaJson.storage.present, false);
    // Download, delete, and temp cleanup fail honestly with 503 R2_NOT_CONFIGURED without deleting D1 rows
    const dlRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/orig-unbound-1/download", { headers }), env);
    assert.equal(dlRes.status, 503);
    assert.equal((await dlRes.json()).code, "R2_NOT_CONFIGURED");
    const delRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/orig-unbound-1", {
        method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, confirm_file_id: "orig-unbound-1" }),
    }), env);
    assert.equal(delRes.status, 503);
    assert.equal((await delRes.json()).code, "R2_NOT_CONFIGURED");
    const cleanupRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/files/cleanup-temp", {
        method: "POST",
        headers,
    }), env);
    assert.equal(cleanupRes.status, 503);
    assert.equal((await cleanupRes.json()).code, "R2_NOT_CONFIGURED");
    // 4. Storage health, maintenance, quarantine, restore, and audit remain safe and truthful
    const statusRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/status", { headers }), env);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json());
    assert.equal(statusJson.health_status, "healthy");
    assert.equal(statusJson.buckets.ORIGINAL_FILES?.bound, false);
    assert.equal(statusJson.buckets.DERIVED_FILES?.bound, false);
    assert.equal(statusJson.buckets.CREATIONS_BUCKET?.bound, false);
    assert.deepEqual(statusJson.anomalies.missing_r2_file_ids, []);
    assert.ok(statusJson.warnings.some((w) => /not bound/i.test(w)));
    const maintRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/maintain", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ idempotency_key: "maint-no-r2-1" }),
    }), env);
    assert.equal(maintRes.status, 200);
    const maintJson = (await maintRes.json());
    assert.deepEqual(maintJson.actions.quarantined_file_ids, []);
    assert.equal(maintJson.actions.cleaned_expired_temp_count, 0);
    assert.equal(maintJson.post_check_health.health_status, "healthy");
    const quarRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/files/orig-unbound-1/quarantine", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Manual review while R2 disabled" }),
    }), env);
    assert.equal(quarRes.status, 200);
    assert.equal((await quarRes.json()).file.processing_status, "failed");
    const restoreRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/files/orig-unbound-1/restore", {
        method: "POST",
        headers,
    }), env);
    assert.equal(restoreRes.status, 503);
    assert.equal((await restoreRes.json()).code, "R2_NOT_CONFIGURED");
    const auditRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/storage/audit", { headers }), env);
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json());
    assert.ok(auditJson.episodic_events.length >= 2);
    assert.ok(auditJson.recent_maintenance_jobs.some((j) => j.status === "completed"));
    // 5. Gemini chat save_as_creation falls back safely to D1 with explicit warning
    const mockGemini = async () => new Response(JSON.stringify({
        candidates: [
            {
                content: { parts: [{ text: "Saved without R2." }] },
                finishReason: "STOP",
            },
        ],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 4, totalTokenCount: 9 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    const chatRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
            prompt: "Create note without R2",
            save_as_creation: { title: "D1 Only Creation", category: "document" },
        }),
    }), env, mockGemini);
    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json());
    assert.equal(chatJson.saved_creation.r2_bucket, null);
    assert.equal(chatJson.saved_creation.r2_key, null);
    assert.ok(chatJson.warnings.some((w) => w.includes("CREATIONS_BUCKET") && /not bound/i.test(w)));
    // D1-only creation download returns honest 404 CREATION_ARTIFACT_NOT_FOUND; delete succeeds cleanly
    const dlCreationRes = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/creations/${chatJson.saved_creation.id}/download`, { headers }), env);
    assert.equal(dlCreationRes.status, 404);
    assert.equal((await dlCreationRes.json()).code, "CREATION_ARTIFACT_NOT_FOUND");
    const delCreationRes = await handleWorkerRequest(new Request(`https://aci-test.stassenaci.workers.dev/v1/creations/${chatJson.saved_creation.id}`, {
        method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, confirm_creation_id: chatJson.saved_creation.id }),
    }), env);
    assert.equal(delCreationRes.status, 200);
    // Deleting a creation that references an R2 object while CREATIONS_BUCKET is unbound returns 503 and preserves D1 row
    db.raw
        .prepare(`INSERT INTO creations (
         id, owner_id, title, category, summary, r2_bucket, r2_key, current_version, created_at, updated_at
       ) VALUES ('crt-r2-ref', ?, 'Bound Ref', 'document', 'Needs R2', 'CREATIONS_BUCKET', ?, 1, ?, ?)`)
        .run(ownerId, `owners/${ownerId}/creations/crt-r2-ref/v1/ref.md`, now, now);
    const delRefRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/creations/crt-r2-ref", {
        method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, confirm_creation_id: "crt-r2-ref" }),
    }), env);
    assert.equal(delRefRes.status, 503);
    assert.equal((await delRefRes.json()).code, "R2_NOT_CONFIGURED");
    assert.ok(db.raw.prepare("SELECT id FROM creations WHERE id = 'crt-r2-ref'").get());
    // 6. Google Drive slots endpoint stays functional without R2
    const driveSlotsRes = await handleWorkerRequest(new Request("https://aci-test.stassenaci.workers.dev/v1/drive/slots", { headers }), env);
    assert.equal(driveSlotsRes.status, 200);
});
//# sourceMappingURL=storage_manager.test.js.map