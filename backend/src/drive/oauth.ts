import type { Env } from "../env.js";
import { inspectGoogleOAuthPolicyStatus, inspectSecretStatus } from "../env.js";
import {
  cleanupExpiredOAuthStates,
  consumeValidOAuthState,
  deriveDriveAccessMode,
  disconnectDriveSlotInDb,
  getDriveSlot,
  getDriveTokenHealth,
  getDriveTokenMetadataForSlot,
  insertOAuthState,
  listDriveSlotsForOwner,
  releaseDriveRefreshLock,
  tryAcquireDriveRefreshLock,
  updateDriveSlotStatus,
  upsertDriveTokenHealth,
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
const REFRESH_LOCK_TTL_MS = 30 * 1000;
const REFRESH_LOCK_WAIT_MS = 150;
const REFRESH_LOCK_WAIT_ATTEMPTS = 4;
const REFRESH_RETRY_ATTEMPTS = 3;
const REFRESH_BASE_BACKOFF_MS = 120;
const PROACTIVE_REFRESH_WINDOW_MS = 10 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeOAuthDiagnostic(input: string, env: Env, extraSecrets: string[] = []): string {
  let out = input.replaceAll(/[\r\n]+/g, " ").trim();
  const candidates = [
    env.GOOGLE_OAUTH_CLIENT_SECRET,
    env.TOKEN_ENCRYPTION_KEY,
    ...extraSecrets,
  ].filter((v): v is string => typeof v === "string" && v.trim().length >= 8);
  for (const secret of candidates) {
    out = out.split(secret).join("[REDACTED]");
  }
  // Redact any bearer/access/refresh token-like fragments (ya29.*, 1//*)
  out = out.replaceAll(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_ACCESS_TOKEN]");
  out = out.replaceAll(/1\/\/[A-Za-z0-9._-]+/g, "[REDACTED_REFRESH_TOKEN]");
  return out.slice(0, 320);
}

async function parseGoogleOAuthError(
  res: Response
): Promise<{ errorCode: string | null; errorDescription: string | null }> {
  try {
    const raw = (await res.json()) as { error?: unknown; error_description?: unknown };
    const errorCode =
      typeof raw.error === "string" && raw.error.trim().length > 0 ? raw.error.trim() : null;
    const errorDescription =
      typeof raw.error_description === "string" && raw.error_description.trim().length > 0
        ? raw.error_description.trim()
        : null;
    return { errorCode, errorDescription };
  } catch {
    return { errorCode: null, errorDescription: null };
  }
}

function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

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
  if (params.oauthError) {
    throw new OAuthValidationError(`Google OAuth declined or failed: ${params.oauthError}`);
  }
  if (!params.state || params.state.trim().length < 16) {
    throw new OAuthValidationError("Missing or malformed OAuth state parameter.");
  }
  if (!params.code || params.code.trim().length < 8) {
    throw new OAuthValidationError("Missing authorization code from Google OAuth callback.");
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
    throw new OAuthValidationError("Google token response did not include an access token.");
  }

  const existingTokenRecord = await getDriveTokenMetadataForSlot(
    env.DB,
    oauthState.owner_id,
    slot.id
  );

  let encryptedRefresh: { ciphertext: string; iv: string };
  if (tokenBody.refresh_token) {
    encryptedRefresh = await encryptSecret(tokenBody.refresh_token, env.TOKEN_ENCRYPTION_KEY!);
  } else if (existingTokenRecord) {
    encryptedRefresh = {
      ciphertext: existingTokenRecord.encrypted_refresh_token,
      iv: existingTokenRecord.refresh_token_iv,
    };
  } else {
    throw new OAuthValidationError(
      "Google did not issue a refresh token; revoke prior app access and re-consent."
    );
  }

  const encryptedAccess = await encryptSecret(tokenBody.access_token, env.TOKEN_ENCRYPTION_KEY!);

  const userInfoRes = await fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${tokenBody.access_token}` },
  });
  if (!userInfoRes.ok) {
    throw new OAuthValidationError(
      `Unable to verify Google account identity (HTTP ${userInfoRes.status}).`
    );
  }

  const userInfo = (await userInfoRes.json()) as { id?: string; email?: string };
  const linkedEmail = userInfo.email?.trim();
  if (!linkedEmail) {
    throw new OAuthValidationError("Google userinfo did not return an account email.");
  }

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
  const policy = inspectGoogleOAuthPolicyStatus(env);
  await updateDriveSlotStatus(env.DB, {
    slotId: slot.id,
    status: "linked",
    statusNote: `Linked · ${scopeLabel} OAuth active (tokens encrypted in D1)`,
    googleSub: userInfo.id ?? null,
    linkedEmail,
    now,
  });

  await upsertDriveTokenHealth(env.DB, {
    slotId: slot.id,
    ownerId: oauthState.owner_id,
    healthStatus: "healthy",
    lastRefreshAttemptAt: now,
    lastRefreshSucceededAt: now,
    lastRefreshErrorCode: null,
    lastRefreshError: null,
    consecutiveFailures: 0,
    oauthAppModeHint: policy.appMode,
    oauthConsentHint: policy.consentStatus,
    now,
  });

  return {
    slotIndex: oauthState.slot_index,
    linkedEmail,
    accessMode,
  };
}

export interface RefreshDriveSlotOptions {
  retryBaseBackoffMs?: number;
  lockWaitMs?: number;
  lockWaitAttempts?: number;
  lockTtlMs?: number;
  reuseFreshTokenIfExpiresAfter?: number;
}

export async function refreshDriveSlotToken(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
  options?: RefreshDriveSlotOptions
): Promise<{
  slotIndex: number;
  tokenExpiresAt: number | null;
  accessToken: string;
  accessMode: DriveAccessMode;
  scopes: string;
  reusedConcurrentRefresh?: boolean;
}> {
  const secretStatus = inspectSecretStatus(env);
  if (!secretStatus.tokenEncryptionConfigured || !secretStatus.googleOAuthConfigured) {
    throw new OAuthConfigurationError("Worker OAuth or encryption secrets are not configured.");
  }

  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot) {
    throw new OAuthValidationError(`Drive slot ${slotIndex} not found.`);
  }

  const initialRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
  if (!initialRecord) {
    throw new DriveAuthExpiredError(`Drive slot ${slotIndex} has no stored OAuth credentials.`);
  }

  const lockToken = crypto.randomUUID();
  const lockTtlMs = options?.lockTtlMs ?? REFRESH_LOCK_TTL_MS;
  const lockWaitMs = options?.lockWaitMs ?? REFRESH_LOCK_WAIT_MS;
  const lockWaitAttempts = options?.lockWaitAttempts ?? REFRESH_LOCK_WAIT_ATTEMPTS;
  const retryBaseBackoffMs = options?.retryBaseBackoffMs ?? REFRESH_BASE_BACKOFF_MS;
  const policy = inspectGoogleOAuthPolicyStatus(env);

  let acquiredLock = await tryAcquireDriveRefreshLock(env.DB, {
    slotId: slot.id,
    ownerId,
    lockToken,
    ttlMs: lockTtlMs,
    now,
  });

  if (!acquiredLock) {
    for (let attempt = 0; attempt < lockWaitAttempts; attempt++) {
      await sleep(lockWaitMs);
      const refreshedCheck = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
      if (
        refreshedCheck &&
        refreshedCheck.encrypted_access_token &&
        refreshedCheck.access_token_iv &&
        refreshedCheck.token_expires_at !== null &&
        refreshedCheck.token_expires_at > (options?.reuseFreshTokenIfExpiresAfter ?? now + ACCESS_TOKEN_EXPIRY_SKEW_MS) &&
        (refreshedCheck.token_expires_at !== initialRecord.token_expires_at ||
          refreshedCheck.encrypted_access_token !== initialRecord.encrypted_access_token)
      ) {
        const accessToken = await decryptSecret(
          {
            ciphertext: refreshedCheck.encrypted_access_token,
            iv: refreshedCheck.access_token_iv,
          },
          env.TOKEN_ENCRYPTION_KEY!
        );
        return {
          slotIndex,
          tokenExpiresAt: refreshedCheck.token_expires_at,
          accessToken,
          accessMode: deriveDriveAccessMode(refreshedCheck.scopes),
          scopes: refreshedCheck.scopes,
          reusedConcurrentRefresh: true,
        };
      }
      acquiredLock = await tryAcquireDriveRefreshLock(env.DB, {
        slotId: slot.id,
        ownerId,
        lockToken,
        ttlMs: lockTtlMs,
        now: Date.now(),
      });
      if (acquiredLock) break;
    }
  }

  if (!acquiredLock) {
    throw new OAuthValidationError(
      `A token refresh is already in progress for Drive slot ${slotIndex}. Please retry shortly.`
    );
  }

  try {
    const tokenRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slot.id);
    if (!tokenRecord) {
      throw new DriveAuthExpiredError(`Drive slot ${slotIndex} has no stored OAuth credentials.`);
    }

    if (
      options?.reuseFreshTokenIfExpiresAfter !== undefined &&
      tokenRecord.encrypted_access_token &&
      tokenRecord.access_token_iv &&
      tokenRecord.token_expires_at !== null &&
      tokenRecord.token_expires_at > options.reuseFreshTokenIfExpiresAfter
    ) {
      const accessToken = await decryptSecret(
        {
          ciphertext: tokenRecord.encrypted_access_token,
          iv: tokenRecord.access_token_iv,
        },
        env.TOKEN_ENCRYPTION_KEY!
      );
      return {
        slotIndex,
        tokenExpiresAt: tokenRecord.token_expires_at,
        accessToken,
        accessMode: deriveDriveAccessMode(tokenRecord.scopes),
        scopes: tokenRecord.scopes,
        reusedConcurrentRefresh: true,
      };
    }

    const previousHealth = await getDriveTokenHealth(env.DB, ownerId, slot.id);
    const prevFailures = previousHealth?.consecutive_failures ?? 0;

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

    let lastTransientCode = "temporary_error";
    let lastTransientMsg = "Google token refresh encountered a temporary error.";
    let body: {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    } | null = null;

    for (let attempt = 0; attempt < REFRESH_RETRY_ATTEMPTS; attempt++) {
      let refreshRes: Response;
      try {
        refreshRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : "Network error during token refresh.";
        lastTransientCode = "network_error";
        lastTransientMsg = sanitizeOAuthDiagnostic(rawErr, env, [refreshToken]);
        if (attempt < REFRESH_RETRY_ATTEMPTS - 1) {
          await sleep(retryBaseBackoffMs * Math.pow(2, attempt));
          continue;
        }
        await upsertDriveTokenHealth(env.DB, {
          slotId: slot.id,
          ownerId,
          healthStatus: "temporary_error",
          lastRefreshAttemptAt: now,
          lastRefreshErrorCode: lastTransientCode,
          lastRefreshError: lastTransientMsg,
          consecutiveFailures: prevFailures + 1,
          oauthAppModeHint: policy.appMode,
          oauthConsentHint: policy.consentStatus,
          now,
        });
        throw new OAuthValidationError(
          `Temporary network failure refreshing Drive slot ${slotIndex}. Account remains linked; ACI will retry automatically.`
        );
      }

      if (refreshRes.ok) {
        body = (await refreshRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
        };
        break;
      }

      const parsedErr = await parseGoogleOAuthError(refreshRes);
      const errorCode = parsedErr.errorCode ?? `http_${refreshRes.status}`;
      const safeDesc = parsedErr.errorDescription
        ? sanitizeOAuthDiagnostic(parsedErr.errorDescription, env, [refreshToken])
        : "";

      if (
        isTransientHttpStatus(refreshRes.status) ||
        errorCode === "temporarily_unavailable" ||
        errorCode === "rate_limit_exceeded"
      ) {
        lastTransientCode = errorCode;
        lastTransientMsg =
          safeDesc || `Google token endpoint returned temporary HTTP ${refreshRes.status}.`;
        if (attempt < REFRESH_RETRY_ATTEMPTS - 1) {
          await sleep(retryBaseBackoffMs * Math.pow(2, attempt));
          continue;
        }
        await upsertDriveTokenHealth(env.DB, {
          slotId: slot.id,
          ownerId,
          healthStatus: "temporary_error",
          lastRefreshAttemptAt: now,
          lastRefreshErrorCode: lastTransientCode,
          lastRefreshError: lastTransientMsg,
          consecutiveFailures: prevFailures + 1,
          oauthAppModeHint: policy.appMode,
          oauthConsentHint: policy.consentStatus,
          now,
        });
        throw new OAuthValidationError(
          `Temporary Google error (${errorCode}) refreshing Drive slot ${slotIndex} (HTTP ${refreshRes.status}). Account remains linked; ACI will retry automatically.`
        );
      }

      if (errorCode === "invalid_client" || errorCode === "unauthorized_client") {
        const configMsg = sanitizeOAuthDiagnostic(
          `OAuth client configuration rejected (${errorCode}). Check GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET on the Worker.`,
          env,
          [refreshToken]
        );
        await upsertDriveTokenHealth(env.DB, {
          slotId: slot.id,
          ownerId,
          healthStatus: "configuration_error",
          lastRefreshAttemptAt: now,
          lastRefreshErrorCode: errorCode,
          lastRefreshError: configMsg,
          consecutiveFailures: prevFailures + 1,
          oauthAppModeHint: policy.appMode,
          oauthConsentHint: policy.consentStatus,
          now,
        });
        throw new OAuthConfigurationError(configMsg);
      }

      if (errorCode === "invalid_grant" || refreshRes.status === 401 || refreshRes.status === 400) {
        const testingHint = policy.sevenDayRefreshExpiryApplies
          ? " This deployment is in Google OAuth Testing mode, where refresh tokens expire after 7 days regardless of automatic refresh."
          : policy.appMode === "unknown"
            ? " If this repeats every 7 days, check whether the Google Cloud OAuth consent screen is still in Testing mode."
            : "";
        const expiredNote = sanitizeOAuthDiagnostic(
          `OAuth authorization expired or revoked (${errorCode}${safeDesc ? `: ${safeDesc}` : ""}).${testingHint} Reconnect this account.`,
          env,
          [refreshToken]
        );
        await updateDriveSlotStatus(env.DB, {
          slotId: slot.id,
          status: "token_expired",
          statusNote: expiredNote.slice(0, 240),
          now,
        });
        await upsertDriveTokenHealth(env.DB, {
          slotId: slot.id,
          ownerId,
          healthStatus: "revoked_or_expired",
          lastRefreshAttemptAt: now,
          lastRefreshErrorCode: errorCode,
          lastRefreshError: expiredNote,
          consecutiveFailures: prevFailures + 1,
          oauthAppModeHint: policy.appMode,
          oauthConsentHint: policy.consentStatus,
          now,
        });
        throw new DriveAuthExpiredError(
          `Google authorization for slot ${slotIndex} expired or was revoked (${errorCode}).${testingHint} Reconnect this account.`
        );
      }

      lastTransientCode = errorCode;
      lastTransientMsg = safeDesc || `Google token refresh failed (HTTP ${refreshRes.status}).`;
      await upsertDriveTokenHealth(env.DB, {
        slotId: slot.id,
        ownerId,
        healthStatus: "temporary_error",
        lastRefreshAttemptAt: now,
        lastRefreshErrorCode: lastTransientCode,
        lastRefreshError: lastTransientMsg,
        consecutiveFailures: prevFailures + 1,
        oauthAppModeHint: policy.appMode,
        oauthConsentHint: policy.consentStatus,
        now,
      });
      throw new OAuthValidationError(
        `Google token refresh failed for slot ${slotIndex} (HTTP ${refreshRes.status}, ${errorCode}).`
      );
    }

    if (!body?.access_token) {
      await upsertDriveTokenHealth(env.DB, {
        slotId: slot.id,
        ownerId,
        healthStatus: "temporary_error",
        lastRefreshAttemptAt: now,
        lastRefreshErrorCode: "missing_access_token",
        lastRefreshError: "Refresh response did not contain an access token.",
        consecutiveFailures: prevFailures + 1,
        oauthAppModeHint: policy.appMode,
        oauthConsentHint: policy.consentStatus,
        now,
      });
      throw new OAuthValidationError("Refresh response did not contain an access token.");
    }

    const encryptedAccess = await encryptSecret(body.access_token, env.TOKEN_ENCRYPTION_KEY!);
    const hasRotatedRefresh =
      typeof body.refresh_token === "string" && body.refresh_token.trim().length > 0;
    // Never overwrite an existing encrypted refresh token with null/empty.
    const encryptedRefresh = hasRotatedRefresh
      ? await encryptSecret(body.refresh_token!.trim(), env.TOKEN_ENCRYPTION_KEY!)
      : {
          ciphertext: tokenRecord.encrypted_refresh_token,
          iv: tokenRecord.refresh_token_iv,
        };

    const scopes =
      typeof body.scope === "string" && body.scope.trim().length > 0
        ? body.scope.trim()
        : tokenRecord.scopes;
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

    await upsertDriveTokenHealth(env.DB, {
      slotId: slot.id,
      ownerId,
      healthStatus: "healthy",
      lastRefreshAttemptAt: now,
      lastRefreshSucceededAt: now,
      lastRefreshErrorCode: null,
      lastRefreshError: null,
      consecutiveFailures: 0,
      oauthAppModeHint: policy.appMode,
      oauthConsentHint: policy.consentStatus,
      now,
    });

    return {
      slotIndex,
      tokenExpiresAt,
      accessToken: body.access_token,
      accessMode,
      scopes,
    };
  } finally {
    try {
      await releaseDriveRefreshLock(env.DB, slot.id, lockToken);
    } catch {
      // Lock TTL ensures crash recovery even if release fails.
    }
  }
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

  const refreshed = await refreshDriveSlotToken(
    env,
    ownerId,
    slotIndex,
    fetchImpl,
    now,
    options?.forceRefresh
      ? undefined
      : { reuseFreshTokenIfExpiresAfter: now + ACCESS_TOKEN_EXPIRY_SKEW_MS }
  );
  return {
    slotId: slot.id,
    slotIndex,
    linkedEmail: slot.linked_email,
    accessToken: refreshed.accessToken,
    accessMode: refreshed.accessMode,
    scopes: refreshed.scopes,
  };
}

export interface DriveTokenMonitorSummary {
  status: "completed" | "idle";
  checked: number;
  refreshed: number;
  healthy: number;
  temporaryFailures: number;
  expired: number;
  policyMode: string;
}

export async function monitorAndRefreshDriveTokens(
  env: Env,
  ownerId: string,
  options?: {
    fetchImpl?: typeof fetch;
    now?: number;
    proactiveWindowMs?: number;
    shouldContinue?: () => boolean;
    retryBaseBackoffMs?: number;
  }
): Promise<DriveTokenMonitorSummary> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? Date.now();
  const proactiveWindowMs = options?.proactiveWindowMs ?? PROACTIVE_REFRESH_WINDOW_MS;
  const policy = inspectGoogleOAuthPolicyStatus(env);
  const secretStatus = inspectSecretStatus(env);

  if (!secretStatus.tokenEncryptionConfigured || !secretStatus.googleOAuthConfigured) {
    return {
      status: "idle",
      checked: 0,
      refreshed: 0,
      healthy: 0,
      temporaryFailures: 0,
      expired: 0,
      policyMode: policy.appMode,
    };
  }

  const slots = await listDriveSlotsForOwner(env.DB, ownerId);
  let checked = 0;
  let refreshed = 0;
  let healthy = 0;
  let temporaryFailures = 0;
  let expired = 0;

  for (const s of slots) {
    if (options?.shouldContinue && !options.shouldContinue()) break;
    if (s.status !== "linked") continue;
    checked++;

    const slotRow = await getDriveSlot(env.DB, ownerId, s.slot_index);
    if (!slotRow) continue;
    const tokenRecord = await getDriveTokenMetadataForSlot(env.DB, ownerId, slotRow.id);
    if (!tokenRecord) {
      expired++;
      continue;
    }

    const needsRefresh =
      tokenRecord.token_expires_at === null ||
      tokenRecord.token_expires_at <= now + proactiveWindowMs;

    if (!needsRefresh) {
      healthy++;
      continue;
    }

    try {
      await refreshDriveSlotToken(env, ownerId, s.slot_index, fetchImpl, now, {
        retryBaseBackoffMs: options?.retryBaseBackoffMs,
        reuseFreshTokenIfExpiresAfter: now + proactiveWindowMs,
      });
      refreshed++;
      healthy++;
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        expired++;
      } else {
        temporaryFailures++;
      }
    }
  }

  return {
    status: checked > 0 ? "completed" : "idle",
    checked,
    refreshed,
    healthy,
    temporaryFailures,
    expired,
    policyMode: policy.appMode,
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
