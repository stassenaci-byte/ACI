import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createSignedUploadToken, assertOwnerScopedKey } from "../src/storage/r2.js";
import { createMockR2Bucket, createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwnerAndLogin(
  env: Parameters<typeof handleWorkerRequest>[1]
): Promise<{ ownerId: string; sessionToken: string }> {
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
  const body = (await res.json()) as {
    owner: { id: string };
    session_token: string;
  };
  return { ownerId: body.owner.id, sessionToken: body.session_token };
}

test("Presigned R2 upload, metadata head verification, streaming download, and replay protection", async () => {
  const { env, db } = createTestEnv();
  const { ownerId, sessionToken } = await bootstrapOwnerAndLogin(env);

  const payloadText = "ACI Phase 1 Cloudflare R2 uploaded document content.";
  const payloadBytes = new TextEncoder().encode(payloadText);

  // Path separators in file_name must be rejected with 400 INVALID_FILENAME
  const badPathRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/presign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file_name: "../architecture/notes?.md",
        mime_type: "text/markdown",
        size_bytes: payloadBytes.byteLength,
      }),
    }),
    env
  );
  assert.equal(badPathRes.status, 400);
  assert.equal(((await badPathRes.json()) as { code: string }).code, "INVALID_FILENAME");

  // 1. Presign upload slot (special characters like spaces and '?' are sanitized safely)
  const presignRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/presign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file_name: "architecture notes?.md",
        mime_type: "text/markdown",
        size_bytes: payloadBytes.byteLength,
      }),
    }),
    env
  );
  assert.equal(presignRes.status, 201);
  const presign = (await presignRes.json()) as {
    file_id: string;
    r2_bucket: string;
    r2_key: string;
    upload_url: string;
    method: string;
    expires_at: number;
  };
  assert.equal(presign.method, "PUT");
  assert.equal(presign.r2_bucket, "ORIGINAL_FILES");
  assert.ok(presign.r2_key.startsWith(`owners/${ownerId}/uploads/${presign.file_id}/`));
  assert.ok(!presign.r2_key.includes(".."));
  assert.ok(presign.r2_key.endsWith("/architecture_notes_.md"));
  assert.ok(presign.upload_url.startsWith(`https://aci-test.stassenaci.workers.dev/v1/files/${presign.file_id}/upload?token=`));

  // Verify wrong size via signed upload URL fails cleanly with 400 UPLOAD_SIZE_MISMATCH
  const badSizeRes = await handleWorkerRequest(
    new Request(presign.upload_url, {
      method: "PUT",
      headers: { "Content-Type": "text/markdown" },
      body: "too-short",
    }),
    env
  );
  assert.equal(badSizeRes.status, 400);
  const badSizeBody = (await badSizeRes.json()) as { code: string };
  assert.equal(badSizeBody.code, "UPLOAD_SIZE_MISMATCH");

  // Verify mismatched content-length / body length handling during upload
  const headerMismatchRes = await handleWorkerRequest(
    new Request(presign.upload_url, {
      method: "PUT",
      headers: {
        "Content-Type": "text/markdown",
        "Content-Length": String(payloadBytes.byteLength + 100),
      },
      body: payloadBytes,
    }),
    env
  );
  assert.equal(headerMismatchRes.status, 400);
  const headerMismatchBody = (await headerMismatchRes.json()) as { code: string };
  assert.equal(headerMismatchBody.code, "UPLOAD_SIZE_MISMATCH");

  // Re-presign cleanly after failed attempt marked pending slot as failed
  const presignRes2 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/presign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file_name: "architecture-notes.md",
        mime_type: "text/markdown",
        size_bytes: payloadBytes.byteLength,
      }),
    }),
    env
  );
  assert.equal(presignRes2.status, 201);
  const presign2 = (await presignRes2.json()) as typeof presign;

  // 2. Upload via signed URL without needing Bearer header
  const putRes = await handleWorkerRequest(
    new Request(presign2.upload_url, {
      method: "PUT",
      headers: { "Content-Type": "text/markdown" },
      body: payloadBytes,
    }),
    env
  );
  assert.equal(putRes.status, 200);
  const putJson = (await putRes.json()) as {
    file: {
      id: string;
      processing_status: string;
      size_bytes: number;
      sha256_hex: string;
    };
  };
  assert.equal(putJson.file.id, presign2.file_id);
  assert.equal(putJson.file.processing_status, "ingested");
  assert.equal(putJson.file.size_bytes, payloadBytes.byteLength);
  assert.match(putJson.file.sha256_hex, /^[0-9a-f]{64}$/);

  // 3. Replaying the single-use signed URL must fail (409 UPLOAD_ALREADY_COMPLETED)
  const replayRes = await handleWorkerRequest(
    new Request(presign2.upload_url, {
      method: "PUT",
      headers: { "Content-Type": "text/markdown" },
      body: payloadBytes,
    }),
    env
  );
  assert.equal(replayRes.status, 409);
  const replayBody = (await replayRes.json()) as { code: string };
  assert.equal(replayBody.code, "UPLOAD_ALREADY_COMPLETED");

  // 4. List & Metadata head check
  const listRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files?bucket=ORIGINAL_FILES&status=ingested", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { items: Array<{ id: string }> };
  assert.deepEqual(listJson.items.map((i) => i.id), [presign2.file_id]);

  const metaRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${presign2.file_id}`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(metaRes.status, 200);
  const metaJson = (await metaRes.json()) as {
    file: { id: string; sha256_hex: string };
    storage: { bucket: string; present: boolean; size_bytes: number };
  };
  assert.equal(metaJson.storage.bucket, "ORIGINAL_FILES");
  assert.equal(metaJson.storage.present, true);
  assert.equal(metaJson.storage.size_bytes, payloadBytes.byteLength);

  // 5. Streaming download & security headers
  const downloadRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${presign2.file_id}/download`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(downloadRes.status, 200);
  assert.equal(downloadRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(downloadRes.headers.get("Cache-Control"), "no-store");
  assert.equal(downloadRes.headers.get("X-ACI-SHA256"), putJson.file.sha256_hex);
  assert.match(downloadRes.headers.get("Content-Disposition") ?? "", /architecture-notes\.md/);
  assert.equal(await downloadRes.text(), payloadText);

  // Verify database row persisted cleanly
  const row = db.raw
    .prepare("SELECT processing_status, sha256_hex FROM files WHERE id = ?")
    .get(presign2.file_id) as { processing_status: string; sha256_hex: string };
  assert.equal(row.processing_status, "ingested");
  assert.equal(row.sha256_hex, putJson.file.sha256_hex);
});

