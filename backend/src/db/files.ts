export interface FileMetadataDto {
  id: string;
  source_type: string;
  drive_slot_index: number | null;
  r2_bucket: string;
  r2_key: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  processing_status: string;
  created_at: number;
  updated_at: number;
}

export async function listFilesForOwner(
  db: D1Database,
  ownerId: string,
  limit = 100
): Promise<FileMetadataDto[]> {
  const res = await db
    .prepare(
      `SELECT id, source_type, drive_slot_index, r2_bucket, r2_key,
              original_filename, mime_type, size_bytes, processing_status,
              created_at, updated_at
       FROM files
       WHERE owner_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, Math.min(200, Math.max(1, limit)))
    .all<FileMetadataDto>();
  return res.results;
}
