export async function listFilesForOwner(db, ownerId, limitOrFilter = 100) {
    const filter = typeof limitOrFilter === "number" ? { limit: limitOrFilter } : limitOrFilter;
    const clauses = ["owner_id = ?"];
    const params = [ownerId];
    if (filter.bucket) {
        clauses.push("r2_bucket = ?");
        params.push(filter.bucket);
    }
    if (filter.sourceType) {
        clauses.push("source_type = ?");
        params.push(filter.sourceType);
    }
    if (filter.status) {
        clauses.push("processing_status = ?");
        params.push(filter.status);
    }
    const boundedLimit = Math.min(200, Math.max(1, filter.limit ?? 100));
    params.push(boundedLimit);
    const res = await db
        .prepare(`SELECT id, source_type, drive_slot_index, drive_file_id, r2_bucket, r2_key,
              original_filename, mime_type, size_bytes, sha256_hex,
              processing_status, processing_error, created_at, updated_at
       FROM files
       WHERE ${clauses.join(" AND ")}
       ORDER BY created_at DESC
       LIMIT ?`)
        .bind(...params)
        .all();
    return res.results;
}
export async function getFileForOwner(db, ownerId, fileId) {
    return db
        .prepare(`SELECT id, source_type, drive_slot_index, drive_file_id, r2_bucket, r2_key,
              original_filename, mime_type, size_bytes, sha256_hex,
              processing_status, processing_error, created_at, updated_at
       FROM files
       WHERE id = ? AND owner_id = ?
       LIMIT 1`)
        .bind(fileId, ownerId)
        .first();
}
export async function insertFileRecord(db, params) {
    const now = params.now ?? Date.now();
    const status = params.processingStatus ?? "pending";
    await db
        .prepare(`INSERT INTO files (
         id, owner_id, source_type, drive_slot_index, drive_file_id,
         r2_bucket, r2_key, original_filename, mime_type, size_bytes,
         sha256_hex, processing_status, processing_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(params.id, params.ownerId, params.sourceType, params.driveSlotIndex ?? null, params.driveFileId ?? null, params.r2Bucket, params.r2Key, params.originalFilename, params.mimeType, params.sizeBytes, params.sha256Hex ?? null, status, params.processingError ?? null, now, now)
        .run();
    return {
        id: params.id,
        source_type: params.sourceType,
        drive_slot_index: params.driveSlotIndex ?? null,
        drive_file_id: params.driveFileId ?? null,
        r2_bucket: params.r2Bucket,
        r2_key: params.r2Key,
        original_filename: params.originalFilename,
        mime_type: params.mimeType,
        size_bytes: params.sizeBytes,
        sha256_hex: params.sha256Hex ?? null,
        processing_status: status,
        processing_error: params.processingError ?? null,
        created_at: now,
        updated_at: now,
    };
}
export async function markFileIngested(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`UPDATE files
       SET size_bytes = ?,
           sha256_hex = ?,
           mime_type = COALESCE(?, mime_type),
           processing_status = 'ingested',
           processing_error = NULL,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`)
        .bind(params.sizeBytes, params.sha256Hex, params.mimeType ?? null, now, params.fileId, params.ownerId)
        .run();
    return getFileForOwner(db, params.ownerId, params.fileId);
}
export async function markFileFailed(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`UPDATE files
       SET processing_status = 'failed',
           processing_error = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`)
        .bind(params.errorMessage.slice(0, 500), now, params.fileId, params.ownerId)
        .run();
}
export async function deleteFileRecord(db, ownerId, fileId) {
    const res = await db
        .prepare(`DELETE FROM files
       WHERE id = ? AND owner_id = ?`)
        .bind(fileId, ownerId)
        .run();
    return Number(res.meta.changes ?? 0) > 0;
}
export async function deleteFileRecordsByKeys(db, ownerId, r2Bucket, r2Keys) {
    if (r2Keys.length === 0)
        return 0;
    let totalDeleted = 0;
    for (const key of r2Keys) {
        const res = await db
            .prepare(`DELETE FROM files
         WHERE owner_id = ? AND r2_bucket = ? AND r2_key = ?`)
            .bind(ownerId, r2Bucket, key)
            .run();
        totalDeleted += Number(res.meta.changes ?? 0);
    }
    return totalDeleted;
}
export async function updateFileProcessingState(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`UPDATE files
       SET processing_status = ?,
           processing_error = ?,
           size_bytes = COALESCE(?, size_bytes),
           sha256_hex = COALESCE(?, sha256_hex),
           updated_at = ?
       WHERE id = ? AND owner_id = ?`)
        .bind(params.status, params.processingError ? params.processingError.slice(0, 500) : null, params.sizeBytes ?? null, params.sha256Hex ?? null, now, params.fileId, params.ownerId)
        .run();
    return getFileForOwner(db, params.ownerId, params.fileId);
}
//# sourceMappingURL=files.js.map