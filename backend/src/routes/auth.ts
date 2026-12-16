import {
  checkAuthRateLimits,
  cleanupExpiredSessions,
  cleanupStaleAuthRateLimits,
  clearAuthRateLimits,
  countOwners,
  createOwner,
  createSession,
  findOwnerByEmail,
  OwnerAlreadyExistsError,
  recordAuthFailure,
  revokeSession,
} from "../db/owners.js";
import { ensureFiveDriveSlotsForOwner } from "../db/drive.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { isValidEmail, readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import {
  constantTimeEqual,
  generateRandomBytes,
  hashPasswordPbkdf2,
  sha256Hex,
  toBase64Url,
  verifyPasswordPbkdf2,
} from "../security/crypto.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const AUTH_RATE_LIMIT_LOCKOUT_MS = 15 * 60 * 1000;
const BOOTSTRAP_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_EMAIL_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_IP_MAX_FAILED_ATTEMPTS = 15;

// Constant 32-byte hash and 16-byte salt (Base64) so unknown-email login attempts
// still execute 100,000 PBKDF2-SHA256 iterations before returning 401.
const DUMMY_PBKDF2_HASH = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const DUMMY_PBKDF2_SALT = "AAAAAAAAAAAAAAAAAAAAAA==";

function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp && cfIp.length > 0) return cfIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded && forwarded.length > 0) return forwarded;
  return "direct";
}

export async function handleOwnerBootstrap(ctx: RouteContext): Promise<Response> {
  const configuredSecret =
    typeof ctx.env.ACI_BOOTSTRAP_SECRET === "string" ? ctx.env.ACI_BOOTSTRAP_SECRET.trim() : "";
  if (configuredSecret.length === 0) {
    return jsonError(
      503,
      "BOOTSTRAP_NOT_CONFIGURED",
      "Owner bootstrap is unavailable because ACI_BOOTSTRAP_SECRET is not configured."
    );
  }

  const now = Date.now();
  const ipKey = `bootstrap:ip:${await sha256Hex(extractClientIp(ctx.request))}`;
  const rateLimit = await checkAuthRateLimits(ctx.env.DB, [ipKey], now);
  if (!rateLimit.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many failed bootstrap attempts. Please try again later.",
      { "Retry-After": String(rateLimit.retryAfterSeconds) }
    );
  }

  const body = await readJsonBody<{
    email?: unknown;
    display_name?: unknown;
    password?: unknown;
    bootstrap_secret?: unknown;
    device_label?: unknown;
  }>(ctx.request);
  if (!body.ok) {
    return jsonError(400, "INVALID_REQUEST", body.error);
  }

  const providedSecret =
    typeof body.data.bootstrap_secret === "string" ? body.data.bootstrap_secret.trim() : "";
  if (providedSecret.length === 0 || !constantTimeEqual(providedSecret, configuredSecret)) {
    await recordAuthFailure(ctx.env.DB, ipKey, {
      now,
      windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
      maxAttempts: BOOTSTRAP_MAX_FAILED_ATTEMPTS,
      lockoutMs: AUTH_RATE_LIMIT_LOCKOUT_MS,
    });
    return jsonError(403, "FORBIDDEN", "Invalid bootstrap secret.");
  }

  const ownerCount = await countOwners(ctx.env.DB);
  if (ownerCount > 0) {
    return jsonError(
      409,
      "OWNER_ALREADY_EXISTS",
      "ACI owner account is already initialized. Sign in via POST /v1/owner/login."
    );
  }

  if (!isValidEmail(body.data.email)) {
    return jsonError(400, "INVALID_EMAIL", "Provide a valid owner email address.");
  }
  const password = typeof body.data.password === "string" ? body.data.password : "";
  if (password.length < 12) {
    return jsonError(400, "WEAK_PASSWORD", "Owner password must be at least 12 characters.");
  }

  const displayName =
    typeof body.data.display_name === "string" && body.data.display_name.trim().length > 0
      ? body.data.display_name.trim().slice(0, 80)
      : "ACI Owner";

  const ownerId = crypto.randomUUID();
  const { hash, salt } = await hashPasswordPbkdf2(password);

  try {
    await createOwner(ctx.env.DB, {
      id: ownerId,
      email: body.data.email,
      displayName,
      passwordHash: hash,
      passwordSalt: salt,
      now,
    });
  } catch (err) {
    if (err instanceof OwnerAlreadyExistsError) {
      return jsonError(
        409,
        "OWNER_ALREADY_EXISTS",
        "ACI owner account is already initialized. Sign in via POST /v1/owner/login."
      );
    }
    throw err;
  }

  await ensureFiveDriveSlotsForOwner(ctx.env.DB, ownerId, now);
  await clearAuthRateLimits(ctx.env.DB, [ipKey]);
  await cleanupExpiredSessions(ctx.env.DB, now);
  await cleanupStaleAuthRateLimits(ctx.env.DB, now);

  const rawSessionToken = toBase64Url(generateRandomBytes(32));
  const tokenHash = await sha256Hex(rawSessionToken);
  const expiresAt = now + SESSION_TTL_MS;
  const deviceLabel =
    typeof body.data.device_label === "string" ? body.data.device_label.slice(0, 80) : null;

  await createSession(ctx.env.DB, {
    id: crypto.randomUUID(),
    ownerId,
    tokenHash,
    deviceLabel,
    expiresAt,
    now,
  });

  return jsonOk(
    {
      owner: {
        id: ownerId,
        email: body.data.email.trim().toLowerCase(),
        display_name: displayName,
      },
      session_token: rawSessionToken,
      expires_at: expiresAt,
    },
    201
  );
}

