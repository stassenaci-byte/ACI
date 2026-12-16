export async function ensureFiveDriveSlotsForOwner(db, ownerId, now = Date.now()) {
    for (let slotIndex = 1; slotIndex <= 5; slotIndex++) {
        const slotCode = `DRV-0${slotIndex}`;
        await db
            .prepare(`INSERT OR IGNORE INTO drive_account_slots (
           id, owner_id, slot_index, slot_code, display_label,
           google_sub, linked_email, status, status_note,
           last_synced_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'unlinked', 'Unlinked · OAuth brokered server-side', NULL, ?, ?)`)
            .bind(crypto.randomUUID(), ownerId, slotIndex, slotCode, `Drive Slot ${slotIndex}`, now, now)
            .run();
    }
}
export async function listDriveSlotsForOwner(db, ownerId) {
    await ensureFiveDriveSlotsForOwner(db, ownerId);
    const res = await db
        .prepare(`SELECT slot_index, slot_code, linked_email, display_label, status, status_note, updated_at
       FROM drive_account_slots
       WHERE owner_id = ?
       ORDER BY slot_index ASC`)
        .bind(ownerId)
        .all();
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
export async function getDriveSlot(db, ownerId, slotIndex) {
    await ensureFiveDriveSlotsForOwner(db, ownerId);
    return db
        .prepare(`SELECT * FROM drive_account_slots
       WHERE owner_id = ? AND slot_index = ?
       LIMIT 1`)
        .bind(ownerId, slotIndex)
        .first();
}
export async function updateDriveSlotStatus(db, params) {
    const now = params.now ?? Date.now();
    await db
        .prepare(`UPDATE drive_account_slots
       SET status = ?,
           status_note = ?,
           google_sub = COALESCE(?, google_sub),
           linked_email = COALESCE(?, linked_email),
           updated_at = ?
       WHERE id = ?`)
        .bind(params.status, params.statusNote, params.googleSub ?? null, params.linkedEmail ?? null, now, params.slotId)
        .run();
}
export async function insertOAuthState(db, params) {
    await db
        .prepare(`INSERT INTO oauth_states (
         id, owner_id, slot_index, state_hash, pkce_verifier_ciphertext,
         pkce_verifier_iv, redirect_uri, expires_at, consumed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`)
        .bind(params.id, params.ownerId, params.slotIndex, params.stateHash, params.pkceVerifierCiphertext, params.pkceVerifierIv, params.redirectUri, params.expiresAt, params.now)
        .run();
}
export async function consumeValidOAuthState(db, stateHash, now) {
    const row = await db
        .prepare(`SELECT * FROM oauth_states
       WHERE state_hash = ?
         AND consumed_at IS NULL
         AND expires_at > ?
       LIMIT 1`)
        .bind(stateHash, now)
        .first();
    if (!row)
        return null;
    const updated = await db
        .prepare(`UPDATE oauth_states
       SET consumed_at = ?
       WHERE id = ? AND consumed_at IS NULL`)
        .bind(now, row.id)
        .run();
    if ((updated.meta?.changes ?? 0) < 1) {
        return null;
    }
    return row;
}
export async function cleanupExpiredOAuthStates(db, now = Date.now()) {
    const res = await db
        .prepare("DELETE FROM oauth_states WHERE expires_at <= ? OR consumed_at IS NOT NULL")
        .bind(now)
        .run();
    return Number(res.meta?.changes ?? 0);
}
export async function upsertDriveTokenMetadata(db, params) {
    await db
        .prepare(`INSERT INTO drive_token_metadata (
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
         updated_at = excluded.updated_at`)
        .bind(crypto.randomUUID(), params.ownerId, params.slotId, params.encryptedRefreshToken, params.refreshTokenIv, params.encryptedAccessToken, params.accessTokenIv, params.scopes, params.tokenExpiresAt, params.now, params.now, params.now)
        .run();
}
export async function getDriveTokenMetadataForSlot(db, ownerId, slotId) {
    return db
        .prepare(`SELECT id, owner_id, slot_id, encrypted_refresh_token, refresh_token_iv,
              encrypted_access_token, access_token_iv, encryption_alg, key_version,
              scopes, token_expires_at, revoked_at
       FROM drive_token_metadata
       WHERE owner_id = ? AND slot_id = ? AND revoked_at IS NULL
       LIMIT 1`)
        .bind(ownerId, slotId)
        .first();
}
//# sourceMappingURL=drive.js.map