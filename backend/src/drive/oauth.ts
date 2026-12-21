import type { Env } from "../env.js";
import { inspectSecretStatus } from "../env.js";
import {
  cleanupExpiredOAuthStates,
  consumeValidOAuthState,
  deriveDriveAccessMode,
  disconnectDriveSlotInDb,
  getDriveSlot,
  getDriveTokenMetadataForSlot,
  insertOAuthState,
  updateDriveSlotStatus,
  upsertDriveTokenMetadata,
  type DriveAccessMode,
} from "../db/drive.js";
import { sanitizeRedirectUri } from "../http/validation.js";
import {
  decryptSecret,
  encryptSecret,
  generateRandomBytes,
  sha256Base64Url,
  sha256Hex,
  toBase64Url,
} from "../security/crypto.js";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_ENDPOINT = "https://www.googleapis.com/oauth2/v2/userinfo";

// Least-privilege read-only Drive scope + email identity (default).
export const DRIVE_READONLY_SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
] as const;

// Explicit read/write Drive scope required for upload, folder creation, rename, move, metadata edit, and delete.
export const DRIVE_READWRITE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
] as const;

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60 * 1000;

export interface OAuthStartResult {
  authorizationUrl: string;
  slotIndex: number;
  accessMode: "readonly" | "readwrite";
  requestedScopes: string[];
  expiresAt: number;
}

export interface OAuthCallbackResult {
  slotIndex: number;
  linkedEmail: string;
  accessMode: DriveAccessMode;
}

export class OAuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthConfigurationError";
  }
}

export class OAuthValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthValidationError";
  }
}

export class DriveAuthExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveAuthExpiredError";
  }
}

export async function startDriveOAuthForSlot(
  env: Env,
  ownerId: string,
  slotIndex: number,
  options?: {
    accessMode?: "readonly" | "readwrite";
    now?: number;
  }
): Promise<OAuthStartResult> {
  const now = options?.now ?? Date.now();
  const accessMode = options?.accessMode === "readwrite" ? "readwrite" : "readonly";
  const requestedScopes =
    accessMode === "readwrite" ? [...DRIVE_READWRITE_SCOPES] : [...DRIVE_READONLY_SCOPES];

  const secretStatus = inspectSecretStatus(env);
  if (!secretStatus.tokenEncryptionConfigured) {
    throw new OAuthConfigurationError("TOKEN_ENCRYPTION_KEY secret is not configured on Worker.");
  }
  if (!secretStatus.googleOAuthConfigured) {
    throw new OAuthConfigurationError(
      "Google OAuth credentials (GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI) are not configured."
    );
  }

  const redirectUri = sanitizeRedirectUri(env.GOOGLE_OAUTH_REDIRECT_URI);
  if (!redirectUri) {
    throw new OAuthConfigurationError(
      "GOOGLE_OAUTH_REDIRECT_URI must be a valid HTTPS URL (or localhost for local dev)."
    );
  }

  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot) {
    throw new OAuthValidationError(`Drive slot ${slotIndex} could not be initialized.`);
  }

  const rawState = toBase64Url(generateRandomBytes(32));
  const stateHash = await sha256Hex(rawState);

  const codeVerifier = toBase64Url(generateRandomBytes(48));
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const encryptedVerifier = await encryptSecret(codeVerifier, env.TOKEN_ENCRYPTION_KEY!);

  const expiresAt = now + OAUTH_STATE_TTL_MS;

  await cleanupExpiredOAuthStates(env.DB, now);
  await insertOAuthState(env.DB, {
    id: crypto.randomUUID(),
    ownerId,
    slotIndex,
    stateHash,
    pkceVerifierCiphertext: encryptedVerifier.ciphertext,
    pkceVerifierIv: encryptedVerifier.iv,
    redirectUri,
    expiresAt,
    now,
  });

  await updateDriveSlotStatus(env.DB, {
    slotId: slot.id,
    status: "oauth_pending",
    statusNote: `OAuth consent initiated (${accessMode}) · awaiting callback`,
    now,
  });

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set("client_id", env.GOOGLE_OAUTH_CLIENT_ID!.trim());
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", requestedScopes.join(" "));
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent select_account");
  authUrl.searchParams.set("include_granted_scopes", "false");
  authUrl.searchParams.set("state", rawState);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  return {
    authorizationUrl: authUrl.toString(),
    slotIndex,
    accessMode,
    requestedScopes,
    expiresAt,
  };
}