export async function handleOwnerLogin(ctx: RouteContext): Promise<Response> {
  const body = await readJsonBody<{
    email?: unknown;
    password?: unknown;
    device_label?: unknown;
  }>(ctx.request);
  if (!body.ok) {
    return jsonError(400, "INVALID_REQUEST", body.error);
  }

  const now = Date.now();
  const ipKey = `login:ip:${await sha256Hex(extractClientIp(ctx.request))}`;
  const normalizedEmail = isValidEmail(body.data.email) ? body.data.email.trim().toLowerCase() : null;
  const validEmail = normalizedEmail !== null;
  const emailKey = normalizedEmail ? `login:email:${await sha256Hex(normalizedEmail)}` : null;
  const rateKeys = emailKey ? [ipKey, emailKey] : [ipKey];

  const rateLimit = await checkAuthRateLimits(ctx.env.DB, rateKeys, now);
  if (!rateLimit.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many failed login attempts. Please try again later.",
      { "Retry-After": String(rateLimit.retryAfterSeconds) }
    );
  }

  const candidatePassword = typeof body.data.password === "string" ? body.data.password : null;
  const owner = normalizedEmail ? await findOwnerByEmail(ctx.env.DB, normalizedEmail) : null;

  const passwordMatches = await verifyPasswordPbkdf2(
    candidatePassword ?? "",
    owner?.passwordHash ?? DUMMY_PBKDF2_HASH,
    owner?.passwordSalt ?? DUMMY_PBKDF2_SALT
  );

  if (!validEmail || candidatePassword === null || !owner || !passwordMatches) {
    await recordAuthFailure(ctx.env.DB, ipKey, {
      now,
      windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
      maxAttempts: LOGIN_IP_MAX_FAILED_ATTEMPTS,
      lockoutMs: AUTH_RATE_LIMIT_LOCKOUT_MS,
    });
    if (emailKey) {
      await recordAuthFailure(ctx.env.DB, emailKey, {
        now,
        windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
        maxAttempts: LOGIN_EMAIL_MAX_FAILED_ATTEMPTS,
        lockoutMs: AUTH_RATE_LIMIT_LOCKOUT_MS,
      });
    }
    return jsonError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  await clearAuthRateLimits(ctx.env.DB, rateKeys);
  await cleanupExpiredSessions(ctx.env.DB, now);
  await cleanupStaleAuthRateLimits(ctx.env.DB, now);

  const rawSessionToken = toBase64Url(generateRandomBytes(32));
  const tokenHash = await sha256Hex(rawSessionToken);
  const expiresAt = now + SESSION_TTL_MS;
  const deviceLabel =
    typeof body.data.device_label === "string" ? body.data.device_label.slice(0, 80) : null;

  await createSession(ctx.env.DB, {
    id: crypto.randomUUID(),
    ownerId: owner.id,
    tokenHash,
    deviceLabel,
    expiresAt,
    now,
  });

  return jsonOk({
    owner: {
      id: owner.id,
      email: owner.email,
      display_name: owner.displayName,
    },
    session_token: rawSessionToken,
    expires_at: expiresAt,
  });
}

export async function handleOwnerSessionStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  return jsonOk({
    owner: {
      id: auth.owner.ownerId,
      email: auth.owner.email,
      display_name: auth.owner.displayName,
    },
    session_id: auth.owner.sessionId,
  });
}

export async function handleOwnerLogout(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const now = Date.now();
  await revokeSession(ctx.env.DB, auth.owner.sessionId, now);
  await cleanupExpiredSessions(ctx.env.DB, now);
  return jsonOk({ revoked: true });
}
