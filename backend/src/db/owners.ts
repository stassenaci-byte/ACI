export interface OwnerRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  passwordSalt: string;
  createdAt: number;
}

export interface SessionLookupResult {
  sessionId: string;
  ownerId: string;
  email: string;
  displayName: string;
  expiresAt: number;
}

export async function countOwners(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS cnt FROM aci_owners").first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function findOwnerByEmail(db: D1Database, email: string): Promise<OwnerRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, email, display_name, password_hash, password_salt, created_at
       FROM aci_owners
       WHERE lower(email) = lower(?)
       LIMIT 1`
    )
    .bind(email.trim())
    .first<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      password_salt: string;
      created_at: number;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    createdAt: row.created_at,
  };
}

export async function createOwner(
  db: D1Database,
  params: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
    passwordSalt: string;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO aci_owners (id, email, display_name, password_hash, password_salt, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'owner', ?, ?)`
    )
    .bind(
      params.id,
      params.email.trim().toLowerCase(),
      params.displayName.trim(),
      params.passwordHash,
      params.passwordSalt,
      params.now,
      params.now
    )
    .run();
}

export async function createSession(
  db: D1Database,
  params: {
    id: string;
    ownerId: string;
    tokenHash: string;
    deviceLabel: string | null;
    expiresAt: number;
    now: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO aci_sessions (id, owner_id, token_hash, device_label, expires_at, revoked_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .bind(
      params.id,
      params.ownerId,
      params.tokenHash,
      params.deviceLabel,
      params.expiresAt,
      params.now,
      params.now
    )
    .run();
}

export async function findValidSessionByHash(
  db: D1Database,
  tokenHash: string,
  now: number
): Promise<SessionLookupResult | null> {
  const row = await db
    .prepare(
      `SELECT s.id AS session_id, s.owner_id, s.expires_at, o.email, o.display_name
       FROM aci_sessions s
       INNER JOIN aci_owners o ON o.id = s.owner_id
       WHERE s.token_hash = ?
         AND s.revoked_at IS NULL
         AND s.expires_at > ?
       LIMIT 1`
    )
    .bind(tokenHash, now)
    .first<{
      session_id: string;
      owner_id: string;
      expires_at: number;
      email: string;
      display_name: string;
    }>();

  if (!row) return null;
  return {
    sessionId: row.session_id,
    ownerId: row.owner_id,
    email: row.email,
    displayName: row.display_name,
    expiresAt: row.expires_at,
  };
}

export async function touchSession(db: D1Database, sessionId: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE aci_sessions SET last_seen_at = ? WHERE id = ?")
    .bind(now, sessionId)
    .run();
}

export async function revokeSession(db: D1Database, sessionId: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE aci_sessions SET revoked_at = ? WHERE id = ?")
    .bind(now, sessionId)
    .run();
}
