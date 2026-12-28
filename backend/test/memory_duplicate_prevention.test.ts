import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryItem, archiveMemoryItem, updateMemoryItem, DuplicateActiveMemoryError } from "../src/db/memory.js";
import { createOwner } from "../src/db/owners.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function seedOwner(db: D1Database, id: string): Promise<void> {
  await createOwner(db, {
    id,
    email: `${id}@aci.local`,
    displayName: id,
    passwordHash: "test-hash",
    passwordSalt: "test-salt",
    now: 1000,
  });
}

const base = {
  memoryType: "project_knowledge" as const,
  title: "Duplicate prevention",
  content: "ACI must avoid duplicate active memory records.",
};

test("memory creation returns existing ID for exact and normalized duplicates", async () => {
  const { env } = createTestEnv();
  await seedOwner(env.DB, "owner-normalize");

  const first = await createMemoryItem(env.DB, { ...base, ownerId: "owner-normalize" });
  assert.equal(first.duplicate, false);

  const exact = await createMemoryItem(env.DB, { ...base, ownerId: "owner-normalize" });
  assert.equal(exact.duplicate, true);
  assert.equal(exact.item.id, first.item.id);

  const normalized = await createMemoryItem(env.DB, {
    ...base,
    ownerId: "owner-normalize",
    title: "  DUPLICATE   PREVENTION ",
    content: "  aci MUST avoid\n duplicate   active memory records.  ",
  });
  assert.equal(normalized.duplicate, true);
  assert.equal(normalized.item.id, first.item.id);
});

test("duplicate detection is owner-scoped and archived memories do not block recreation", async () => {
  const { env } = createTestEnv();
  // The product currently enforces one owner account; remove that unrelated singleton guard
  // only inside this isolated in-memory test so owner_id isolation can be exercised.
  await env.DB.exec("DROP INDEX IF EXISTS idx_aci_owners_singleton_role");
  await seedOwner(env.DB, "owner-one");
  await seedOwner(env.DB, "owner-two");

  const first = await createMemoryItem(env.DB, { ...base, ownerId: "owner-one" });
  const otherOwner = await createMemoryItem(env.DB, { ...base, ownerId: "owner-two" });
  assert.equal(otherOwner.duplicate, false);
  assert.notEqual(otherOwner.item.id, first.item.id);

  assert.equal(await archiveMemoryItem(env.DB, "owner-one", first.item.id, 2000), true);
  const recreated = await createMemoryItem(env.DB, { ...base, ownerId: "owner-one" });
  assert.equal(recreated.duplicate, false);
  assert.notEqual(recreated.item.id, first.item.id);
});

test("concurrent duplicate create attempts are serialized by the partial unique index", async () => {
  const { env } = createTestEnv();
  await seedOwner(env.DB, "owner-concurrent");

  const attempts = await Promise.all(
    Array.from({ length: 8 }, () =>
      createMemoryItem(env.DB, { ...base, ownerId: "owner-concurrent" })
    )
  );

  const ids = new Set(attempts.map((attempt) => attempt.item.id));
  assert.equal(ids.size, 1, "all callers must receive the same persisted memory ID");
  assert.equal(attempts.filter((attempt) => !attempt.duplicate).length, 1);
  const count = await env.DB
    .prepare("SELECT COUNT(*) AS count FROM memory_items WHERE owner_id = ? AND archived_at IS NULL")
    .bind("owner-concurrent")
    .first<{ count: number }>();
  assert.equal(Number(count?.count ?? 0), 1);
});


test("editing an active memory to duplicate another returns a conflict without changing it", async () => {
  const { env } = createTestEnv();
  await seedOwner(env.DB, "owner-edit-conflict");

  const first = await createMemoryItem(env.DB, {
    ...base,
    ownerId: "owner-edit-conflict",
    title: "First memory",
    content: "The canonical content.",
  });
  const second = await createMemoryItem(env.DB, {
    ...base,
    ownerId: "owner-edit-conflict",
    title: "Second memory",
    content: "Different content.",
  });

  await assert.rejects(
    () => updateMemoryItem(env.DB, "owner-edit-conflict", second.item.id, {
      title: first.item.title,
      content: first.item.content,
    }),
    DuplicateActiveMemoryError
  );

  const unchanged = await env.DB
    .prepare("SELECT title, content FROM memory_items WHERE id = ?")
    .bind(second.item.id)
    .first<{ title: string; content: string }>();
  assert.equal(unchanged?.title, "Second memory");
  assert.equal(unchanged?.content, "Different content.");
});

test("legacy active memories without fingerprints are still detected", async () => {
  const { env } = createTestEnv();
  await seedOwner(env.DB, "owner-legacy");

  await env.DB.prepare(
    `INSERT INTO memory_items (
       id, owner_id, memory_type, title, content, source_type, confidence,
       verification_status, tags_json, archived_at, created_at, updated_at
     ) VALUES (?, ?, 'project_knowledge', ?, ?, 'owner_input', 70, 'verified', '[]', NULL, 1000, 1000)`
  )
    .bind("legacy-memory-id", "owner-legacy", base.title, base.content)
    .run();

  const duplicate = await createMemoryItem(env.DB, { ...base, ownerId: "owner-legacy" });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.item.id, "legacy-memory-id");
  assert.equal(duplicate.item.verification_status, "verified");
  const backfilled = await env.DB
    .prepare("SELECT memory_fingerprint FROM memory_items WHERE id = ?")
    .bind("legacy-memory-id")
    .first<{ memory_fingerprint: string | null }>();
  assert.match(backfilled?.memory_fingerprint ?? "", /^[a-f0-9]{64}$/);
});
