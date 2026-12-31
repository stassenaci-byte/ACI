import { describe, expect, it, vi } from "vitest";
import { acquireSchedulerLease, releaseSchedulerLease } from "../src/ai/scheduler-lease.js";

function fakeDb(changes: number) {
  const run = vi.fn(async () => ({ meta: { changes } }));
  const bind = vi.fn(() => ({ run }));
  const prepare = vi.fn(() => ({ bind }));
  return { db: { prepare } as unknown as D1Database, prepare, bind, run };
}

describe("scheduler cycle leases", () => {
  it("atomically acquires an unheld or expired owner lease", async () => {
    const mock = fakeDb(1);
    await expect(
      acquireSchedulerLease(mock.db, "owner-1", "main-cycle", "cron-a", 1000)
    ).resolves.toBe(true);
    expect(mock.prepare).toHaveBeenCalledOnce();
    expect(mock.bind).toHaveBeenCalledWith(
      "owner-1",
      "main-cycle",
      "cron-a",
      601000,
      1000,
      1000
    );
    expect(String(mock.prepare.mock.calls[0]?.[0])).toContain("ON CONFLICT(owner_id, lease_key)");
    expect(String(mock.prepare.mock.calls[0]?.[0])).toContain("leased_until");
  });

  it("does not acquire a lease held by another live scheduler", async () => {
    const mock = fakeDb(0);
    await expect(
      acquireSchedulerLease(mock.db, "owner-1", "main-cycle", "cron-b", 1000)
    ).resolves.toBe(false);
  });

  it("releases only the matching owner's lease token", async () => {
    const mock = fakeDb(1);
    await releaseSchedulerLease(mock.db, "owner-1", "main-cycle", "cron-a");
    expect(mock.bind).toHaveBeenCalledWith("owner-1", "main-cycle", "cron-a");
    expect(String(mock.prepare.mock.calls[0]?.[0])).toContain("lease_owner = ?");
  });

  it("clamps lease duration to a safe range", async () => {
    const mock = fakeDb(1);
    await acquireSchedulerLease(mock.db, "owner-1", "main-cycle", "cron-a", 500, 1);
    expect(mock.bind.mock.calls[0]?.[3]).toBe(30500);
  });
});
