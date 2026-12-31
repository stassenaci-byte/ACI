import {
  findDuplicateDriveFiles,
  listDriveAccountsPaginated,
  listDriveSlotsForOwner,
  queryDriveFileIndex,
  searchDriveKnowledgeAcrossAccounts,
} from "../db/drive.js";
import { inspectGoogleOAuthPolicyStatus } from "../env.js";
import {
  createDriveFolder,
  deleteDriveFileWithConfirmation,
  downloadDriveFileContent,
  DriveApiError,
  getDriveAccountAbout,
  getDriveFileMetadata,
  listDriveFiles,
  MAX_DIRECT_UPLOAD_BYTES,
  startResumableDriveUpload,
  updateDriveFileMetadata,
  uploadDriveFileMultipart,
  uploadResumableDriveChunk,
} from "../drive/client.js";
import { ingestDriveFileForProcessing } from "../drive/ingestion.js";
import {
  disconnectDriveSlot,
  DriveAuthExpiredError,
  handleDriveOAuthCallback,
  OAuthConfigurationError,
  OAuthValidationError,
  refreshDriveSlotToken,
  startDriveOAuthForSlot,
} from "../drive/oauth.js";
import { getDriveSlotSyncReport, synchronizeDriveSlot } from "../drive/sync.js";
import { htmlResponse, jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import {
  escapeHtml,
  parseSlotIndex,
  readJsonBody,
  readOptionalJsonBody,
} from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { fromBase64 } from "../security/crypto.js";

function mapDriveRouteError(err: unknown): Response | null {
  if (err instanceof DriveAuthExpiredError) {
    return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
  }
  if (err instanceof DriveApiError) {
    const headers: Record<string, string> | undefined =
      err.options?.retryAfterSeconds !== undefined
        ? { "Retry-After": String(err.options.retryAfterSeconds) }
        : undefined;
    return jsonError(err.httpStatus, err.code, err.message, headers);
  }
  if (err instanceof OAuthConfigurationError) {
    return jsonError(503, "OAUTH_NOT_CONFIGURED", err.message);
  }
  if (err instanceof OAuthValidationError) {
    return jsonError(400, "DRIVE_SLOT_ERROR", err.message);
  }
  return null;
}

function sanitizeDownloadFilename(name: string): string {
  return name.replaceAll(/["\r\n\\/]/g, "_").trim() || "download.bin";
}

export async function handleListDriveSlots(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slots = await listDriveSlotsForOwner(ctx.env.DB, auth.owner.ownerId);
  const policy = inspectGoogleOAuthPolicyStatus(ctx.env);
  return jsonOk({
    slots,
    oauth_policy: {
      configured: policy.configured,
      app_mode: policy.appMode,
      consent_status: policy.consentStatus,
      seven_day_refresh_expiry_applies: policy.sevenDayRefreshExpiryApplies,
      guidance: policy.guidance,
    },
  });
}

export async function handleStartDriveOAuth(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const parsed = await readOptionalJsonBody<{ access_mode?: string }>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }

  const rawMode = parsed.data.access_mode?.trim();
  if (rawMode !== undefined && rawMode !== "readonly" && rawMode !== "readwrite") {
    return jsonError(
      400,
      "INVALID_ACCESS_MODE",
      "access_mode must be 'readonly' or 'readwrite'."
    );
  }
  const accessMode = rawMode === "readwrite" ? "readwrite" : "readonly";

  try {
    const result = await startDriveOAuthForSlot(ctx.env, auth.owner.ownerId, slotIndex, {
      accessMode,
    });
    return jsonOk({
      authorization_url: result.authorizationUrl,
      slot_index: result.slotIndex,
      access_mode: result.accessMode,
      requested_scopes: result.requestedScopes,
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
    const accessLabel =
      result.accessMode === "readwrite" ? "read &amp; write access" : "read-only access";
    return htmlResponse(
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>ACI Drive Linked</title>
<style>body{background:#0E1116;color:#ECEFF4;font-family:system-ui,sans-serif;padding:2rem;max-width:520px;margin:0 auto;} .card{background:#141820;border:1px solid #283040;border-radius:12px;padding:1.5rem;} h1{font-size:1.25rem;color:#7EB0FF;margin-top:0;} p{color:#9BA4B5;line-height:1.5;}</style>
</head>
<body><div class="card"><h1>Google Drive Account Linked</h1><p>Slot <strong>${safeSlot}</strong> is now authorized for <strong>${safeEmail}</strong> (${accessLabel}).</p><p>Tokens are encrypted and stored on the ACI backend. You may close this browser tab and return to the ACI Android app.</p></div></body></html>`,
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
      access_mode: result.accessMode,
      token_expires_at: result.tokenExpiresAt,
    });
  } catch (err) {
    if (err instanceof DriveAuthExpiredError) {
      return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
    }
    if (err instanceof OAuthConfigurationError) {
      return jsonError(503, "OAUTH_NOT_CONFIGURED", err.message);
    }
    if (err instanceof OAuthValidationError) {
      return jsonError(400, "OAUTH_REFRESH_FAILED", err.message);
    }
    throw err;
  }
}

export async function handleDisconnectDriveSlot(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  try {
    const result = await disconnectDriveSlot(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.fetchImpl
    );
    return jsonOk({
      slot_index: result.slotIndex,
      status: "unlinked",
      disconnected: result.disconnected,
      remote_revoked: result.remoteRevoked,
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleGetDriveAccountAbout(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  try {
    const about = await getDriveAccountAbout(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.fetchImpl
    );
    return jsonOk({ slot_index: slotIndex, account: about });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleListDriveFiles(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const sp = ctx.url.searchParams;
  const pageSizeRaw = sp.get("page_size");
  const parsedPageSize = pageSizeRaw ? Number(pageSizeRaw) : 30;
  if (
    pageSizeRaw &&
    (!Number.isInteger(parsedPageSize) || parsedPageSize < 1 || parsedPageSize > 100)
  ) {
    return jsonError(400, "INVALID_PAGE_SIZE", "page_size must be an integer between 1 and 100.");
  }

  try {
    const result = await listDriveFiles(ctx.env, auth.owner.ownerId, slotIndex, {
      folderId: sp.get("folder_id"),
      query: sp.get("q"),
      mimeType: sp.get("mime_type"),
      pageSize: parsedPageSize,
      pageToken: sp.get("page_token"),
      includeTrashed: sp.get("include_trashed") === "true",
      fetchImpl: ctx.fetchImpl,
    });
    return jsonOk({
      slot_index: slotIndex,
      files: result.files,
      next_page_token: result.nextPageToken,
      incomplete_search: result.incompleteSearch,
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleGetDriveFileMetadata(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  try {
    const file = await getDriveFileMetadata(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.params.fileId ?? "",
      ctx.fetchImpl
    );
    return jsonOk({ slot_index: slotIndex, file });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleDownloadDriveFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const exportMime = ctx.url.searchParams.get("export_mime_type");
  try {
    const downloaded = await downloadDriveFileContent(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.params.fileId ?? "",
      {
        exportMimeType: exportMime,
        fetchImpl: ctx.fetchImpl,
      }
    );

    return new Response(downloaded.bytes, {
      status: 200,
      headers: {
        "Content-Type": downloaded.contentType,
        "Content-Disposition": `attachment; filename="${sanitizeDownloadFilename(
          downloaded.metadata.name
        )}"`,
        "X-ACI-Exported": downloaded.exported ? "true" : "false",
        "X-ACI-File-Id": downloaded.metadata.id,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleCreateDriveFolder(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const body = await readJsonBody<{ name?: string; parent_id?: string | null }>(ctx.request);
  if (!body.ok) {
    return jsonError(400, "INVALID_REQUEST", body.error);
  }

  try {
    const folder = await createDriveFolder(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      {
        name: body.data.name ?? "",
        parentId: body.data.parent_id ?? null,
      },
      ctx.fetchImpl
    );
    return jsonOk({ slot_index: slotIndex, folder }, 201);
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleUploadDriveFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const contentType = (ctx.request.headers.get("content-type") ?? "").toLowerCase();
  let fileName = "";
  let mimeType = "application/octet-stream";
  let parentId: string | null = null;
  let description: string | null = null;
  let bytes: Uint8Array;

  if (contentType.includes("multipart/form-data")) {
    const form = await ctx.request.formData();
    const rawEntry = form.get("file") as unknown;
    const fileEntry =
      rawEntry &&
      typeof rawEntry === "object" &&
      typeof (rawEntry as { arrayBuffer?: unknown }).arrayBuffer === "function"
        ? (rawEntry as { name?: string; type?: string; arrayBuffer(): Promise<ArrayBuffer> })
        : null;
    if (!fileEntry) {
      return jsonError(400, "MISSING_FILE", "Multipart form-data must include a binary 'file' field.");
    }
    const formName = form.get("file_name");
    const formMime = form.get("mime_type");
    const formParent = form.get("parent_id");
    const formDesc = form.get("description");
    fileName =
      typeof formName === "string" && formName.trim().length > 0
        ? formName.trim()
        : fileEntry.name || "upload.bin";
    mimeType =
      typeof formMime === "string" && formMime.trim().length > 0
        ? formMime.trim()
        : fileEntry.type || "application/octet-stream";
    parentId = typeof formParent === "string" && formParent.trim().length > 0 ? formParent : null;
    description = typeof formDesc === "string" ? formDesc : null;

    const buffer = await fileEntry.arrayBuffer();
    if (buffer.byteLength > MAX_DIRECT_UPLOAD_BYTES) {
      return jsonError(
        413,
        "FILE_TOO_LARGE",
        `File exceeds direct upload limit (${MAX_DIRECT_UPLOAD_BYTES} bytes). Use resumable upload.`
      );
    }
    bytes = new Uint8Array(buffer);
  } else {
    const body = await readJsonBody<{
      file_name?: string;
      mime_type?: string;
      content_base64?: string;
      parent_id?: string | null;
      description?: string | null;
    }>(ctx.request);
    if (!body.ok) {
      return jsonError(400, "INVALID_REQUEST", body.error);
    }
    fileName = body.data.file_name ?? "";
    mimeType = body.data.mime_type ?? "application/octet-stream";
    parentId = body.data.parent_id ?? null;
    description = body.data.description ?? null;

    if (!body.data.content_base64 || typeof body.data.content_base64 !== "string") {
      return jsonError(400, "MISSING_FILE_CONTENT", "content_base64 is required for JSON upload.");
    }
    try {
      bytes = fromBase64(body.data.content_base64);
    } catch {
      return jsonError(400, "INVALID_BASE64", "content_base64 is not valid base64 data.");
    }
  }

  try {
    const file = await uploadDriveFileMultipart(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      {
        fileName,
        mimeType,
        bytes,
        parentId,
        description,
      },
      ctx.fetchImpl
    );
    return jsonOk({ slot_index: slotIndex, file }, 201);
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleStartResumableUpload(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const body = await readJsonBody<{
    file_name?: string;
    mime_type?: string;
    total_size_bytes?: number;
    parent_id?: string | null;
  }>(ctx.request);
  if (!body.ok) {
    return jsonError(400, "INVALID_REQUEST", body.error);
  }

  try {
    const result = await startResumableDriveUpload(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      {
        fileName: body.data.file_name ?? "",
        mimeType: body.data.mime_type ?? "application/octet-stream",
        totalSizeBytes: Number(body.data.total_size_bytes),
        parentId: body.data.parent_id ?? null,
      },
      ctx.fetchImpl
    );
    return jsonOk(
      {
        slot_index: slotIndex,
        upload_session_id: result.uploadSessionId,
        total_size_bytes: result.totalSizeBytes,
        expires_at: result.expiresAt,
      },
      201
    );
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleUploadResumableChunk(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const sessionId = ctx.params.sessionId?.trim();
  if (!sessionId) {
    return jsonError(400, "INVALID_UPLOAD_SESSION", "sessionId is required.");
  }

  const contentRange = ctx.request.headers.get("content-range") ?? "";
  const buffer = await ctx.request.arrayBuffer();
  if (buffer.byteLength === 0) {
    return jsonError(400, "EMPTY_CHUNK", "Resumable upload chunk body must not be empty.");
  }

  try {
    const result = await uploadResumableDriveChunk(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      sessionId,
      {
        chunkBytes: new Uint8Array(buffer),
        contentRange,
      },
      ctx.fetchImpl
    );
    return jsonOk({
      slot_index: slotIndex,
      completed: result.completed,
      bytes_uploaded: result.bytesUploaded,
      file: result.file ?? null,
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleUpdateDriveFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const body = await readJsonBody<{
    name?: string;
    description?: string;
    add_parent_id?: string;
    remove_parent_id?: string;
  }>(ctx.request);
  if (!body.ok) {
    return jsonError(400, "INVALID_REQUEST", body.error);
  }

  try {
    const file = await updateDriveFileMetadata(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.params.fileId ?? "",
      {
        name: body.data.name,
        description: body.data.description,
        addParentId: body.data.add_parent_id,
        removeParentId: body.data.remove_parent_id,
      },
      ctx.fetchImpl
    );
    return jsonOk({ slot_index: slotIndex, file });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleDeleteDriveFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const parsed = await readOptionalJsonBody<{
    confirm?: boolean;
    confirm_file_id?: string;
    permanent?: boolean;
  }>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }

  try {
    const result = await deleteDriveFileWithConfirmation(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.params.fileId ?? "",
      {
        confirm: parsed.data.confirm === true,
        confirmFileId:
          typeof parsed.data.confirm_file_id === "string" ? parsed.data.confirm_file_id : "",
        permanent: parsed.data.permanent === true,
      },
      ctx.fetchImpl
    );
    return jsonOk({
      slot_index: slotIndex,
      file_id: result.fileId,
      deleted: result.deleted,
      mode: result.mode,
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleIngestDriveFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const parsed = await readOptionalJsonBody<{
    persist_knowledge?: boolean;
    include_multimodal_inline?: boolean;
  }>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }

  try {
    const ingestion = await ingestDriveFileForProcessing(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      ctx.params.fileId ?? "",
      {
        persistKnowledge: parsed.data.persist_knowledge === true,
        includeMultimodalInline: parsed.data.include_multimodal_inline === true,
        fetchImpl: ctx.fetchImpl,
      }
    );
    return jsonOk({
      slot_index: slotIndex,
      ingestion: {
        file_id: ingestion.fileId,
        file_name: ingestion.fileName,
        mime_type: ingestion.mimeType,
        content_category: ingestion.contentCategory,
        size_bytes: ingestion.sizeBytes,
        sha256_hex: ingestion.sha256Hex,
        acquisition_status: ingestion.acquisitionStatus,
        extraction_status: ingestion.extractionStatus,
        indexing_status: ingestion.indexingStatus,
        intelligence_status: ingestion.intelligenceStatus,
        text_excerpt: ingestion.textExcerpt,
        line_count: ingestion.lineCount,
        archive_entries: ingestion.archiveEntries,
        limitations_note: ingestion.limitationsNote,
      },
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleTriggerDriveSync(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const parsed = await readOptionalJsonBody<{ mode?: string; max_pages?: number }>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }
  const rawMode = parsed.data.mode?.trim();
  if (rawMode !== undefined && rawMode !== "auto" && rawMode !== "full" && rawMode !== "incremental") {
    return jsonError(400, "INVALID_SYNC_MODE", "mode must be 'auto', 'full', or 'incremental'.");
  }
  const mode = (rawMode ?? "auto") as "auto" | "full" | "incremental";

  const rawMaxPages = parsed.data.max_pages;
  if (
    rawMaxPages !== undefined &&
    (!Number.isInteger(rawMaxPages) || rawMaxPages < 1 || rawMaxPages > 50)
  ) {
    return jsonError(400, "INVALID_MAX_PAGES", "max_pages must be an integer between 1 and 50.");
  }

  try {
    const result = await synchronizeDriveSlot(ctx.env, auth.owner.ownerId, slotIndex, {
      mode,
      maxPagesPerRun: rawMaxPages,
      fetchImpl: ctx.fetchImpl,
    });
    return jsonOk({
      slot_index: result.slotIndex,
      mode: result.mode,
      sync_status: result.status,
      has_more_pages: result.hasMorePages,
      pages_processed: result.pagesProcessedThisRun,
      total_pages_processed: result.totalPagesProcessedThisCycle,
      resumed_from_checkpoint: result.resumedFromCheckpoint,
      files_indexed_or_updated: result.filesIndexedOrUpdated,
      files_removed: result.filesRemoved,
      total_active_indexed: result.totalActiveIndexed,
      synced_at: result.syncedAt,
    });
  } catch (err) {
    const mapped = mapDriveRouteError(err);
    if (mapped) return mapped;
    if (err instanceof Error && err.message.includes("not linked")) {
      return jsonError(400, "DRIVE_NOT_LINKED", err.message);
    }
    throw err;
  }
}

export async function handleGetDriveSyncStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const report = await getDriveSlotSyncReport(ctx.env, auth.owner.ownerId, slotIndex);
  const checkpoint = report.checkpoint;
  const hasMorePages = checkpoint?.last_run_had_more_pages === 1;
  const effectiveStatus =
    report.state?.sync_status === "error"
      ? "error"
      : hasMorePages
        ? "partial"
        : report.state?.sync_status ?? null;

  return jsonOk({
    slot_index: report.slotIndex,
    active_indexed_count: report.activeIndexedCount,
    state: report.state
      ? {
          sync_status: effectiveStatus,
          last_sync_mode: report.state.last_sync_mode,
          last_sync_started_at: report.state.last_sync_started_at,
          last_sync_completed_at: report.state.last_sync_completed_at,
          indexed_file_count: report.state.indexed_file_count,
          last_error: report.state.last_error,
          has_change_token: Boolean(report.state.start_page_token),
          has_more_pages: hasMorePages,
          pages_processed_this_cycle: checkpoint?.pages_processed_this_cycle ?? 0,
          files_processed_this_cycle: checkpoint?.files_processed_this_cycle ?? 0,
          sync_phase: checkpoint?.sync_phase ?? "idle",
        }
      : null,
  });
}

export async function handleQueryDriveIndex(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slotIndex = parseSlotIndex(ctx.params.slotIndex);
  if (slotIndex === null) {
    return jsonError(400, "INVALID_SLOT", "slotIndex must be an integer between 1 and 5.");
  }

  const sp = ctx.url.searchParams;
  const limitRaw = sp.get("limit");
  const offsetRaw = sp.get("offset");
  const files = await queryDriveFileIndex(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    slotIndex,
    query: sp.get("q") ?? undefined,
    category: sp.get("category") ?? undefined,
    limit: limitRaw ? Number(limitRaw) : 50,
    offset: offsetRaw ? Number(offsetRaw) : 0,
  });

  return jsonOk({
    slot_index: slotIndex,
    files: files.map((f) => ({
      drive_file_id: f.drive_file_id,
      name: f.name,
      mime_type: f.mime_type,
      size_bytes: f.size_bytes,
      parent_ids: JSON.parse(f.parent_ids_json) as string[],
      modified_time: f.modified_time,
      web_view_link: f.web_view_link,
      is_folder: f.is_folder === 1,
      content_category: f.content_category,
      ingestion_status: f.ingestion_status,
      ingestion_note: f.ingestion_note,
      last_indexed_at: f.last_indexed_at,
    })),
  });
}

export async function handleSearchDriveAcrossAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const sp = ctx.url.searchParams;
  const query = (sp.get("q") ?? "").trim();
  if (!query) {
    return jsonError(400, "MISSING_QUERY", "Query parameter 'q' is required.");
  }

  const rawSlot = sp.get("slot_index");
  let slotIndex: number | undefined;
  if (rawSlot !== null && rawSlot.trim().length > 0) {
    const parsedSlot = parseSlotIndex(rawSlot);
    if (parsedSlot === null) {
      return jsonError(400, "INVALID_SLOT", "slot_index must be an integer between 1 and 5.");
    }
    slotIndex = parsedSlot;
  }

  const limitRaw = sp.get("limit");
  const limit = limitRaw ? Number(limitRaw) : 30;
  const results = await searchDriveKnowledgeAcrossAccounts(ctx.env.DB, auth.owner.ownerId, query, {
    slotIndex,
    category: sp.get("category") ?? undefined,
    limit: Number.isFinite(limit) ? limit : 30,
  });

  return jsonOk({
    query,
    count: results.length,
    results,
  });
}

export async function handleFindDriveDuplicates(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const limitRaw = ctx.url.searchParams.get("limit");
  const parsedLimit = limitRaw ? Number(limitRaw) : 50;
  const limitGroups = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 50;
  const groups = await findDuplicateDriveFiles(ctx.env.DB, auth.owner.ownerId, limitGroups);

  return jsonOk({
    group_count: groups.length,
    groups,
  });
}

export async function handleListDriveAccountsRegistry(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const sp = ctx.url.searchParams;
  const limit = Number(sp.get("limit") ?? 20);
  const offset = Number(sp.get("offset") ?? 0);
  const registry = await listDriveAccountsPaginated(
    ctx.env.DB,
    auth.owner.ownerId,
    Number.isFinite(limit) ? limit : 20,
    Number.isFinite(offset) ? offset : 0
  );
  const policy = inspectGoogleOAuthPolicyStatus(ctx.env);

  return jsonOk({
    accounts: registry.accounts,
    total: registry.total,
    supports_expansion_beyond_five: registry.supportsExpansionBeyondFive,
    oauth_policy: {
      configured: policy.configured,
      app_mode: policy.appMode,
      consent_status: policy.consentStatus,
      seven_day_refresh_expiry_applies: policy.sevenDayRefreshExpiryApplies,
      guidance: policy.guidance,
    },
  });
}
