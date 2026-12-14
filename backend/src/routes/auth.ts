import {
  countOwners,
  createOwner,
  createSession,
  findOwnerByEmail,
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

export async function handleOwnerBootstrap(ctx: RouteContext): Promise<Response> {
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

  const configuredSecret = ctx.env.ACI_BOOTSTRAP_SECRET?.trim();
  if (configuredSecret) {
    const providedSecret =
      typeof body.data.bootstrap_secret === "string" ? body.data.bootstrap_secret : "";
    if (!constantTimeEqual(providedSecret, configuredSecret)) {
      return jsonError(403, "FORBIDDEN", "Invalid bootstrap secret.");
    }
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

  const now = Date.now();
  const ownerId = crypto.randomUUID();
  const { hash, salt } = await hashPasswordPbkdf2(password);

  await createOwner(ctx.env.DB, {
    id: ownerId,
    email: body.data.email,
    displayName,
    passwordHash: hash,
    passwordSalt: salt,
    now,
  });

  await ensureFiveDriveSlotsForOwner(ctx.env.DB, ownerId, now);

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

  if (!isValidEmail(body.data.email) || typeof body.data.password !== "string") {
    return jsonError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const owner = await findOwnerByEmail(ctx.env.DB, body.data.email);
  if (!owner) {
    return jsonError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const valid = await verifyPasswordPbkdf2(body.data.password, owner.passwordHash, owner.passwordSalt);
  if (!valid) {
    return jsonError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const now = Date.now();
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

  await revokeSession(ctx.env.DB, auth.owner.sessionId, Date.now());
  return jsonOk({ revoked: true });
}
