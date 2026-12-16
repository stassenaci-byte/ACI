export type DriveSlotStatusDb =
  | "unlinked"
  | "oauth_pending"
  | "linked"
  | "token_expired"
  | "error";

export interface DriveSlotPublicDto {
  slot_index: number;
  slot_code: string;
  linked_email: string | null;
  display_label: string | null;
  linked: boolean;
  status: DriveSlotStatusDb;
  status_note: string;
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
      `SELECT slot_index, slot_code, linked_email, display_label, status, status_note, updated_at
       FROM drive_account_slots
       WHERE owner_id = ?
       ORDER BY slot_index ASC`
    )
    .bind(ownerId)
    .all<{
      slot_index: number;
      slot_code: string;
      linked_email: string | null;
      display_label: string | null;
      status: DriveSlotStatusDb;
      status_note: string;
      updated_at: number;
    }>();

  return res.results.map((r) => ({
    slot_index: r.slot_index,
    slot_code: r.slot_code,
    linked_email: r.linked_email,
    display_label: r.display_label,
    linked: r.status === "linked",
    status: r.status,
    status_note: r.status_note,
    updated_at: r.updated_at,
  }));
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
           updated_at = ?
       WHERE id = ?`
    )
    .bind(
      params.status,
      params.statusNote,
      params.googleSub ?? null,
      params.linkedEmail ?? null,
      now,
      params.slotId
    )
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
