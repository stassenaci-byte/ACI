import assert from "node:assert/strict";
import test from "node:test";
import { createOwner } from "../src/db/owners.js";
import { ensureFiveDriveSlotsForOwner, listDriveSlotsForOwner } from "../src/db/drive.js";
import {
  completeJobAttempt,
  enqueueJobIdempotent,
  failJobAttempt,
  getJobById,
  listExecutionsForJob,
  saveJobCheckpoint,
  startJobAttempt,
} from "../src/db/jobs.js";
import { getMemorySummaryForOwner } from "../src/db/knowledge.js";
import { listCreationsForOwner } from "../src/db/creations.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("D1 migration enforces 5 Drive slots per owner and rejects slot_index outside 1..5", async () => {
  const { env } = createTestEnv();
  const ownerId = "owner-1";
  await createOwner(env.DB, {
    id: ownerId,
    email: "owner@aci.local",
    displayName: "Owner",
    passwordHash: "hash",
    passwordSalt: "salt",
    now: 1000,
  });

  await ensureFiveDriveSlotsForOwner(env.DB, ownerId, 1000);
  const slots = await listDriveSlotsForOwner(env.DB, ownerId);
  assert.equal(slots.length, 5);
  assert.deepEqual(
    slots.map((s) => s.slot_index),
    [1, 2, 3, 4, 5]
  );

  await assert.rejects(() =>
    env.DB.prepare(
      `INSERT INTO drive_account_slots (id, owner_id, slot_index, slot_code, status, status_note, created_at, updated_at)
       VALUES ('bad', ?, 6, 'DRV-06', 'unlinked', 'bad', 1000, 1000)`
    )
      .bind(ownerId)
      .run()
  );
});

test("Durable jobs support idempotency, checkpoints, retry limits, and execution history", async () => {
  const { env } = createTestEnv();
  const ownerId = "owner-jobs";
  await createOwner(env.DB, {
    id: ownerId,
    email: "jobs@aci.local",
    displayName: "Jobs Owner",
    passwordHash: "hash",
    passwordSalt: "salt",
    now: 1000,
  });

  // 1. Idempotent enqueue
  const first = await enqueueJobIdempotent(env.DB, {
    ownerId,
    jobType: "drive.sync_slot",
    idempotencyKey: "sync-slot-1-2026-12-14",
    payload: { slotIndex: 1 },
    maxAttempts: 2,
    now: 1000,
  });
  assert.equal(first.created, true);

  const duplicate = await enqueueJobIdempotent(env.DB, {
    ownerId,
    jobType: "drive.sync_slot",
    idempotencyKey: "sync-slot-1-2026-12-14",
    payload: { slotIndex: 1 },
    maxAttempts: 2,
    now: 1100,
  });
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.job.id, first.job.id);

  // 2. Attempt 1: checkpoint + retryable failure
  const attempt1 = await startJobAttempt(env.DB, ownerId, first.job.id, 60_000, 2000);
  await saveJobCheckpoint(env.DB, ownerId, first.job.id, attempt1.executionId, { pageToken: "p2" }, 2100);
  const statusAfterFail1 = await failJobAttempt(
    env.DB,
    ownerId,
    first.job.id,
    attempt1.executionId,
    "Transient 503",
    5000,
    2200
  );
  assert.equal(statusAfterFail1, "retry_scheduled");

  // 3. Attempt 2: wait for the actual jittered retry deadline, not a guessed fixed delay.
  const retryScheduledJob = await getJobById(env.DB, ownerId, first.job.id);
  assert.ok(retryScheduledJob?.nextRetryAt !== null && retryScheduledJob?.nextRetryAt !== undefined);
  await assert.rejects(() =>
    startJobAttempt(env.DB, ownerId, first.job.id, 60_000, retryScheduledJob.nextRetryAt! - 1),
    /not due yet/
  );
  const retryDueAt = retryScheduledJob.nextRetryAt!;
  const attempt2 = await startJobAttempt(env.DB, ownerId, first.job.id, 60_000, retryDueAt);
  const statusAfterFail2 = await failJobAttempt(
    env.DB,
    ownerId,
    first.job.id,
    attempt2.executionId,
    "Permanent failure",
    5000,
    retryDueAt + 100
  );
  assert.equal(statusAfterFail2, "failed_exhausted");

  // Attempt 3 must be rejected
  await assert.rejects(() => startJobAttempt(env.DB, ownerId, first.job.id, 60_000, 9000));

  const storedJob = await getJobById(env.DB, ownerId, first.job.id);
  assert.equal(storedJob?.checkpointJson, JSON.stringify({ pageToken: "p2" }));
  assert.equal(storedJob?.attemptCount, 2);

  const executions = await listExecutionsForJob(env.DB, first.job.id);
  assert.equal(executions.length, 2);
  assert.equal(executions[0]?.status, "failed");
  assert.equal(executions[1]?.status, "failed");

  // 4. Separate job completion path
  const okJob = await enqueueJobIdempotent(env.DB, {
    ownerId,
    jobType: "knowledge.index",
    idempotencyKey: "idx-1",
    payload: { fileId: "f1" },
    maxAttempts: 3,
    now: 10_000,
  });
  const okAttempt = await startJobAttempt(env.DB, ownerId, okJob.job.id, 60_000, 10_100);
  await completeJobAttempt(env.DB, ownerId, okJob.job.id, okAttempt.executionId, "Indexed 12 chunks", 10_200);
  const doneJob = await getJobById(env.DB, ownerId, okJob.job.id);
  assert.equal(doneJob?.status, "completed");
  assert.equal(doneJob?.resultSummary, "Indexed 12 chunks");
});

test("Knowledge summary and creations queries work with provenance and versions tables", async () => {
  const { env } = createTestEnv();
  const ownerId = "owner-km";
  await createOwner(env.DB, {
    id: ownerId,
    email: "km@aci.local",
    displayName: "KM Owner",
    passwordHash: "hash",
    passwordSalt: "salt",
    now: 1000,
  });

  await env.DB.prepare(
    `INSERT INTO knowledge_records (id, owner_id, layer, title, content_summary, created_at, updated_at)
     VALUES ('k1', ?, 'semantic', 'ACI Spec', 'Core architecture', 1000, 1000),
            ('k2', ?, 'episodic', 'Session 1', 'Initial probe', 1000, 1000)`
  )
    .bind(ownerId, ownerId)
    .run();

  await env.DB.prepare(
    `INSERT INTO creations (id, owner_id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at)
     VALUES ('c1', ?, 'Architecture Note', 'document', 'D1 schema plan', 1, 'CREATIONS_BUCKET', 'creations/c1/v1.md', 1000, 2000)`
  )
    .bind(ownerId)
    .run();

  const summary = await getMemorySummaryForOwner(env.DB, ownerId);
  assert.deepEqual(summary, { episodic: 1, semantic: 1, procedural: 0 });

  const creations = await listCreationsForOwner(env.DB, ownerId);
  assert.equal(creations.length, 1);
  assert.equal(creations[0]?.title, "Architecture Note");
});