test("Direct multipart upload, temporary artifact expiration & cleanup, and deletion confirmation guard", async () => {
  const { env } = createTestEnv();
  const { ownerId, sessionToken } = await bootstrapOwnerAndLogin(env);

  // 1. Multipart upload to ORIGINAL_FILES
  const form = new FormData();
  form.append("file", new File(["hello-multipart"], "photo-note.txt", { type: "text/plain" }));
  form.append("bucket", "ORIGINAL_FILES");

  const directRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: form,
    }),
    env
  );
  assert.equal(directRes.status, 201);
  const directJson = (await directRes.json()) as { file: { id: string; r2_key: string } };
  assert.ok(directJson.file.r2_key.startsWith(`owners/${ownerId}/uploads/${directJson.file.id}/`));

  // 2. Delete without explicit confirmation fails (400 DELETE_CONFIRMATION_REQUIRED)
  const unconfirmedDel = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${directJson.file.id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: false }),
    }),
    env
  );
  assert.equal(unconfirmedDel.status, 400);
  const unconfirmedBody = (await unconfirmedDel.json()) as { code: string };
  assert.equal(unconfirmedBody.code, "DELETE_CONFIRMATION_REQUIRED");

  // 3. Confirmed delete removes both R2 object and D1 row
  const confirmedDel = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${directJson.file.id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true, confirm_file_id: directJson.file.id }),
    }),
    env
  );
  assert.equal(confirmedDel.status, 200);
  assert.equal(await env.ORIGINAL_FILES!.head(directJson.file.r2_key), null);

  const afterDelMeta = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${directJson.file.id}`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(afterDelMeta.status, 404);

  // 4. Temporary artifact uploaded to DERIVED_FILES with past expires_at is rejected and purged
  const tempRes = await handleWorkerRequest(
    new Request(
      "https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=scratch.txt&bucket=DERIVED_FILES&artifact_kind=temp&ttl_seconds=60",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          "Content-Type": "text/plain",
        },
        body: "temporary-scratch-buffer",
      }
    ),
    env
  );
  assert.equal(tempRes.status, 201);
  const tempJson = (await tempRes.json()) as { file: { id: string; r2_key: string } };
  assert.ok(tempJson.file.r2_key.startsWith(`owners/${ownerId}/temp/${tempJson.file.id}/`));

  // Overwrite mock object's customMetadata.expires_at into the past to simulate TTL expiration
  await env.DERIVED_FILES!.put(tempJson.file.r2_key, "temporary-scratch-buffer", {
    httpMetadata: { contentType: "text/plain" },
    customMetadata: {
      owner_id: ownerId,
      artifact_kind: "temp",
      expires_at: String(Date.now() - 5000),
    },
  });

  const cleanupRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/cleanup-temp", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(cleanupRes.status, 200);
  const cleanupJson = (await cleanupRes.json()) as {
    cleaned_count: number;
    d1_records_removed: number;
    deleted_keys: string[];
  };
  assert.equal(cleanupJson.cleaned_count, 1);
  assert.equal(cleanupJson.d1_records_removed, 1);
  assert.deepEqual(cleanupJson.deleted_keys, [tempJson.file.r2_key]);
  assert.equal(await env.DERIVED_FILES!.head(tempJson.file.r2_key), null);
});

test("Missing R2 object is reported accurately and unbound buckets fail safely with 503", async () => {
  const { env } = createTestEnv();
  const { sessionToken } = await bootstrapOwnerAndLogin(env);

  // Upload a valid file, then manually remove the object from R2 while keeping D1 row
  const upRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=lost.txt", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "text/plain",
      },
      body: "lost-content",
    }),
    env
  );
  assert.equal(upRes.status, 201);
  const upJson = (await upRes.json()) as { file: { id: string; r2_key: string } };
  await env.ORIGINAL_FILES!.delete(upJson.file.r2_key);

  const metaRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${upJson.file.id}`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(metaRes.status, 200);
  const metaJson = (await metaRes.json()) as { storage: { present: boolean } };
  assert.equal(metaJson.storage.present, false);

  const dlRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${upJson.file.id}/download`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(dlRes.status, 404);
  const dlBody = (await dlRes.json()) as { code: string };
  assert.equal(dlBody.code, "R2_OBJECT_NOT_FOUND");

  // Unknown file ID returns 404 FILE_NOT_FOUND
  const unknownRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/nonexistent-id-123", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(unknownRes.status, 404);

  // Unbound R2 bucket returns 503 R2_NOT_CONFIGURED on presign/upload/download
  const unboundEnv = { ...env, ORIGINAL_FILES: undefined };
  const unboundPresign = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/presign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file_name: "a.txt", mime_type: "text/plain", size_bytes: 5 }),
    }),
    unboundEnv
  );
  assert.equal(unboundPresign.status, 503);
  const unboundBody = (await unboundPresign.json()) as { code: string };
  assert.equal(unboundBody.code, "R2_NOT_CONFIGURED");

  const unboundDl = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${upJson.file.id}/download`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    unboundEnv
  );
  assert.equal(unboundDl.status, 503);
});

