export async function listCreationsForOwner(db, ownerId, limit = 100) {
    const res = await db
        .prepare(`SELECT id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       FROM creations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`)
        .bind(ownerId, Math.min(200, Math.max(1, limit)))
        .all();
    return res.results;
}
export async function getCreationForOwner(db, ownerId, creationId) {
    return db
        .prepare(`SELECT id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       FROM creations
       WHERE id = ? AND owner_id = ?
       LIMIT 1`)
        .bind(creationId, ownerId)
        .first();
}
export async function listCreationVersionsForOwner(db, ownerId, creationId) {
    const res = await db
        .prepare(`SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
              cv.checksum_sha256, cv.change_note, cv.created_at
       FROM creation_versions cv
       INNER JOIN creations c ON c.id = cv.creation_id
       WHERE cv.creation_id = ? AND c.owner_id = ?
       ORDER BY cv.version_number DESC`)
        .bind(creationId, ownerId)
        .all();
    return res.results;
}
export async function getCreationVersionForOwner(db, ownerId, creationId, versionNumber) {
    if (versionNumber !== undefined) {
        return db
            .prepare(`SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
                cv.checksum_sha256, cv.change_note, cv.created_at
         FROM creation_versions cv
         INNER JOIN creations c ON c.id = cv.creation_id
         WHERE cv.creation_id = ? AND c.owner_id = ? AND cv.version_number = ?
         LIMIT 1`)
            .bind(creationId, ownerId, versionNumber)
            .first();
    }
    return db
        .prepare(`SELECT cv.id, cv.creation_id, cv.version_number, cv.r2_bucket, cv.r2_key,
              cv.checksum_sha256, cv.change_note, cv.created_at
       FROM creation_versions cv
       INNER JOIN creations c ON c.id = cv.creation_id
       WHERE cv.creation_id = ? AND c.owner_id = ?
       ORDER BY cv.version_number DESC
       LIMIT 1`)
        .bind(creationId, ownerId)
        .first();
}
export async function createCreationWithVersion(db, params) {
    const now = params.now ?? Date.now();
    const safeTitle = params.title.slice(0, 200);
    const safeSummary = params.summary.slice(0, 1200);
    const r2Bucket = params.r2Bucket ?? null;
    const r2Key = params.r2Key ?? null;
    await db
        .prepare(`INSERT INTO creations (
         id, owner_id, title, category, summary, current_version, r2_bucket, r2_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
        .bind(params.id, params.ownerId, safeTitle, params.category, safeSummary, r2Bucket, r2Key, now, now)
        .run();
    if (r2Bucket && r2Key) {
        await db
            .prepare(`INSERT INTO creation_versions (
           id, creation_id, version_number, r2_bucket, r2_key, checksum_sha256, change_note, created_at
         ) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`)
            .bind(crypto.randomUUID(), params.id, r2Bucket, r2Key, params.checksumSha256 ?? null, params.changeNote ?? "Initial generated artifact", now)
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
export async function deleteCreationForOwner(db, ownerId, creationId) {
    const res = await db
        .prepare(`DELETE FROM creations
       WHERE id = ? AND owner_id = ?`)
        .bind(creationId, ownerId)
        .run();
    return Number(res.meta.changes ?? 0) > 0;
}
//# sourceMappingURL=creations.js.map