export async function handleDriveOAuthCallback(
  env: Env,
  params: {
    code: string | null;
    state: string | null;
    oauthError: string | null;
  },
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<OAuthCallbackResult> {
  if (!params.state || params.state.trim().length < 16) {
    throw new OAuthValidationError("Missing or malformed OAuth state parameter.");
  }
  const secretStatus = inspectSecretStatus(env);
  if (!secretStatus.tokenEncryptionConfigured || !secretStatus.googleOAuthConfigured) {
    throw new OAuthConfigurationError("Worker OAuth or encryption secrets are not configured.");
  }

  const stateHash = await sha256Hex(params.state.trim());
  const oauthState = await consumeValidOAuthState(env.DB, stateHash, now);
  await cleanupExpiredOAuthStates(env.DB, now);
  if (!oauthState) {
    throw new OAuthValidationError("OAuth state is invalid, expired, or already used.");
  }

  const slot = await getDriveSlot(env.DB, oauthState.owner_id, oauthState.slot_index);
  if (!slot) {
    throw new OAuthValidationError("Target Drive slot not found for owner.");
  }
  if (params.oauthError) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google authorization was cancelled or denied; restart linking to try again.",
      now,
    });
    throw new OAuthValidationError("Google authorization was cancelled or denied. Start the connection again.");
  }
  if (!params.code || params.code.trim().length < 8) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google authorization callback was incomplete; restart linking to try again.",
      now,
    });
    throw new OAuthValidationError("Missing authorization code from Google OAuth callback.");
  }

  const codeVerifier = await decryptSecret(
    {
      ciphertext: oauthState.pkce_verifier_ciphertext,
      iv: oauthState.pkce_verifier_iv,
    },
    env.TOKEN_ENCRYPTION_KEY!
  );

  const tokenForm = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID!.trim(),
    client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!.trim(),
    code: params.code.trim(),
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: oauthState.redirect_uri,
  });

  const tokenRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenForm.toString(),
  });

  if (!tokenRes.ok) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: `Token exchange failed (HTTP ${tokenRes.status})`,
      now,
    });
    throw new OAuthValidationError(`Google token exchange failed with HTTP ${tokenRes.status}.`);
  }

  const tokenBody = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!tokenBody.access_token) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google token response was incomplete; restart linking to try again.",
      now,
    });
    throw new OAuthValidationError("Google token response did not include an access token.");
  }

  const existingTokenRecord = await getDriveTokenMetadataForSlot(
    env.DB,
    oauthState.owner_id,
    slot.id
  );

  const userInfoRes = await fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${tokenBody.access_token}` },
  });
  if (!userInfoRes.ok) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google account identity could not be verified; restart linking to try again.",
      now,
    });
    throw new OAuthValidationError(
      `Unable to verify Google account identity (HTTP ${userInfoRes.status}).`
    );
  }

  const userInfo = (await userInfoRes.json()) as { id?: string; email?: string };
  const linkedEmail = userInfo.email?.trim();
  if (!linkedEmail || !userInfo.id) {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google account identity response was incomplete; restart linking to try again.",
      now,
    });
    throw new OAuthValidationError("Google userinfo did not return a verified account identity.");
  }

  // Google may omit refresh_token on repeat consent. Reuse an existing refresh token
  // only when the OAuth callback proves it is the exact same Google account.
  let encryptedRefresh: { ciphertext: string; iv: string };
  if (tokenBody.refresh_token) {
    encryptedRefresh = await encryptSecret(tokenBody.refresh_token, env.TOKEN_ENCRYPTION_KEY!);
  } else if (existingTokenRecord && slot.google_sub === userInfo.id) {
    encryptedRefresh = {
      ciphertext: existingTokenRecord.encrypted_refresh_token,
      iv: existingTokenRecord.refresh_token_iv,
    };
  } else {
    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "error",
      statusNote: "Google did not issue a refresh token for this account; reconnect after revoking prior ACI access.",
      now,
    });
    throw new OAuthValidationError(
      "Google did not issue a refresh token for this account. Revoke ACI access for this Google account and reconnect."
    );
  }

  const encryptedAccess = await encryptSecret(tokenBody.access_token, env.TOKEN_ENCRYPTION_KEY!);

  const grantedScopes = tokenBody.scope ?? DRIVE_READONLY_SCOPES.join(" ");
  const accessMode = deriveDriveAccessMode(grantedScopes);
  const tokenExpiresAt =
    typeof tokenBody.expires_in === "number" ? now + tokenBody.expires_in * 1000 : null;

  await upsertDriveTokenMetadata(env.DB, {
    ownerId: oauthState.owner_id,
    slotId: slot.id,
    encryptedRefreshToken: encryptedRefresh.ciphertext,
    refreshTokenIv: encryptedRefresh.iv,
    encryptedAccessToken: encryptedAccess.ciphertext,
    accessTokenIv: encryptedAccess.iv,
    scopes: grantedScopes,
    tokenExpiresAt,
    now,
  });

  const scopeLabel = accessMode === "readwrite" ? "Read & Write Drive" : "Read-only Drive";
  await updateDriveSlotStatus(env.DB, {
    slotId: slot.id,
    status: "linked",
    statusNote: `Linked · ${scopeLabel} OAuth active (tokens encrypted in D1)`,
    googleSub: userInfo.id ?? null,
    linkedEmail,
    now,
  });

  return {
    slotIndex: oauthState.slot_index,
    linkedEmail,
    accessMode,
  };
}

export async function refreshDriveSlotToken(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<{
  slotIndex: number;
  tokenExpiresAt: number | null;
  accessToken: string;
  accessMode: DriveAccessMode;
}> {
  const secretStatus = inspectSecretStatus(env);
  if (!secretStatus.tokenEncryptionConfigured || !secretStatus.googleOAuthConfigured) {
    throw new OAuthConfigurationError("Worker OAuth or encryption secrets are not configured.");
  }

  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot) {
    throw new OAuthValidationError(`Drive slot ${slotIndex} not found.`);
  }

  const tokenRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
  if (!tokenRecord) {
    throw new DriveAuthExpiredError(`Drive slot ${slotIndex} has no stored OAuth credentials.`);
  }

  const refreshToken = await decryptSecret(
    {
      ciphertext: tokenRecord.encrypted_refresh_token,
      iv: tokenRecord.refresh_token_iv,
    },
    env.TOKEN_ENCRYPTION_KEY!
  );

  const form = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID!.trim(),
    client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!.trim(),
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const refreshRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  if (!refreshRes.ok) {
    if (refreshRes.status === 400 || refreshRes.status === 401) {
      await updateDriveSlotStatus(env.DB, {
        slotId: slot.id,
        status: "token_expired",
        statusNote: "OAuth authorization expired or revoked; reconnect required.",
        now,
      });
      throw new DriveAuthExpiredError(
        `Google authorization for slot ${slotIndex} expired or was revoked (HTTP ${refreshRes.status}). Reconnect this account.`
      );
    }
    throw new OAuthValidationError(`Google token refresh failed (HTTP ${refreshRes.status}).`);
  }

  const body = (await refreshRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!body.access_token) {
    throw new OAuthValidationError("Refresh response did not contain an access token.");
  }

  const encryptedAccess = await encryptSecret(body.access_token, env.TOKEN_ENCRYPTION_KEY!);
  const encryptedRefresh = body.refresh_token
    ? await encryptSecret(body.refresh_token, env.TOKEN_ENCRYPTION_KEY!)
    : {
        ciphertext: tokenRecord.encrypted_refresh_token,
        iv: tokenRecord.refresh_token_iv,
      };

  const scopes = body.scope ?? tokenRecord.scopes;
  const accessMode = deriveDriveAccessMode(scopes);
  const tokenExpiresAt = typeof body.expires_in === "number" ? now + body.expires_in * 1000 : null;

  await upsertDriveTokenMetadata(env.DB, {
    ownerId,
    slotId: slot.id,
    encryptedRefreshToken: encryptedRefresh.ciphertext,
    refreshTokenIv: encryptedRefresh.iv,
    encryptedAccessToken: encryptedAccess.ciphertext,
    accessTokenIv: encryptedAccess.iv,
    scopes,
    tokenExpiresAt,
    now,
  });

  await updateDriveSlotStatus(env.DB, {
    slotId: slot.id,
    status: "linked",
    statusNote: `Linked · ${accessMode === "readwrite" ? "Read & Write" : "Read-only"} token active`,
    now,
  });

  return {
    slotIndex,
    tokenExpiresAt,
    accessToken: body.access_token,
    accessMode,
  };
}

export interface ValidDriveCredential {
  slotId: string;
  slotIndex: number;
  linkedEmail: string | null;
  accessToken: string;
  accessMode: DriveAccessMode;
  scopes: string;
}

export async function getValidDriveCredential(
  env: Env,
  ownerId: string,
  slotIndex: number,
  options?: {
    forceRefresh?: boolean;
    fetchImpl?: typeof fetch;
    now?: number;
  }
): Promise<ValidDriveCredential> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? Date.now();
  const secretStatus = inspectSecretStatus(env);
  if (!secretStatus.tokenEncryptionConfigured || !secretStatus.googleOAuthConfigured) {
    throw new OAuthConfigurationError("Worker OAuth or encryption secrets are not configured.");
  }

  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot || slot.status === "unlinked") {
    throw new OAuthValidationError(`Drive slot ${slotIndex} is not linked.`);
  }
  if (slot.status === "token_expired" && !options?.forceRefresh) {
    throw new DriveAuthExpiredError(
      `Drive slot ${slotIndex} authorization expired or was revoked. Reconnect this account.`
    );
  }

  const tokenRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
  if (!tokenRecord) {
    throw new DriveAuthExpiredError(`Drive slot ${slotIndex} has no stored OAuth credentials.`);
  }

  const canUseCachedAccess =
    !options?.forceRefresh &&
    Boolean(tokenRecord.encrypted_access_token && tokenRecord.access_token_iv) &&
    tokenRecord.token_expires_at !== null &&
    tokenRecord.token_expires_at > now + ACCESS_TOKEN_EXPIRY_SKEW_MS;

  if (canUseCachedAccess) {
    const accessToken = await decryptSecret(
      {
        ciphertext: tokenRecord.encrypted_access_token!,
        iv: tokenRecord.access_token_iv!,
      },
      env.TOKEN_ENCRYPTION_KEY!
    );
    return {
      slotId: slot.id,
      slotIndex,
      linkedEmail: slot.linked_email,
      accessToken,
      accessMode: deriveDriveAccessMode(tokenRecord.scopes),
      scopes: tokenRecord.scopes,
    };
  }

  const refreshed = await refreshDriveSlotToken(env, ownerId, slotIndex, fetchImpl, now);
  return {
    slotId: slot.id,
    slotIndex,
    linkedEmail: slot.linked_email,
    accessToken: refreshed.accessToken,
    accessMode: refreshed.accessMode,
    scopes: tokenRecord.scopes,
  };
}

export async function disconnectDriveSlot(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<{ slotIndex: number; disconnected: boolean; remoteRevoked: boolean }> {
  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot) {
    throw new OAuthValidationError(`Drive slot ${slotIndex} not found.`);
  }

  let remoteRevoked = false;
  const tokenRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
  if (tokenRecord && env.TOKEN_ENCRYPTION_KEY?.trim()) {
    try {
      const refreshToken = await decryptSecret(
        {
          ciphertext: tokenRecord.encrypted_refresh_token,
          iv: tokenRecord.refresh_token_iv,
        },
        env.TOKEN_ENCRYPTION_KEY
      );
      const revokeRes = await fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }).toString(),
      });
      remoteRevoked = revokeRes.ok;
    } catch {
      remoteRevoked = false;
    }
  }

  await disconnectDriveSlotInDb(env.DB, {
    ownerId,
    slotId: slot.id,
    slotIndex,
    now,
  });

  return {
    slotIndex,
    disconnected: true,
    remoteRevoked,
  };
}
