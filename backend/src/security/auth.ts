import type { Env } from "../env.js";
import { jsonError } from "../http/response.js";
import { findValidSessionByHash, touchSession } from "../db/owners.js";
import { sha256Hex } from "./crypto.js";

export interface AuthenticatedOwner {
  ownerId: string;
  email: string;
  displayName: string;
  sessionId: string;
}

export async function requireOwnerSession(
  request: Request,
  env: Env
): Promise<{ ok: true; owner: AuthenticatedOwner } | { ok: false; response: Response }> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const rawToken = match?.[1]?.trim();

  if (!rawToken || rawToken.length < 16) {
    return {
      ok: false,
      response: jsonError(401, "UNAUTHORIZED", "Missing or invalid Bearer session token."),
    };
  }

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const session = await findValidSessionByHash(env.DB, tokenHash, now);

  if (!session) {
    return {
      ok: false,
      response: jsonError(401, "UNAUTHORIZED", "Session token is invalid, expired, or revoked."),
    };
  }

  await touchSession(env.DB, session.sessionId, now);

  return {
    ok: true,
    owner: {
      ownerId: session.ownerId,
      email: session.email,
      displayName: session.displayName,
      sessionId: session.sessionId,
    },
  };
}
