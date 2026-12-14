export interface CreationItemDto {
  id: string;
  title: string;
  category: string;
  summary: string;
  r2_key: string | null;
  updated_at: number;
}

export async function listCreationsForOwner(
  db: D1Database,
  ownerId: string,
  limit = 100
): Promise<CreationItemDto[]> {
  const res = await db
    .prepare(
      `SELECT id, title, category, summary, r2_key, updated_at
       FROM creations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .bind(ownerId, Math.min(200, Math.max(1, limit)))
    .all<CreationItemDto>();
  return res.results;
}
