import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("Memory records support authenticated create, search, read, update and delete", async () => {
  const { env } = createTestEnv();
  const bootstrap = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "memory-owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(bootstrap.status, 201);
  const { session_token: token } = (await bootstrap.json()) as { session_token: string };
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const unauthenticated = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records"),
    env
  );
  assert.equal(unauthenticated.status, 401);

  const invalidLayer = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records", {
      method: "POST",
      headers,
      body: JSON.stringify({
        layer: "imaginary",
        title: "Invalid",
        content_summary: "This must not be stored.",
      }),
    }),
    env
  );
  assert.equal(invalidLayer.status, 400);

  const created = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records", {
      method: "POST",
      headers,
      body: JSON.stringify({
        layer: "semantic",
        title: "ACI memory architecture",
        content_summary: "Keep durable knowledge owner-scoped and searchable.",
      }),
    }),
    env
  );
  assert.equal(created.status, 201);
  const createdBody = (await created.json()) as {
    record: { id: string; layer: string; title: string; content_summary: string; storage: string; created_at: number };
  };
  assert.equal(createdBody.record.layer, "semantic");
  assert.equal(createdBody.record.storage, "d1_text_only");
  const id = createdBody.record.id;
  const createdAt = createdBody.record.created_at;
  assert.ok(id);
  assert.ok(Number.isFinite(createdAt) && createdAt > 0);

  const searched = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records?q=OWNER-SCOPED&layer=semantic", {
      headers,
    }),
    env
  );
  assert.equal(searched.status, 200);
  const searchBody = (await searched.json()) as {
    result_count: number;
    search_mode: string;
    records: Array<{ id: string; title: string; storage: string }>;
  };
  assert.equal(searchBody.result_count, 1);
  assert.equal(searchBody.search_mode, "case_insensitive_substring");
  assert.equal(searchBody.records[0]?.id, id);
  assert.equal(searchBody.records[0]?.storage, "d1_text_only");

  const read = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, { headers }),
    env
  );
  assert.equal(read.status, 200);
  const readBody = (await read.json()) as { record: { title: string; storage: string }; sources: unknown[] };
  assert.equal(readBody.record.title, "ACI memory architecture");
  assert.equal(readBody.record.storage, "d1_text_only");
  assert.deepEqual(readBody.sources, []);

  const invalidLimit = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records?limit=0", { headers }),
    env
  );
  assert.equal(invalidLimit.status, 400);

  const oversizedQuery = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records?q=${"x".repeat(201)}`, { headers }),
    env
  );
  assert.equal(oversizedQuery.status, 400);

  const oversizedLimit = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records?limit=101", { headers }),
    env
  );
  assert.equal(oversizedLimit.status, 400);

  const invalidLayerFilter = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/memory/records?layer=imaginary", { headers }),
    env
  );
  assert.equal(invalidLayerFilter.status, 400);

  const invalidUpdate = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        layer: "semantic",
        title: "Invalid\u0000title",
        content_summary: "This update must be rejected without changing the saved record.",
      }),
    }),
    env
  );
  assert.equal(invalidUpdate.status, 400);

  const unchangedAfterRejectedUpdate = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, { headers }),
    env
  );
  assert.equal(unchangedAfterRejectedUpdate.status, 200);
  const unchangedBody = (await unchangedAfterRejectedUpdate.json()) as { record: { title: string } };
  assert.equal(unchangedBody.record.title, "ACI memory architecture");

  const updated = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        layer: "procedural",
        title: "Verified memory workflow",
        content_summary: "Create, search, inspect and revise owner-private memory.",
      }),
    }),
    env
  );
  assert.equal(updated.status, 200);
  const updateBody = (await updated.json()) as {
    record: { layer: string; title: string; created_at: number; updated_at: number; storage: string };
  };
  assert.equal(updateBody.record.layer, "procedural");
  assert.equal(updateBody.record.title, "Verified memory workflow");
  assert.equal(updateBody.record.storage, "d1_text_only");
  assert.equal(updateBody.record.created_at, createdAt);
  assert.ok(updateBody.record.updated_at >= createdAt);

  const deleted = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, {
      method: "DELETE",
      headers,
    }),
    env
  );
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true, id });

  const afterDelete = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/memory/records/${id}`, { headers }),
    env
  );
  assert.equal(afterDelete.status, 404);
});