test("Strict owner isolation, forged key rejection, and tampered/expired signed token rejection", async () => {
  const { env, db } = createTestEnv();
  const { ownerId: ownerAId, sessionToken: tokenA } = await bootstrapOwnerAndLogin(env);

  // Create a second isolated owner environment sharing the same R2 buckets
  const { env: envB } = createTestEnv({
    ORIGINAL_FILES: env.ORIGINAL_FILES,
    DERIVED_FILES: env.DERIVED_FILES,
    CREATIONS_BUCKET: env.CREATIONS_BUCKET,
  });
  const { ownerId: ownerBId, sessionToken: tokenB } = await bootstrapOwnerAndLogin(envB);
  assert.notEqual(ownerAId, ownerBId);

  const now = Date.now();

  // Owner B uploads a confidential file into the shared R2 bucket
  const upB = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=secret-b.txt", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenB}`,
        "Content-Type": "text/plain",
      },
      body: "owner-b-private-secret",
    }),
    envB
  );
  assert.equal(upB.status, 201);
  const upBJson = (await upB.json()) as { file: { id: string; r2_key: string } };

  // Owner A cannot list, inspect, download, or delete Owner B's file
  const listA = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files", {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  assert.equal(listA.status, 200);
  assert.deepEqual(((await listA.json()) as { items: unknown[] }).items, []);

  for (const [method, path, body] of [
    ["GET", `/v1/files/${upBJson.file.id}`, undefined],
    ["GET", `/v1/files/${upBJson.file.id}/download`, undefined],
    [
      "DELETE",
      `/v1/files/${upBJson.file.id}`,
      JSON.stringify({ confirm: true, confirm_file_id: upBJson.file.id }),
    ],
  ] as const) {
    const res = await handleWorkerRequest(
      new Request(`https://aci-test.stassenaci.workers.dev${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${tokenA}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body,
      }),
      env
    );
    assert.equal(res.status, 404, `Cross-owner ${method} ${path} should return 404`);
  }

  // Even if a forged D1 row owned by Owner A points to Owner B's R2 key prefix, assertOwnerScopedKey blocks it with 403!
  db.raw
    .prepare(
      `INSERT INTO files (
         id, owner_id, source_type, r2_bucket, r2_key, original_filename, mime_type, size_bytes, processing_status, created_at, updated_at
       ) VALUES (?, ?, 'android_upload', 'ORIGINAL_FILES', ?, 'forged.txt', 'text/plain', 10, 'ingested', ?, ?)`
    )
    .run("forged-file-a", ownerAId, upBJson.file.r2_key, now, now);

  const forgedDownload = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/forged-file-a/download", {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  assert.equal(forgedDownload.status, 403);
  const forgedBody = (await forgedDownload.json()) as { code: string };
  assert.equal(forgedBody.code, "FORBIDDEN_R2_KEY");

  // assertOwnerScopedKey rejects traversal & cross-owner prefixes directly
  assert.throws(() => assertOwnerScopedKey(ownerAId, "../etc/passwd"));
  assert.throws(() => assertOwnerScopedKey(ownerAId, `/owners/${ownerAId}/uploads/1/a.txt`));
  assert.throws(() => assertOwnerScopedKey(ownerAId, `owners/${ownerBId}/uploads/1/a.txt`));

  // Tampered & expired signed upload tokens are rejected with 401
  const expiredToken = await createSignedUploadToken(env, {
    fid: "f-exp",
    oid: ownerAId,
    bkt: "ORIGINAL_FILES",
    key: `owners/${ownerAId}/uploads/f-exp/a.txt`,
    size: 3,
    mime: "text/plain",
    exp: Date.now() - 10_000,
  });
  const expiredRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/f-exp/upload?token=${encodeURIComponent(expiredToken)}`, {
      method: "PUT",
      body: "abc",
    }),
    env
  );
  assert.equal(expiredRes.status, 401);
  assert.equal(((await expiredRes.json()) as { code: string }).code, "UPLOAD_TOKEN_EXPIRED");

  const tamperedRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/f-exp/upload?token=${encodeURIComponent(expiredToken)}tampered`, {
      method: "PUT",
      body: "abc",
    }),
    env
  );
  assert.equal(tamperedRes.status, 401);
  assert.equal(((await tamperedRes.json()) as { code: string }).code, "INVALID_UPLOAD_TOKEN");
});

test("R2 failure handling marks failed uploads, preserves D1 rows on failed deletes, and never leaks secrets", async () => {
  const { env } = createTestEnv({
    ORIGINAL_FILES: createMockR2Bucket({ failOn: ["put"] }),
  });
  const { sessionToken } = await bootstrapOwnerAndLogin(env);

  // Put outage during upload -> 502 R2_OPERATION_FAILED, marks D1 status='failed', no secret leak
  const failedUp = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=fail.txt", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "text/plain",
      },
      body: "hello",
    }),
    env
  );
  assert.equal(failedUp.status, 502);
  const failedText = await failedUp.text();
  assert.match(failedText, /R2_OPERATION_FAILED/);
  assert.ok(!failedText.includes(env.TOKEN_ENCRYPTION_KEY!));

  const listAfterFail = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files?status=failed", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  const failedItems = ((await listAfterFail.json()) as { items: Array<{ processing_status: string }> }).items;
  assert.equal(failedItems.length, 1);
  assert.equal(failedItems[0]?.processing_status, "failed");

  // Delete outage preserves D1 row so state does not silently desync
  const deleteOutageEnv = {
    ...env,
    ORIGINAL_FILES: createMockR2Bucket({ failOn: ["delete"] }),
  };
  const upOk = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/files/upload?file_name=keep-on-fail.txt", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "text/plain",
      },
      body: "persist",
    }),
    deleteOutageEnv
  );
  assert.equal(upOk.status, 201);
  const upOkJson = (await upOk.json()) as { file: { id: string } };

  const failedDel = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${upOkJson.file.id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true, confirm_file_id: upOkJson.file.id }),
    }),
    deleteOutageEnv
  );
  assert.equal(failedDel.status, 502);

  // Record still exists in D1 after failed R2 delete
  const stillThere = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/files/${upOkJson.file.id}`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    deleteOutageEnv
  );
  assert.equal(stillThere.status, 200);
});

