import assert from "node:assert/strict";
import test from "node:test";
import { selectActiveMissionsForScheduledTick } from "../src/index.js";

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
