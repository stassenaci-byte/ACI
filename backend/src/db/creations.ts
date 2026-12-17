export interface CreationItemDto {
  id: string;
  title: string;
  category: string;
  summary: string;
  current_version: number;
  r2_bucket: string | null;
  r2_key: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreationVersionDto {
  id: string;
  creation_id: string;
  version_number: number;
  r2_bucket: string;
  r2_key: string;
  checksum_sha256: string | null;
  change_note: string | null;
  created_at: number;
}

export async function listCreationsForOwner(
  db: D1Database,
  ownerId: string,
  limit = 100
): Promise<CreationItemDto[]> {
  const res = await db
    .prepare(
      `SELECT id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       FROM creations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .bind(ownerId, Math.min(200, Math.max(1, limit)))
    .all<CreationItemDto>();
  return res.results;
}

export async function getCreationForOwner(
  db: D1Database,
  ownerId: string,
  creationId: string
): Promise<CreationItemDto | null> {
  return db
    .prepare(
      `SELECT id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       FROM creations
       WHERE id = ? AND owner_id = ?
       LIMIT 1`
    )
    .bind(creationId, ownerId)
    .first<CreationItemDto>();
}

export async function listCreationVersionsForOwner(
  db: D1Database,
  ownerId: string,
  creationId: string
): Promise<CreationVersionDto[]> {
  const res = await db
    .prepare(
      `SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
              cv.checksum_sha256, cv.change_note, cv.created_at
       FROM creation_versions cv
       INNER JOIN creations c ON c.id = cv.creation_id
       WHERE cv.creation_id = ? AND c.owner_id = ?
       ORDER BY cv.version_number DESC`
    )
    .bind(creationId, ownerId)
    .all<CreationVersionDto>();
  return res.results;
}

export async function getCreationVersionForOwner(
  db: D1Database,
  ownerId: string,
  creationId: string,
  versionNumber?: number
): Promise<CreationVersionDto | null> {
  if (versionNumber !== undefined) {
    return db
      .prepare(
        `SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
                cv.checksum_sha256, cv.change_note, cv.created_at
         FROM creation_versions cv
         INNER JOIN creations c ON c.id = cv.creation_id
         WHERE cv.creation_id = ? AND c.owner_id = ? AND cv.version_number = ?
         LIMIT 1`
      )
      .bind(creationId, ownerId, versionNumber)
      .first<CreationVersionDto>();
  }

  return db
    .prepare(
      `SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
              cv.checksum_sha256, cv.change_note, cv.created_at
       FROM creation_versions cv
       INNER JOIN creations c ON c.id = cv.creation_id
       WHERE cv.creation_id = ? AND c.owner_id = ?
       ORDER BY cv.version_number DESC
       LIMIT 1`
    )
    .bind(creationId, ownerId)
    .first<CreationVersionDto>();
}

export async function createCreationWithVersion(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    title: string;
    category: "document" | "code" | "system" | "media";
    summary: string;
    r2Bucket?: "CREATIONS_BUCKET" | null;
    r2Key?: string | null;
    checksumSha256?: string | null;
    changeNote?: string | null;
    now?: number;
  }
): Promise<CreationItemDto> {
  const now = params.now ?? Date.now();
  const safeTitle = params.title.slice(0, 200);
  const safeSummary = params.summary.slice(0, 1200);
  const r2Bucket = params.r2Bucket ?? null;
  const r2Key = params.r2Key ?? null;

  await db
    .prepare(
      `INSERT INTO creations (
         id, owner_id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    )
    .bind(
      params.id,
      params.ownerId,
      safeTitle,
      params.category,
      safeSummary,
      r2Bucket,
      r2Key,
      now,
      now
    )
    .run();

  if (r2Bucket && r2Key) {
    await db
      .prepare(
        `INSERT INTO creation_versions (
           id, creation_id, version_number, r2_bucket, r2_key, checksum_sha256, change_note, created_at
         ) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        params.id,
        r2Bucket,
        r2Key,
        params.checksumSha256 ?? null,
        params.changeNote ?? "Initial generated artifact",
        now
      )
      .run();
  }

  return {
    id: params.id,
    title: safeTitle,
    category: params.category,
    summary: safeSummary,
    current_version: 1,
    r2_bucket: r2Bucket,
    r2_key: r2Key,
    created_at: now,
    updated_at: now,
  };
}

export async function deleteCreationForOwner(
  db: D1Database,
  ownerId: string,
  creationId: string
): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM creations
       WHERE id = ? AND owner_id = ?`
    )
    .bind(creationId, ownerId)
    .run();
  return Number(res.meta.changes ?? 0) > 0;
}
