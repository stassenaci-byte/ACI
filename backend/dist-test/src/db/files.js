export async function listFilesForOwner(db, ownerId, limit = 100) {
    const res = await db
        .prepare(`SELECT id, source_type, drive_slot_index, r2_bucket, r2_key,
              original_filename, mime_type, size_bytes, processing_status,
              created_at, updated_at
       FROM files
       WHERE owner_id = ?
       ORDER BY created_at DESC
       LIMIT ?`)
        .bind(ownerId, Math.min(200, Math.max(1, limit)))
        .all();
    return res.results;
}
//# sourceMappingURL=files.js.map