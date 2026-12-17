export type DriveSlotStatusDb =
  | "unlinked"
  | "oauth_pending"
  | "linked"
  | "token_expired"
  | "error";

export type DriveAccessMode = "none" | "readonly" | "readwrite";

export interface DriveSlotPublicDto {
  slot_index: number;
  slot_code: string;
  linked_email: string | null;
  display_label: string | null;
  linked: boolean;
  status: DriveSlotStatusDb;
  status_note: string;
  access_mode: DriveAccessMode;
  can_write: boolean;
  last_synced_at: number | null;
  indexed_file_count: number;
  updated_at: number;
}

export interface DriveSlotRow {
  id: string;
  owner_id: string;
  slot_index: number;
  slot_code: string;
  display_label: string | null;
  google_sub: string | null;
  linked_email: string | null;
  status: DriveSlotStatusDb;
  status_note: string;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface OAuthStateRecord {
  id: string;
  owner_id: string;
  slot_index: number;
  state_hash: string;
  pkce_verifier_ciphertext: string;
  pkce_verifier_iv: string;
  redirect_uri: string;
  expires_at: number;
  consumed_at: number | null;
}

export interface EncryptedDriveTokenRecord {
  id: string;
  owner_id: string;
  slot_id: string;
  encrypted_refresh_token: string;
  refresh_token_iv: string;
  encrypted_access_token: string | null;
  access_token_iv: string | null;
  encryption_alg: string;
  key_version: number;
  scopes: string;
  token_expires_at: number | null;
  revoked_at: number | null;
}

export interface DriveSyncStateRow {
  id: string;
  owner_id: string;
  slot_index: number;
  start_page_token: string | null;
  sync_status: "idle" | "syncing" | "completed" | "error";
  last_sync_mode: "full" | "incremental" | null;
  last_sync_started_at: number | null;
  last_sync_completed_at: number | null;
  indexed_file_count: number;
  last_error: string | null;
  updated_at: number;
}

export interface DriveIndexedFileRow {
  id: string;
  owner_id: string;
  slot_index: number;
  drive_file_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  parent_ids_json: string;
  modified_time: string | null;
  md5_checksum: string | null;
  sha256_checksum: string | null;
  web_view_link: string | null;
  is_folder: number;
  trashed: number;
  deleted_at: number | null;
  content_category: string;
  ingestion_status: string;
  ingestion_note: string | null;
  last_indexed_at: number;
  updated_at: number;
}

export interface DriveUploadSessionRow {
  id: string;
  owner_id: string;
  slot_index: number;
  file_name: string;
  mime_type: string;
  total_size_bytes: number;
  bytes_uploaded: number;
  upload_uri_ciphertext: string;
  upload_uri_iv: string;
  status: "active" | "completed" | "cancelled" | "failed";
  drive_file_id: string | null;
  expires_at: number;
  created_at: number;
  updated_at: number;
}

export function deriveDriveAccessMode(scopes: string | null | undefined): DriveAccessMode {
  if (!scopes || scopes.trim().length === 0) return "none";
  const tokens = scopes.trim().split(/\s+/);
  if (tokens.includes("https://www.googleapis.com/auth/drive")) {
    return "readwrite";
  }
  if (
    tokens.includes("https://www.googleapis.com/auth/drive.readonly") ||
    tokens.includes("https://www.googleapis.com/auth/drive.file")
  ) {
    return "readonly";
  }
  return "none";
}

export async function ensureFiveDriveSlotsForOwner(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<void> {
  for (let slotIndex = 1; slotIndex <= 5; slotIndex++) {
    const slotCode = `DRV-0${slotIndex}`;
    await db
      .prepare(
        `INSERT OR IGNORE INTO drive_account_slots (
           id, owner_id, slot_index, slot_code, display_label,
           google_sub, linked_email, status, status_note,
           last_synced_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'unlinked', 'Unlinked · OAuth brokered server-side', NULL, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        ownerId,
        slotIndex,
        slotCode,
        `Drive Slot ${slotIndex}`,
        now,
        now
      )
      .run();
  }
}

export async function listDriveSlotsForOwner(
  db: D1Database,
  ownerId: string
): Promise<DriveSlotPublicDto[]> {
  await ensureFiveDriveSlotsForOwner(db, ownerId);

  const res = await db
    .prepare(
      `SELECT s.slot_index,
              s.slot_code,
              s.linked_email,
              s.display_label,
              s.status,
              s.status_note,
              s.last_synced_at,
              s.updated_at,
              t.scopes AS token_scopes,
              COALESCE(st.indexed_file_count, 0) AS indexed_file_count
       FROM drive_account_slots s
       LEFT JOIN drive_token_metadata t
         ON t.slot_id = s.id AND t.owner_id = s.owner_id AND t.revoked_at IS NULL
       LEFT JOIN drive_sync_state st
         ON st.owner_id = s.owner_id AND st.slot_index = s.slot_index
       WHERE s.owner_id = ?
       ORDER BY s.slot_index ASC`
    )
    .bind(ownerId)
    .all<{
      slot_index: number;
      slot_code: string;
      linked_email: string | null;
      display_label: string | null;
      status: DriveSlotStatusDb;
      status_note: string;
      last_synced_at: number | null;
      updated_at: number;
      token_scopes: string | null;
      indexed_file_count: number;
    }>();

  return res.results.map((r) => {
    const accessMode = r.status === "unlinked" ? "none" : deriveDriveAccessMode(r.token_scopes);
    return {
      slot_index: r.slot_index,
      slot_code: r.slot_code,
      linked_email: r.linked_email,
      display_label: r.display_label,
      linked: r.status === "linked",
      status: r.status,
      status_note: r.status_note,
      access_mode: accessMode,
      can_write: r.status === "linked" && accessMode === "readwrite",
      last_synced_at: r.last_synced_at ?? null,
      indexed_file_count: Number(r.indexed_file_count ?? 0),
      updated_at: r.updated_at,
    };
  });
}

export async function getDriveSlot(
  db: D1Database,
  ownerId: string,
  slotIndex: number
): Promise<DriveSlotRow | null> {
  await ensureFiveDriveSlotsForOwner(db, ownerId);
  return db
    .prepare(
      `SELECT * FROM drive_account_slots
       WHERE owner_id = ? AND slot_index = ?
       LIMIT 1`
    )
    .bind(ownerId, slotIndex)
    .first<DriveSlotRow>();
}

export async function updateDriveSlotStatus(
  db: D1Database,
  params: {
    slotId: string;
    status: DriveSlotStatusDb;
    statusNote: string;
    googleSub?: string | null;
    linkedEmail?: string | null;
    lastSyncedAt?: number | null;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `UPDATE drive_account_slots
       SET status = ?,
           status_note = ?,
           google_sub = COALESCE(?, google_sub),
           linked_email = COALESCE(?, linked_email),
           last_synced_at = COALESCE(?, last_synced_at),
           updated_at = ?
       WHERE id = ?`
    )
    .bind(
      params.status,
      params.statusNote,
      params.googleSub ?? null,
      params.linkedEmail ?? null,
      params.lastSyncedAt ?? null,
      now,
      params.slotId
    )
    .run();
}

export async function disconnectDriveSlotInDb(
  db: D1Database,
  params: {
    ownerId: string;
    slotId: string;
    slotIndex: number;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare("DELETE FROM drive_token_metadata WHERE owner_id = ? AND slot_id = ?")
    .bind(params.ownerId, params.slotId)
    .run();
  await db
    .prepare("DELETE FROM drive_file_index WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare("DELETE FROM drive_sync_state WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare("DELETE FROM drive_upload_sessions WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare("DELETE FROM oauth_states WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare(
      `UPDATE drive_account_slots
       SET status = 'unlinked',
           status_note = 'Unlinked · Account disconnected by owner',
           google_sub = NULL,
           linked_email = NULL,
           last_synced_at = NULL,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(now, params.slotId, params.ownerId)
    .run();
}

export async function insertOAuthState(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    slotIndex: number;
    stateHash: string;
    pkceVerifierCiphertext: string;
    pkceVerifierIv: string;
    redirectUri: string;
    expiresAt: number;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO oauth_states (
         id, owner_id, slot_index, state_hash, pkce_verifier_ciphertext,
         pkce_verifier_iv, redirect_uri, expires_at, consumed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    )
    .bind(
      params.id,
      params.ownerId,
      params.slotIndex,
      params.stateHash,
      params.pkceVerifierCiphertext,
      params.pkceVerifierIv,
      params.redirectUri,
      params.expiresAt,
      params.now
    )
    .run();
}

export async function consumeValidOAuthState(
  db: D1Database,
  stateHash: string,
  now: number
): Promise<OAuthStateRecord | null> {
  const row = await db
    .prepare(
      `SELECT * FROM oauth_states
       WHERE state_hash = ?
         AND consumed_at IS NULL
         AND expires_at > ?
       LIMIT 1`
    )
    .bind(stateHash, now)
    .first<OAuthStateRecord>();

  if (!row) return null;

  const updated = await db
    .prepare(
      `UPDATE oauth_states
       SET consumed_at = ?
       WHERE id = ? AND consumed_at IS NULL`
    )
    .bind(now, row.id)
    .run();

  if ((updated.meta?.changes ?? 0) < 1) {
    return null;
  }

  return row;
}

export async function cleanupExpiredOAuthStates(
  db: D1Database,
  now = Date.now()
): Promise<number> {
  const res = await db
    .prepare("DELETE FROM oauth_states WHERE expires_at <= ? OR consumed_at IS NOT NULL")
    .bind(now)
    .run();
  return Number(res.meta?.changes ?? 0);
}

export async function upsertDriveTokenMetadata(
  db: D1Database,
  params: {
    ownerId: string;
    slotId: string;
    encryptedRefreshToken: string;
    refreshTokenIv: string;
    encryptedAccessToken: string | null;
    accessTokenIv: string | null;
    scopes: string;
    tokenExpiresAt: number | null;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO drive_token_metadata (
         id, owner_id, slot_id, encrypted_refresh_token, refresh_token_iv,
         encrypted_access_token, access_token_iv, encryption_alg, key_version,
         scopes, token_expires_at, last_refreshed_at, revoked_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'AES-256-GCM', 1, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(slot_id) DO UPDATE SET
         encrypted_refresh_token = excluded.encrypted_refresh_token,
         refresh_token_iv = excluded.refresh_token_iv,
         encrypted_access_token = excluded.encrypted_access_token,
         access_token_iv = excluded.access_token_iv,
         scopes = excluded.scopes,
         token_expires_at = excluded.token_expires_at,
         last_refreshed_at = excluded.last_refreshed_at,
         revoked_at = NULL,
         updated_at = excluded.updated_at`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.slotId,
      params.encryptedRefreshToken,
      params.refreshTokenIv,
      params.encryptedAccessToken,
      params.accessTokenIv,
      params.scopes,
      params.tokenExpiresAt,
      params.now,
      params.now,
      params.now
    )
    .run();
}

export async function getDriveTokenMetadataForSlot(
  db: D1Database,
  ownerId: string,
  slotId: string
): Promise<EncryptedDriveTokenRecord | null> {
  return db
    .prepare(
      `SELECT id, owner_id, slot_id, encrypted_refresh_token, refresh_token_iv,
              encrypted_access_token, access_token_iv, encryption_alg, key_version,
              scopes, token_expires_at, revoked_at
       FROM drive_token_metadata
       WHERE owner_id = ? AND slot_id = ? AND revoked_at IS NULL
       LIMIT 1`
    )
    .bind(ownerId, slotId)
    .first<EncryptedDriveTokenRecord>();
}

export async function getDriveSyncState(
  db: D1Database,
  ownerId: string,
  slotIndex: number
): Promise<DriveSyncStateRow | null> {
  return db
    .prepare(
      `SELECT * FROM drive_sync_state
       WHERE owner_id = ? AND slot_index = ?
       LIMIT 1`
    )
    .bind(ownerId, slotIndex)
    .first<DriveSyncStateRow>();
}

export async function upsertDriveSyncState(
  db: D1Database,
  params: {
    ownerId: string;
    slotIndex: number;
    startPageToken?: string | null;
    syncStatus: "idle" | "syncing" | "completed" | "error";
    lastSyncMode?: "full" | "incremental" | null;
    lastSyncStartedAt?: number | null;
    lastSyncCompletedAt?: number | null;
    indexedFileCount?: number;
    lastError?: string | null;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO drive_sync_state (
         id, owner_id, slot_index, start_page_token, sync_status,
         last_sync_mode, last_sync_started_at, last_sync_completed_at,
         indexed_file_count, last_error, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, slot_index) DO UPDATE SET
         start_page_token = COALESCE(excluded.start_page_token, drive_sync_state.start_page_token),
         sync_status = excluded.sync_status,
         last_sync_mode = COALESCE(excluded.last_sync_mode, drive_sync_state.last_sync_mode),
         last_sync_started_at = COALESCE(excluded.last_sync_started_at, drive_sync_state.last_sync_started_at),
         last_sync_completed_at = COALESCE(excluded.last_sync_completed_at, drive_sync_state.last_sync_completed_at),
         indexed_file_count = COALESCE(excluded.indexed_file_count, drive_sync_state.indexed_file_count),
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.slotIndex,
      params.startPageToken ?? null,
      params.syncStatus,
      params.lastSyncMode ?? null,
      params.lastSyncStartedAt ?? null,
      params.lastSyncCompletedAt ?? null,
      params.indexedFileCount ?? 0,
      params.lastError ?? null,
      now
    )
    .run();
}

export async function upsertDriveIndexedFile(
  db: D1Database,
  params: {
    ownerId: string;
    slotIndex: number;
    driveFileId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    parentIds: string[];
    modifiedTime: string | null;
    md5Checksum?: string | null;
    sha256Checksum?: string | null;
    webViewLink?: string | null;
    isFolder: boolean;
    trashed: boolean;
    deletedAt?: number | null;
    contentCategory: string;
    ingestionStatus?: "indexed_metadata" | "extracted_text" | "multimodal_ready" | "manifest_inspected" | "metadata_only" | "failed";
    ingestionNote?: string | null;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO drive_file_index (
         id, owner_id, slot_index, drive_file_id, name, mime_type, size_bytes,
         parent_ids_json, modified_time, md5_checksum, sha256_checksum, web_view_link,
         is_folder, trashed, deleted_at, content_category, ingestion_status, ingestion_note,
         last_indexed_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, slot_index, drive_file_id) DO UPDATE SET
         name = excluded.name,
         mime_type = excluded.mime_type,
         size_bytes = excluded.size_bytes,
         parent_ids_json = excluded.parent_ids_json,
         modified_time = excluded.modified_time,
         md5_checksum = COALESCE(excluded.md5_checksum, drive_file_index.md5_checksum),
         sha256_checksum = COALESCE(excluded.sha256_checksum, drive_file_index.sha256_checksum),
         web_view_link = COALESCE(excluded.web_view_link, drive_file_index.web_view_link),
         is_folder = excluded.is_folder,
         trashed = excluded.trashed,
         deleted_at = excluded.deleted_at,
         content_category = excluded.content_category,
         ingestion_status = COALESCE(?, drive_file_index.ingestion_status),
         ingestion_note = COALESCE(?, drive_file_index.ingestion_note),
         last_indexed_at = excluded.last_indexed_at,
         updated_at = excluded.updated_at`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.slotIndex,
      params.driveFileId,
      params.name,
      params.mimeType,
      Math.max(0, params.sizeBytes),
      JSON.stringify(params.parentIds),
      params.modifiedTime,
      params.md5Checksum ?? null,
      params.sha256Checksum ?? null,
      params.webViewLink ?? null,
      params.isFolder ? 1 : 0,
      params.trashed ? 1 : 0,
      params.deletedAt ?? null,
      params.contentCategory,
      params.ingestionStatus ?? "indexed_metadata",
      params.ingestionNote ?? null,
      now,
      now,
      params.ingestionStatus ?? null,
      params.ingestionNote ?? null
    )
    .run();
}

export async function markDriveIndexedFileDeleted(
  db: D1Database,
  ownerId: string,
  slotIndex: number,
  driveFileId: string,
  now = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE drive_file_index
       SET deleted_at = ?, trashed = 1, updated_at = ?
       WHERE owner_id = ? AND slot_index = ? AND drive_file_id = ?`
    )
    .bind(now, now, ownerId, slotIndex, driveFileId)
    .run();
}

export async function countActiveIndexedFiles(
  db: D1Database,
  ownerId: string,
  slotIndex: number
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM drive_file_index
       WHERE owner_id = ? AND slot_index = ? AND deleted_at IS NULL AND trashed = 0`
    )
    .bind(ownerId, slotIndex)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function queryDriveFileIndex(
  db: D1Database,
  params: {
    ownerId: string;
    slotIndex: number;
    query?: string;
    category?: string;
    limit?: number;
    offset?: number;
  }
): Promise<DriveIndexedFileRow[]> {
  const conditions = ["owner_id = ?", "slot_index = ?", "deleted_at IS NULL", "trashed = 0"];
  const bindings: unknown[] = [params.ownerId, params.slotIndex];

  if (params.query && params.query.trim().length > 0) {
    conditions.push("LOWER(name) LIKE ?");
    bindings.push(`%${params.query.trim().toLowerCase()}%`);
  }
  if (params.category && params.category.trim().length > 0) {
    conditions.push("content_category = ?");
    bindings.push(params.category.trim());
  }

  const limit = Math.min(200, Math.max(1, params.limit ?? 50));
  const offset = Math.max(0, params.offset ?? 0);
  bindings.push(limit, offset);

  const res = await db
    .prepare(
      `SELECT * FROM drive_file_index
       WHERE ${conditions.join(" AND ")}
       ORDER BY is_folder DESC, COALESCE(modified_time, '') DESC, name ASC
       LIMIT ? OFFSET ?`
    )
    .bind(...bindings)
    .all<DriveIndexedFileRow>();
  return res.results;
}

export async function createDriveUploadSession(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    slotIndex: number;
    fileName: string;
    mimeType: string;
    totalSizeBytes: number;
    uploadUriCiphertext: string;
    uploadUriIv: string;
    expiresAt: number;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO drive_upload_sessions (
         id, owner_id, slot_index, file_name, mime_type, total_size_bytes,
         bytes_uploaded, upload_uri_ciphertext, upload_uri_iv, status,
         drive_file_id, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'active', NULL, ?, ?, ?)`
    )
    .bind(
      params.id,
      params.ownerId,
      params.slotIndex,
      params.fileName,
      params.mimeType,
      params.totalSizeBytes,
      params.uploadUriCiphertext,
      params.uploadUriIv,
      params.expiresAt,
      params.now,
      params.now
    )
    .run();
}

export async function getDriveUploadSession(
  db: D1Database,
  ownerId: string,
  slotIndex: number,
  sessionId: string
): Promise<DriveUploadSessionRow | null> {
  return db
    .prepare(
      `SELECT * FROM drive_upload_sessions
       WHERE id = ? AND owner_id = ? AND slot_index = ?
       LIMIT 1`
    )
    .bind(sessionId, ownerId, slotIndex)
    .first<DriveUploadSessionRow>();
}

export async function updateDriveUploadSessionProgress(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    bytesUploaded: number;
    status: "active" | "completed" | "cancelled" | "failed";
    driveFileId?: string | null;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `UPDATE drive_upload_sessions
       SET bytes_uploaded = ?,
           status = ?,
           drive_file_id = COALESCE(?, drive_file_id),
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      params.bytesUploaded,
      params.status,
      params.driveFileId ?? null,
      now,
      params.id,
      params.ownerId
    )
    .run();
}
