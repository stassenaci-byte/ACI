import assert from "node:assert/strict";
import test from "node:test";
import { createOwner } from "../src/db/owners.js";
import { acquireSchedulerLease, releaseSchedulerLease } from "../src/ai/scheduler-lease.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("scheduler lease prevents overlapping cycles and allows expiry recovery", async () => {
  const { env } = createTestEnv();
  await createOwner(env.DB, {
    id: "scheduler-owner",
    email: "scheduler@aci.local",
    displayName: "Scheduler Owner",
    passwordHash: "hash",
    passwordSalt: "salt",
    now: 1000,
  });

  assert.equal(
    await acquireSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "cron-a", 1000, 60_000),
    true
  );
  assert.equal(
    await acquireSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "cron-b", 2000, 60_000),
    false,
    "a second invocation must not take a live lease"
  );

  await releaseSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "wrong-owner");
  assert.equal(
    await acquireSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "cron-c", 3000, 60_000),
    false,
    "a different lease owner must not release the active lease"
  );

  assert.equal(
    await acquireSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "cron-d", 61_001, 60_000),
    true,
    "an expired lease must be recoverable"
  );
  await releaseSchedulerLease(env.DB, "scheduler-owner", "main-cycle", "cron-d");

  const remaining = await env.DB
    .prepare("SELECT COUNT(*) AS count FROM aci_scheduler_leases WHERE owner_id = ?")
    .bind("scheduler-owner")
    .first<{ count: number }>();
  assert.equal(remaining?.count, 0);
});

test("scheduler lease duration is clamped to 30 seconds through 30 minutes", async () => {
  const { env } = createTestEnv();
  await createOwner(env.DB, {
    id: "scheduler-owner-2",
    email: "scheduler2@aci.local",
    displayName: "Scheduler Owner 2",
    passwordHash: "hash",
    passwordSalt: "salt",
    now: 1000,
  });
  await acquireSchedulerLease(env.DB, "scheduler-owner-2", "main-cycle", "cron-a", 1000, 1);
  const row = await env.DB
    .prepare("SELECT leased_until FROM aci_scheduler_leases WHERE owner_id = ?")
    .bind("scheduler-owner-2")
    .first<{ leased_until: number }>();
  assert.equal(row?.leased_until, 31_000);
});