test("Gemini chat save_as_creation writes versioned artifact to CREATIONS_BUCKET and supports download/delete without duplicating Drive storage", async () => {
  const { env } = createTestEnv({ GEMINI_API_KEY: "test-gemini-key" });
  const { ownerId, sessionToken } = await bootstrapOwnerAndLogin(env);

  const mockGeminiFetch: typeof fetch = async (input) => {
    const url = String(input);
    assert.ok(url.includes("generativelanguage.googleapis.com"));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "# Generated Spec\n\nStored cleanly in CREATIONS_BUCKET." }],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 12, totalTokenCount: 22 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const chatRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt: "Draft a brief spec",
        save_as_creation: {
          title: "Phase 1 R2 Spec",
          category: "document",
        },
      }),
    }),
    env,
    mockGeminiFetch
  );
  assert.equal(chatRes.status, 200);
  const chatJson = (await chatRes.json()) as {
    saved_creation: {
      id: string;
      title: string;
      r2_bucket: string;
      r2_key: string;
    };
  };
  assert.equal(chatJson.saved_creation.r2_bucket, "CREATIONS_BUCKET");
  assert.ok(
    chatJson.saved_creation.r2_key.startsWith(
      `owners/${ownerId}/creations/${chatJson.saved_creation.id}/v1/`
    )
  );

  // Confirm ORIGINAL_FILES & DERIVED_FILES were untouched (zero unnecessary storage duplication)
  assert.equal((await env.ORIGINAL_FILES!.list()).objects.length, 0);
  assert.equal((await env.DERIVED_FILES!.list()).objects.length, 0);

  // Detail & Download creation artifact
  const detailRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/creations/${chatJson.saved_creation.id}`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(detailRes.status, 200);
  const detailJson = (await detailRes.json()) as {
    creation: { id: string; current_version: number; r2_key: string };
    versions: Array<{ version_number: number; checksum_sha256: string }>;
  };
  assert.equal(detailJson.creation.current_version, 1);
  assert.equal(detailJson.versions.length, 1);
  assert.match(detailJson.versions[0]!.checksum_sha256, /^[0-9a-f]{64}$/);

  const dlRes = await handleWorkerRequest(
    new Request(
      `https://aci-test.stassenaci.workers.dev/v1/creations/${chatJson.saved_creation.id}/download`,
      { headers: { Authorization: `Bearer ${sessionToken}` } }
    ),
    env
  );
  assert.equal(dlRes.status, 200);
  assert.equal(await dlRes.text(), "# Generated Spec\n\nStored cleanly in CREATIONS_BUCKET.");

  // Delete creation with confirmation cleans up CREATIONS_BUCKET and D1
  const delRes = await handleWorkerRequest(
    new Request(`https://aci-test.stassenaci.workers.dev/v1/creations/${chatJson.saved_creation.id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        confirm: true,
        confirm_creation_id: chatJson.saved_creation.id,
      }),
    }),
    env
  );
  assert.equal(delRes.status, 200);
  const delJson = (await delRes.json()) as { deleted: boolean; deleted_object_count: number };
  assert.equal(delJson.deleted, true);
  assert.equal(delJson.deleted_object_count, 1);
  assert.equal(await env.CREATIONS_BUCKET!.head(chatJson.saved_creation.r2_key), null);
});
