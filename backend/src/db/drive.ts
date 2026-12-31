export type DriveSlotStatusDb =
  | "unlinked"
  | "oauth_pending"
  | "linked"
  | "token_expired"
  | "error";

export type DriveAccessMode = "none" | "readonly" | "readwrite";

export type DriveTokenHealthStatus =
  | "healthy"
  | "expiring_soon"
  | "refreshing"
  | "temporary_error"
  | "revoked_or_expired"
  | "configuration_error"
  | "unlinked"
  | "unknown";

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
  // Additive reliability & health fields (migration 0020)
  token_health?: DriveTokenHealthStatus;
  last_refreshed_at?: number | null;
  token_expires_at?: number | null;
  last_refresh_error_code?: string | null;
  last_refresh_error?: string | null;
  consecutive_refresh_failures?: number;
  sync_status?: "idle" | "syncing" | "partial" | "completed" | "error";
  sync_has_more_pages?: boolean;
  sync_pages_processed?: number;
  sync_last_error?: string | null;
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
              t.last_refreshed_at AS last_refreshed_at,
              t.token_expires_at AS token_expires_at,
              COALESCE(st.indexed_file_count, 0) AS indexed_file_count,
              st.sync_status AS raw_sync_status,
              st.last_error AS sync_last_error,
              h.health_status AS health_status,
              h.last_refresh_error_code AS last_refresh_error_code,
              h.last_refresh_error AS last_refresh_error,
              COALESCE(h.consecutive_failures, 0) AS consecutive_refresh_failures,
              cp.last_run_had_more_pages AS cp_has_more_pages,
              cp.last_sync_summary_status AS cp_summary_status,
              COALESCE(cp.pages_processed_this_cycle, 0) AS cp_pages_processed
       FROM drive_account_slots s
       LEFT JOIN drive_token_metadata t
         ON t.slot_id = s.id AND t.owner_id = s.owner_id AND t.revoked_at IS NULL
       LEFT JOIN drive_sync_state st
         ON st.owner_id = s.owner_id AND st.slot_index = s.slot_index
       LEFT JOIN drive_token_health h
         ON h.slot_id = s.id AND h.owner_id = s.owner_id
       LEFT JOIN drive_sync_checkpoints cp
         ON cp.owner_id = s.owner_id AND cp.slot_index = s.slot_index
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
      last_refreshed_at: number | null;
      token_expires_at: number | null;
      indexed_file_count: number;
      raw_sync_status: "idle" | "syncing" | "completed" | "error" | null;
      sync_last_error: string | null;
      health_status: DriveTokenHealthStatus | null;
      last_refresh_error_code: string | null;
      last_refresh_error: string | null;
      consecutive_refresh_failures: number;
      cp_has_more_pages: number | null;
      cp_summary_status: "idle" | "partial" | "completed" | "error" | null;
      cp_pages_processed: number;
    }>();

  const now = Date.now();
  return res.results.map((r) => {
    const accessMode = r.status === "unlinked" ? "none" : deriveDriveAccessMode(r.token_scopes);
    const derivedHealth: DriveTokenHealthStatus = r.health_status
      ? r.health_status
      : r.status === "unlinked"
        ? "unlinked"
        : r.status === "token_expired"
          ? "revoked_or_expired"
          : r.status === "linked"
            ? r.token_expires_at !== null && r.token_expires_at <= now + 5 * 60 * 1000
              ? "expiring_soon"
              : "healthy"
            : "unknown";
    const hasMorePages = r.cp_has_more_pages === 1;
    const syncStatus: "idle" | "syncing" | "partial" | "completed" | "error" =
      hasMorePages
        ? "partial"
        : r.cp_summary_status && r.cp_summary_status !== "idle"
          ? r.cp_summary_status
          : r.raw_sync_status ?? "idle";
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
      token_health: derivedHealth,
      last_refreshed_at: r.last_refreshed_at ?? null,
      token_expires_at: r.token_expires_at ?? null,
      last_refresh_error_code: r.last_refresh_error_code ?? null,
      last_refresh_error: r.last_refresh_error ?? null,
      consecutive_refresh_failures: Number(r.consecutive_refresh_failures ?? 0),
      sync_status: syncStatus,
      sync_has_more_pages: hasMorePages,
      sync_pages_processed: Number(r.cp_pages_processed ?? 0),
      sync_last_error: r.sync_last_error ?? null,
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
    .prepare("DELETE FROM drive_token_refresh_locks WHERE owner_id = ? AND slot_id = ?")
    .bind(params.ownerId, params.slotId)
    .run();
  await db
    .prepare("DELETE FROM drive_token_health WHERE owner_id = ? AND slot_id = ?")
    .bind(params.ownerId, params.slotId)
    .run();
  await db
    .prepare("DELETE FROM drive_sync_checkpoints WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare("DELETE FROM drive_file_content_index WHERE owner_id = ? AND slot_index = ?")
    .bind(params.ownerId, params.slotIndex)
    .run();
  await db
    .prepare(
      `UPDATE drive_accounts_registry
       SET status = 'unlinked',
           access_mode = 'none',
           health_status = 'unlinked',
           google_sub = NULL,
           linked_email = NULL,
           last_synced_at = NULL,
           indexed_file_count = 0,
           updated_at = ?
       WHERE owner_id = ? AND legacy_slot_index = ?`
    )
    .bind(now, params.ownerId, params.slotIndex)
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

// ---------- Migration 0020: Refresh Locks, Health, Resumable Checkpoints, Content Search & Scalable Registry ----------

export async function tryAcquireDriveRefreshLock(
  db: D1Database,
  params: {
    slotId: string;
    ownerId: string;
    lockToken: string;
    ttlMs?: number;
    now?: number;
  }
): Promise<boolean> {
  const now = params.now ?? Date.now();
  const lockedUntil = now + (params.ttlMs ?? 30_000);
  const res = await db
    .prepare(
      `INSERT INTO drive_token_refresh_locks (slot_id, owner_id, lock_token, locked_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slot_id) DO UPDATE SET
         lock_token = excluded.lock_token,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at
       WHERE drive_token_refresh_locks.locked_until <= ?`
    )
    .bind(params.slotId, params.ownerId, params.lockToken, lockedUntil, now, now)
    .run();
  return Number(res.meta?.changes ?? 0) > 0;
}

export async function releaseDriveRefreshLock(
  db: D1Database,
  slotId: string,
  lockToken: string
): Promise<void> {
  await db
    .prepare("DELETE FROM drive_token_refresh_locks WHERE slot_id = ? AND lock_token = ?")
    .bind(slotId, lockToken)
    .run();
}

export interface DriveTokenHealthRow {
  slot_id: string;
  owner_id: string;
  health_status: DriveTokenHealthStatus;
  last_refresh_attempt_at: number | null;
  last_refresh_succeeded_at: number | null;
  last_refresh_error_code: string | null;
  last_refresh_error: string | null;
  consecutive_failures: number;
  oauth_app_mode_hint: "testing" | "production" | "internal" | "unknown";
  oauth_consent_hint: "verified" | "unverified" | "internal" | "unknown";
  updated_at: number;
}

export async function getDriveTokenHealth(
  db: D1Database,
  ownerId: string,
  slotId: string
): Promise<DriveTokenHealthRow | null> {
  return db
    .prepare("SELECT * FROM drive_token_health WHERE owner_id = ? AND slot_id = ? LIMIT 1")
    .bind(ownerId, slotId)
    .first<DriveTokenHealthRow>();
}

export async function upsertDriveTokenHealth(
  db: D1Database,
  params: {
    slotId: string;
    ownerId: string;
    healthStatus: DriveTokenHealthStatus;
    lastRefreshAttemptAt?: number | null;
    lastRefreshSucceededAt?: number | null;
    lastRefreshErrorCode?: string | null;
    lastRefreshError?: string | null;
    consecutiveFailures?: number;
    oauthAppModeHint?: "testing" | "production" | "internal" | "unknown";
    oauthConsentHint?: "verified" | "unverified" | "internal" | "unknown";
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO drive_token_health (
         slot_id, owner_id, health_status, last_refresh_attempt_at, last_refresh_succeeded_at,
         last_refresh_error_code, last_refresh_error, consecutive_failures,
         oauth_app_mode_hint, oauth_consent_hint, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slot_id) DO UPDATE SET
         health_status = excluded.health_status,
         last_refresh_attempt_at = COALESCE(excluded.last_refresh_attempt_at, drive_token_health.last_refresh_attempt_at),
         last_refresh_succeeded_at = COALESCE(excluded.last_refresh_succeeded_at, drive_token_health.last_refresh_succeeded_at),
         last_refresh_error_code = excluded.last_refresh_error_code,
         last_refresh_error = excluded.last_refresh_error,
         consecutive_failures = excluded.consecutive_failures,
         oauth_app_mode_hint = COALESCE(excluded.oauth_app_mode_hint, drive_token_health.oauth_app_mode_hint),
         oauth_consent_hint = COALESCE(excluded.oauth_consent_hint, drive_token_health.oauth_consent_hint),
         updated_at = excluded.updated_at`
    )
    .bind(
      params.slotId,
      params.ownerId,
      params.healthStatus,
      params.lastRefreshAttemptAt ?? null,
      params.lastRefreshSucceededAt ?? null,
      params.lastRefreshErrorCode ?? null,
      params.lastRefreshError ? params.lastRefreshError.slice(0, 400) : null,
      Math.max(0, params.consecutiveFailures ?? 0),
      params.oauthAppModeHint ?? "unknown",
      params.oauthConsentHint ?? "unknown",
      now
    )
    .run();
}

export interface DriveSyncCheckpointRow {
  owner_id: string;
  slot_index: number;
  sync_phase: "idle" | "full_resuming" | "incremental_resuming" | "completed" | "error";
  pending_list_page_token: string | null;
  pending_changes_page_token: string | null;
  pending_baseline_start_token: string | null;
  pages_processed_this_cycle: number;
  files_processed_this_cycle: number;
  last_run_had_more_pages: number;
  last_sync_summary_status: "idle" | "partial" | "completed" | "error";
  updated_at: number;
}

export async function getDriveSyncCheckpoint(
  db: D1Database,
  ownerId: string,
  slotIndex: number
): Promise<DriveSyncCheckpointRow | null> {
  return db
    .prepare("SELECT * FROM drive_sync_checkpoints WHERE owner_id = ? AND slot_index = ? LIMIT 1")
    .bind(ownerId, slotIndex)
    .first<DriveSyncCheckpointRow>();
}

export async function upsertDriveSyncCheckpoint(
  db: D1Database,
  params: {
    ownerId: string;
    slotIndex: number;
    syncPhase: DriveSyncCheckpointRow["sync_phase"];
    pendingListPageToken: string | null;
    pendingChangesPageToken: string | null;
    pendingBaselineStartToken: string | null;
    pagesProcessedThisCycle: number;
    filesProcessedThisCycle: number;
    lastRunHadMorePages: boolean;
    lastSyncSummaryStatus: DriveSyncCheckpointRow["last_sync_summary_status"];
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO drive_sync_checkpoints (
         owner_id, slot_index, sync_phase, pending_list_page_token, pending_changes_page_token,
         pending_baseline_start_token, pages_processed_this_cycle, files_processed_this_cycle,
         last_run_had_more_pages, last_sync_summary_status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, slot_index) DO UPDATE SET
         sync_phase = excluded.sync_phase,
         pending_list_page_token = excluded.pending_list_page_token,
         pending_changes_page_token = excluded.pending_changes_page_token,
         pending_baseline_start_token = excluded.pending_baseline_start_token,
         pages_processed_this_cycle = excluded.pages_processed_this_cycle,
         files_processed_this_cycle = excluded.files_processed_this_cycle,
         last_run_had_more_pages = excluded.last_run_had_more_pages,
         last_sync_summary_status = excluded.last_sync_summary_status,
         updated_at = excluded.updated_at`
    )
    .bind(
      params.ownerId,
      params.slotIndex,
      params.syncPhase,
      params.pendingListPageToken,
      params.pendingChangesPageToken,
      params.pendingBaselineStartToken,
      Math.max(0, params.pagesProcessedThisCycle),
      Math.max(0, params.filesProcessedThisCycle),
      params.lastRunHadMorePages ? 1 : 0,
      params.lastSyncSummaryStatus,
      now
    )
    .run();
}

export async function upsertDriveFileContentIndex(
  db: D1Database,
  params: {
    ownerId: string;
    slotIndex: number;
    driveFileId: string;
    fileName: string;
    mimeType: string;
    contentCategory: string;
    sha256Checksum: string | null;
    extractedText: string;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  const bounded = params.extractedText.slice(0, 16_000);
  const excerpt = bounded.slice(0, 400);
  const wordCount = bounded.trim().length > 0 ? bounded.trim().split(/\s+/).length : 0;

  await db
    .prepare(
      `INSERT INTO drive_file_content_index (
         owner_id, slot_index, drive_file_id, file_name, mime_type, content_category,
         sha256_checksum, extracted_excerpt, searchable_text, word_count, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, slot_index, drive_file_id) DO UPDATE SET
         file_name = excluded.file_name,
         mime_type = excluded.mime_type,
         content_category = excluded.content_category,
         sha256_checksum = COALESCE(excluded.sha256_checksum, drive_file_content_index.sha256_checksum),
         extracted_excerpt = excluded.extracted_excerpt,
         searchable_text = excluded.searchable_text,
         word_count = excluded.word_count,
         updated_at = excluded.updated_at`
    )
    .bind(
      params.ownerId,
      params.slotIndex,
      params.driveFileId,
      params.fileName,
      params.mimeType,
      params.contentCategory,
      params.sha256Checksum,
      excerpt,
      bounded.toLowerCase(),
      wordCount,
      now
    )
    .run();
}

export interface DriveCrossAccountSearchResult {
  slot_index: number;
  drive_file_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  content_category: string;
  web_view_link: string | null;
  modified_time: string | null;
  sha256_checksum: string | null;
  extracted_excerpt: string | null;
  match_source: "filename" | "content" | "both";
}

export async function searchDriveKnowledgeAcrossAccounts(
  db: D1Database,
  ownerId: string,
  query: string,
  options?: {
    slotIndex?: number;
    category?: string;
    limit?: number;
  }
): Promise<DriveCrossAccountSearchResult[]> {
  const clean = query.trim().toLowerCase();
  if (!clean) return [];
  const like = `%${clean}%`;
  const limit = Math.min(100, Math.max(1, options?.limit ?? 30));
  const filters = ["f.owner_id = ?", "f.deleted_at IS NULL", "f.trashed = 0"];
  const bindings: unknown[] = [like, like, ownerId];

  if (options?.slotIndex !== undefined) {
    filters.push("f.slot_index = ?");
    bindings.push(options.slotIndex);
  }
  if (options?.category && options.category.trim().length > 0) {
    filters.push("f.content_category = ?");
    bindings.push(options.category.trim());
  }
  filters.push("(LOWER(f.name) LIKE ? OR (c.searchable_text IS NOT NULL AND c.searchable_text LIKE ?))");
  bindings.push(like, like, limit);

  const res = await db
    .prepare(
      `SELECT f.slot_index,
              f.drive_file_id,
              f.name,
              f.mime_type,
              f.size_bytes,
              f.content_category,
              f.web_view_link,
              f.modified_time,
              COALESCE(f.sha256_checksum, c.sha256_checksum) AS sha256_checksum,
              c.extracted_excerpt,
              CASE
                WHEN LOWER(f.name) LIKE ? AND c.searchable_text LIKE ? THEN 'both'
                WHEN c.searchable_text IS NOT NULL AND c.searchable_text LIKE ? THEN 'content'
                ELSE 'filename'
              END AS match_source
       FROM drive_file_index f
       LEFT JOIN drive_file_content_index c
         ON c.owner_id = f.owner_id AND c.slot_index = f.slot_index AND c.drive_file_id = f.drive_file_id
       WHERE ${filters.join(" AND ")}
       ORDER BY (match_source = 'both') DESC, (match_source = 'content') DESC, COALESCE(f.modified_time, '') DESC
       LIMIT ?`
    )
    .bind(like, ...bindings)
    .all<DriveCrossAccountSearchResult>();

  return res.results;
}

export interface DriveDuplicateGroup {
  checksum_type: "sha256" | "md5";
  checksum: string;
  occurrences: Array<{
    slot_index: number;
    drive_file_id: string;
    name: string;
    size_bytes: number;
    modified_time: string | null;
  }>;
}

export async function findDuplicateDriveFiles(
  db: D1Database,
  ownerId: string,
  limitGroups = 50
): Promise<DriveDuplicateGroup[]> {
  const rows = await db
    .prepare(
      `SELECT slot_index, drive_file_id, name, size_bytes, modified_time, sha256_checksum, md5_checksum
       FROM drive_file_index
       WHERE owner_id = ? AND deleted_at IS NULL AND trashed = 0 AND is_folder = 0
         AND (sha256_checksum IS NOT NULL OR md5_checksum IS NOT NULL)
       ORDER BY size_bytes DESC, name ASC
       LIMIT 1000`
    )
    .bind(ownerId)
    .all<{
      slot_index: number;
      drive_file_id: string;
      name: string;
      size_bytes: number;
      modified_time: string | null;
      sha256_checksum: string | null;
      md5_checksum: string | null;
    }>();

  const grouped = new Map<string, DriveDuplicateGroup>();
  for (const r of rows.results) {
    const checksumType: "sha256" | "md5" = r.sha256_checksum ? "sha256" : "md5";
    const checksum = (r.sha256_checksum ?? r.md5_checksum ?? "").trim();
    if (!checksum) continue;
    const key = `${checksumType}:${checksum}`;
    const existing = grouped.get(key) ?? {
      checksum_type: checksumType,
      checksum,
      occurrences: [],
    };
    existing.occurrences.push({
      slot_index: r.slot_index,
      drive_file_id: r.drive_file_id,
      name: r.name,
      size_bytes: r.size_bytes,
      modified_time: r.modified_time,
    });
    grouped.set(key, existing);
  }

  return Array.from(grouped.values())
    .filter((g) => g.occurrences.length > 1)
    .slice(0, Math.max(1, limitGroups));
}

export interface DriveRegistryAccountDto {
  account_id: string;
  legacy_slot_index: number | null;
  display_label: string | null;
  linked_email: string | null;
  status: DriveSlotStatusDb;
  access_mode: DriveAccessMode;
  health_status: string;
  last_synced_at: number | null;
  indexed_file_count: number;
  updated_at: number;
}

export async function syncLegacySlotsIntoRegistry(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<void> {
  const slots = await listDriveSlotsForOwner(db, ownerId);
  for (const s of slots) {
    await db
      .prepare(
        `INSERT INTO drive_accounts_registry (
           account_id, owner_id, legacy_slot_index, display_label, linked_email,
           status, access_mode, health_status, last_synced_at, indexed_file_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, legacy_slot_index) DO UPDATE SET
           display_label = excluded.display_label,
           linked_email = excluded.linked_email,
           status = excluded.status,
           access_mode = excluded.access_mode,
           health_status = excluded.health_status,
           last_synced_at = excluded.last_synced_at,
           indexed_file_count = excluded.indexed_file_count,
           updated_at = excluded.updated_at`
      )
      .bind(
        `legacy-${ownerId.slice(0, 8)}-${s.slot_index}`,
        ownerId,
        s.slot_index,
        s.display_label,
        s.linked_email,
        s.status,
        s.access_mode,
        s.token_health ?? "unknown",
        s.last_synced_at,
        s.indexed_file_count,
        now,
        now
      )
      .run();
  }
}

export async function listDriveAccountsPaginated(
  db: D1Database,
  ownerId: string,
  limit = 20,
  offset = 0
): Promise<{ accounts: DriveRegistryAccountDto[]; total: number; supportsExpansionBeyondFive: boolean }> {
  await syncLegacySlotsIntoRegistry(db, ownerId);
  const clampedLimit = Math.min(100, Math.max(1, limit));
  const clampedOffset = Math.max(0, offset);

  const [countRow, rows] = await Promise.all([
    db
      .prepare("SELECT COUNT(*) AS cnt FROM drive_accounts_registry WHERE owner_id = ?")
      .bind(ownerId)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT account_id, legacy_slot_index, display_label, linked_email, status,
                access_mode, health_status, last_synced_at, indexed_file_count, updated_at
         FROM drive_accounts_registry
         WHERE owner_id = ?
         ORDER BY COALESCE(legacy_slot_index, 999999) ASC, updated_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(ownerId, clampedLimit, clampedOffset)
      .all<DriveRegistryAccountDto>(),
  ]);

  return {
    accounts: rows.results,
    total: Number(countRow?.cnt ?? 0),
    supportsExpansionBeyondFive: true,
  };
}
