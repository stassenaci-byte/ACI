export const DEFAULT_SCHEDULER_LEASE_MS = 10 * 60_000;

export async function acquireSchedulerLease(
  db: D1Database,
  ownerId: string,
  leaseKey: string,
  leaseOwner: string,
  now = Date.now(),
  leaseDurationMs = DEFAULT_SCHEDULER_LEASE_MS
): Promise<boolean> {
  const leasedUntil = now + Math.max(30_000, Math.min(30 * 60_000, leaseDurationMs));
  const result = await db
    .prepare(
      `INSERT INTO aci_scheduler_leases (owner_id, lease_key, lease_owner, leased_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, lease_key) DO UPDATE SET
         lease_owner = excluded.lease_owner,
         leased_until = excluded.leased_until,
         updated_at = excluded.updated_at
       WHERE CAST(aci_scheduler_leases.leased_until AS INTEGER) <= CAST(? AS INTEGER)`
    )
    .bind(ownerId, leaseKey, leaseOwner, leasedUntil, now, now)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

export async function releaseSchedulerLease(
  db: D1Database,
  ownerId: string,
  leaseKey: string,
  leaseOwner: string
): Promise<void> {
  await db
    .prepare(
      "DELETE FROM aci_scheduler_leases WHERE owner_id = ? AND lease_key = ? AND lease_owner = ?"
    )
    .bind(ownerId, leaseKey, leaseOwner)
    .run();
}
