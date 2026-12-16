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

export class OwnerAlreadyExistsError extends Error {
  constructor(message = "ACI owner account is already initialized.") {
    super(message);
    this.name = "OwnerAlreadyExistsError";
  }
}

export interface AuthRateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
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
  try {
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
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/UNIQUE constraint|SQLITE_CONSTRAINT/i.test(message)) {
      throw new OwnerAlreadyExistsError();
    }
    throw err;
  }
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

export async function cleanupExpiredSessions(
  db: D1Database,
  now = Date.now()
): Promise<number> {
  const res = await db
    .prepare("DELETE FROM aci_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL")
    .bind(now)
    .run();
  return Number(res.meta?.changes ?? 0);
}

export async function checkAuthRateLimits(
  db: D1Database,
  rateKeys: string[],
  now = Date.now()
): Promise<AuthRateLimitCheckResult> {
  if (rateKeys.length === 0) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  let maxLockedUntil = 0;
  for (const key of rateKeys) {
    const row = await db
      .prepare("SELECT locked_until FROM auth_rate_limits WHERE rate_key = ? LIMIT 1")
      .bind(key)
      .first<{ locked_until: number | null }>();
    if (row && typeof row.locked_until === "number" && row.locked_until > now) {
      if (row.locked_until > maxLockedUntil) {
        maxLockedUntil = row.locked_until;
      }
    }
  }

  if (maxLockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((maxLockedUntil - now) / 1000)),
    };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function recordAuthFailure(
  db: D1Database,
  rateKey: string,
  options: {
    now?: number;
    windowMs: number;
    maxAttempts: number;
    lockoutMs: number;
  }
): Promise<void> {
  const now = options.now ?? Date.now();
  const initialLockedUntil = options.maxAttempts <= 1 ? now + options.lockoutMs : null;

  await db
    .prepare(
      `INSERT INTO auth_rate_limits (rate_key, failed_count, window_started_at, locked_until, updated_at)
       VALUES (?, 1, ?, ?, ?)
       ON CONFLICT(rate_key) DO UPDATE SET
         failed_count = CASE
           WHEN auth_rate_limits.locked_until IS NOT NULL AND auth_rate_limits.locked_until > excluded.updated_at
             THEN auth_rate_limits.failed_count + 1
           WHEN excluded.updated_at - auth_rate_limits.window_started_at > ?
             THEN 1
           ELSE auth_rate_limits.failed_count + 1
         END,
         window_started_at = CASE
           WHEN auth_rate_limits.locked_until IS NOT NULL AND auth_rate_limits.locked_until > excluded.updated_at
             THEN auth_rate_limits.window_started_at
           WHEN excluded.updated_at - auth_rate_limits.window_started_at > ?
             THEN excluded.window_started_at
           ELSE auth_rate_limits.window_started_at
         END,
         locked_until = CASE
           WHEN auth_rate_limits.locked_until IS NOT NULL AND auth_rate_limits.locked_until > excluded.updated_at
             THEN auth_rate_limits.locked_until
           WHEN excluded.updated_at - auth_rate_limits.window_started_at > ?
             THEN CASE WHEN 1 >= ? THEN excluded.updated_at + ? ELSE NULL END
           WHEN auth_rate_limits.failed_count + 1 >= ?
             THEN excluded.updated_at + ?
           ELSE NULL
         END,
         updated_at = excluded.updated_at`
    )
    .bind(
      rateKey,
      now,
      initialLockedUntil,
      now,
      options.windowMs,
      options.windowMs,
      options.windowMs,
      options.maxAttempts,
      options.lockoutMs,
      options.maxAttempts,
      options.lockoutMs
    )
    .run();
}

export async function clearAuthRateLimits(db: D1Database, rateKeys: string[]): Promise<void> {
  for (const key of rateKeys) {
    await db.prepare("DELETE FROM auth_rate_limits WHERE rate_key = ?").bind(key).run();
  }
}

export async function cleanupStaleAuthRateLimits(
  db: D1Database,
  now = Date.now(),
  staleAfterMs = 24 * 60 * 60 * 1000
): Promise<number> {
  const cutoff = now - staleAfterMs;
  const res = await db
    .prepare(
      `DELETE FROM auth_rate_limits
       WHERE updated_at <= ?
         AND (locked_until IS NULL OR locked_until <= ?)`
    )
    .bind(cutoff, now)
    .run();
  return Number(res.meta?.changes ?? 0);
}
