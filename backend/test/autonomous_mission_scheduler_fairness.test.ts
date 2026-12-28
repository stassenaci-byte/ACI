import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateOwnerPageOffset,
  selectActiveMissionsForScheduledTick,
  selectOwnersForScheduledTick,
} from "../src/index.js";
import { summarizeMissionTaskProgress } from "../src/routes/improvements.js";

test("scheduled owner selection deduplicates, trims, and applies a hard cap", () => {
  const owners = [" owner-a ", "owner-b", "owner-a", "", ...Array.from({ length: 30 }, (_, i) => `owner-${i + 3}`)];
  const selected = selectOwnersForScheduledTick(owners, 4);
  assert.deepEqual(selected, ["owner-a", "owner-b", "owner-3", "owner-4"]);
  assert.equal(selectOwnersForScheduledTick(owners, 999).length, 25);
});


test("scheduled owner batches rotate fairly across the complete owner list", () => {
  const owners = Array.from({ length: 61 }, (_, index) => `owner-${index + 1}`);
  const pageOne = selectOwnersForScheduledTick(owners, 25, 0);
  const pageTwo = selectOwnersForScheduledTick(owners, 25, 25);
  const pageThree = selectOwnersForScheduledTick(owners, 25, 50);
  assert.equal(pageOne.length, 25);
  assert.equal(pageTwo.length, 25);
  assert.equal(pageThree.length, 25);
  assert.equal(new Set([...pageOne, ...pageTwo, ...pageThree]).size, 61);
  assert.deepEqual(selectOwnersForScheduledTick(owners, 25, 61), pageOne);
});

test("scheduled owner page offset advances by one page and wraps", () => {
  const interval = 30 * 60 * 1000;
  assert.equal(calculateOwnerPageOffset(61, 0, interval, 25), 0);
  assert.equal(calculateOwnerPageOffset(61, interval, interval, 25), 25);
  assert.equal(calculateOwnerPageOffset(61, interval * 2, interval, 25), 50);
  assert.equal(calculateOwnerPageOffset(61, interval * 3, interval, 25), 14);
  assert.equal(calculateOwnerPageOffset(20, interval, interval, 25), 0);
});

test("scheduled mission selection is bounded, active-only, and oldest-first", () => {
  const missions = [
    { id: "new-high", status: "active", updated_at: 900, priority: 100 },
    { id: "old-low", status: "active", updated_at: 100, priority: 10 },
    { id: "middle", status: "active", updated_at: 500, priority: 50 },
    { id: "paused", status: "paused", updated_at: 10, priority: 1000 },
    { id: "old-high", status: "active", updated_at: 100, priority: 90 },
    { id: "fourth", status: "active", updated_at: 700, priority: 40 },
  ] as unknown as Parameters<typeof selectActiveMissionsForScheduledTick>[0];

  const selected = selectActiveMissionsForScheduledTick(missions, 3);
  assert.deepEqual(selected.map((mission) => mission.id), ["old-high", "old-low", "middle"]);
  assert.equal(selected.some((mission) => mission.id === "paused"), false);
});

test("scheduled mission selection clamps excessive limits", () => {
  const missions = Array.from({ length: 12 }, (_, index) => ({
    id: `mission-${index}`,
    status: "active",
    updated_at: index,
    priority: 50,
  })) as unknown as Parameters<typeof selectActiveMissionsForScheduledTick>[0];

  assert.equal(selectActiveMissionsForScheduledTick(missions, 999).length, 10);
});

test("mission progress summary reports stage counts and completion accurately", () => {
  const tasks = [
    { status: "completed", task_type: "plan", updated_at: 10 },
    { status: "running", task_type: "generate_code", updated_at: 20 },
    { status: "retry_scheduled", task_type: "verify", updated_at: 30 },
    { status: "awaiting_approval", task_type: "submit_pr", updated_at: 25 },
    { status: "failed_exhausted", task_type: "repair", updated_at: 40 },
    { status: "cancelled", task_type: "learn", updated_at: 5 },
    { status: "paused", task_type: "analyze", updated_at: 15 },
  ] as unknown as Parameters<typeof summarizeMissionTaskProgress>[0];

  assert.deepEqual(summarizeMissionTaskProgress(tasks), {
    total: 7,
    completed: 1,
    running: 1,
    paused: 1,
    queued: 0,
    retry_scheduled: 1,
    awaiting_approval: 1,
    failed: 1,
    cancelled: 1,
    completion_percent: 14,
    current_stage: "generate_code",
    latest_update_at: 40,
  });
});
