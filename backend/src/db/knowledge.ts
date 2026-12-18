export type KnowledgeLayer = "working" | "episodic" | "semantic" | "procedural";

export interface KnowledgeRecordDto {
  id: string;
  layer: KnowledgeLayer;
  title: string;
  content_summary: string;
  r2_bucket: string | null;
  r2_key: string | null;
  created_at: number;
  updated_at: number;
}

export interface MemorySummaryCounts {
  episodic: number;
  semantic: number;
  procedural: number;
}

export async function getMemorySummaryForOwner(
  db: D1Database,
  ownerId: string
): Promise<MemorySummaryCounts> {
  const res = await db
    .prepare(
      `SELECT layer, COUNT(*) AS cnt
       FROM knowledge_records
       WHERE owner_id = ?
       GROUP BY layer`
    )
    .bind(ownerId)
    .all<{ layer: string; cnt: number }>();

  const counts: MemorySummaryCounts = {
    episodic: 0,
    semantic: 0,
    procedural: 0,
  };

  for (const row of res.results) {
    if (row.layer === "episodic") counts.episodic = Number(row.cnt);
    if (row.layer === "semantic") counts.semantic = Number(row.cnt);
    if (row.layer === "procedural") counts.procedural = Number(row.cnt);
  }

  return counts;
}

export async function insertKnowledgeRecord(
  db: D1Database,
  params: {
    ownerId: string;
    layer: KnowledgeLayer;
    title: string;
    contentSummary: string;
    r2Bucket?: "DERIVED_FILES" | "CREATIONS_BUCKET" | null;
    r2Key?: string | null;
    now?: number;
  }
): Promise<KnowledgeRecordDto> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const safeTitle = params.title.trim().slice(0, 200);
  const safeSummary = params.contentSummary.trim().slice(0, 2000);
  const bucket = params.r2Bucket ?? null;
  const key = params.r2Key ?? null;

  await db
    .prepare(
      `INSERT INTO knowledge_records (
         id, owner_id, layer, title, content_summary, r2_bucket, r2_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(id, params.ownerId, params.layer, safeTitle, safeSummary, bucket, key, now, now)
    .run();

  return {
    id,
    layer: params.layer,
    title: safeTitle,
    content_summary: safeSummary,
    r2_bucket: bucket,
    r2_key: key,
    created_at: now,
    updated_at: now,
  };
}

export async function upsertProceduralPolicy(
  db: D1Database,
  params: {
    ownerId: string;
    title: string;
    contentSummary: string;
    now?: number;
  }
): Promise<KnowledgeRecordDto> {
  const now = params.now ?? Date.now();
  const safeTitle = params.title.trim().slice(0, 200);
  const safeSummary = params.contentSummary.trim().slice(0, 2000);

  const existing = await db
    .prepare(
      `SELECT id, layer, title, content_summary, r2_bucket, r2_key, created_at, updated_at
       FROM knowledge_records
       WHERE owner_id = ? AND layer = 'procedural' AND title = ?
       LIMIT 1`
    )
    .bind(params.ownerId, safeTitle)
    .first<KnowledgeRecordDto>();

  if (existing) {
    await db
      .prepare(
        `UPDATE knowledge_records
         SET content_summary = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(safeSummary, now, existing.id, params.ownerId)
      .run();
    return {
      ...existing,
      content_summary: safeSummary,
      updated_at: now,
    };
  }

  return insertKnowledgeRecord(db, {
    ownerId: params.ownerId,
    layer: "procedural",
    title: safeTitle,
    contentSummary: safeSummary,
    now,
  });
}

export async function listKnowledgeRecordsForOwner(
  db: D1Database,
  ownerId: string,
  options: { layer?: KnowledgeLayer; limit?: number } = {}
): Promise<KnowledgeRecordDto[]> {
  const clauses = ["owner_id = ?"];
  const params: unknown[] = [ownerId];
  if (options.layer) {
    clauses.push("layer = ?");
    params.push(options.layer);
  }
  const limit = Math.min(100, Math.max(1, options.limit ?? 30));
  params.push(limit);

  const res = await db
    .prepare(
      `SELECT id, layer, title, content_summary, r2_bucket, r2_key, created_at, updated_at
       FROM knowledge_records
       WHERE ${clauses.join(" AND ")}
       ORDER BY updated_at DESC, created_at DESC
       LIMIT ?`
    )
    .bind(...params)
    .all<KnowledgeRecordDto>();
  return res.results;
}
