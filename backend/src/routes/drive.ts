import { listDriveSlotsForOwner } from "../db/drive.js";
import {
  handleDriveOAuthCallback,
  OAuthConfigurationError,
  OAuthValidationError,
  refreshDriveSlotToken,
  startDriveOAuthForSlot,
} from "../drive/oauth.js";
import { htmlResponse, jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { escapeHtml, parseSlotIndex } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListDriveSlots(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slots = await listDriveSlotsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ slots });
}

export async function handleStartDriveOAuth(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  try {
    const result = await startDriveOAuthForSlot(ctx.env, auth.owner.ownerId, slotIndex);
    return jsonOk({
      authorization_url: result.authorizationUrl,
      slot_index: result.slotIndex,
      expires_at: result.expiresAt,
    });
  } catch (err) {
    if (err instanceof OAuthConfigurationError) {
      return jsonError(503, "OAUTH_NOT_CONFIGURED", err.message);
    }
    if (err instanceof OAuthValidationError) {
      return jsonError(400, "OAUTH_START_FAILED", err.message);
    }
    throw err;
  }
}

export async function handleDriveOAuthCallbackRoute(ctx: RouteContext): Promise<Response> {
  const code = ctx.url.searchParams.get("code");
  const state = ctx.url.searchParams.get("state");
  const oauthError = ctx.url.searchParams.get("error");

  try {
    const result = await handleDriveOAuthCallback(
      ctx.env,
      { code, state, oauthError },
      ctx.fetchImpl
    );
    const safeEmail = escapeHtml(result.linkedEmail);
    const safeSlot = escapeHtml(`DRV-0${result.slotIndex}`);
    return htmlResponse(
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>ACI Drive Linked</title>
<style>body{background:#0E1116;color:#ECEFF4;font-family:system-ui,sans-serif;padding:2rem;max-width:520px;margin:0 auto;} .card{background:#141820;border:1px solid #283040;border-radius:12px;padding:1.5rem;} h1{font-size:1.25rem;color:#7EB0FF;margin-top:0;} p{color:#9BA4B5;line-height:1.5;}</style>
</head>
<body><div class="card"><h1>Google Drive Account Linked</h1><p>Slot <strong>${safeSlot}</strong> is now authorized for <strong>${safeEmail}</strong> (read-only access).</p><p>Tokens are encrypted and stored on the ACI backend. You may close this browser tab and return to the ACI Android app.</p></div></body></html>`,
      200
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "OAuth callback failed.";
    const status = err instanceof OAuthConfigurationError ? 503 : 400;
    return htmlResponse(
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>ACI Drive OAuth Error</title>
<style>body{background:#0E1116;color:#ECEFF4;font-family:system-ui,sans-serif;padding:2rem;max-width:520px;margin:0 auto;} .card{background:#141820;border:1px solid #59262B;border-radius:12px;padding:1.5rem;} h1{font-size:1.25rem;color:#F87171;margin-top:0;} p{color:#9BA4B5;line-height:1.5;}</style>
</head>
<body><div class="card"><h1>Google Drive Authorization Failed</h1><p>${escapeHtml(message)}</p></div></body></html>`,
      status
    );
  }
}

export async function handleRefreshDriveSlot(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  try {
    const result = await refreshDriveSlotToken(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.fetchImpl
    );
    return jsonOk({
      slot_index: result.slotIndex,
      status: "linked",
      token_expires_at: result.tokenExpiresAt,
    });
  } catch (err) {
    if (err instanceof OAuthConfigurationError) {
      return jsonError(503, "OAUTH_NOT_CONFIGURED", err.message);
    }
    if (err instanceof OAuthValidationError) {
      return jsonError(400, "OAUTH_REFRESH_FAILED", err.message);
    }
    throw err;
  }
}
