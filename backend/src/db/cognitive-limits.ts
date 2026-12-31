import type { D1Database } from "@cloudflare/workers-types";

export async function checkCognitiveRateLimit(db: D1Database, ownerId: string): Promise<boolean> {
  const now = Date.now();
  const windowStart = now - 60_000;
  const rate = await db.prepare(
    `INSERT INTO aci_cognitive_rate_limits (owner_id, window_started_at, request_count)
     VALUES (?, ?, 1)
     ON CONFLICT(owner_id) DO UPDATE SET
       request_count = CASE WHEN window_started_at <= ? THEN 1 ELSE request_count + 1 END,
       window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
     RETURNING request_count`
  ).bind(ownerId, now, windowStart, windowStart).first() as { request_count: number } | null;
  
  if (!rate || rate.request_count > 30) {
    return false;
  }
  return true;
}
