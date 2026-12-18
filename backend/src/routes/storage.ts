import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import {
  getOwnerStorageAudit,
  inspectOwnerStorageHealth,
  quarantineOwnerFile,
  restoreOwnerFile,
  runAutonomousStorageMaintenance,
} from "../storage/manager.js";
import { R2AuthorizationError, R2ConfigError, R2NotFoundError, R2StorageError } from "../storage/r2.js";

function mapStorageError(err: unknown): Response | null {
  if (
    err instanceof R2ConfigError ||
    err instanceof R2AuthorizationError ||
    err instanceof R2StorageError
  ) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof R2NotFoundError) {
    return jsonError(404, err.code, err.message);
  }
  return null;
}

export async function handleStorageStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const report = await inspectOwnerStorageHealth(ctx.env, auth.owner.ownerId);
    return jsonOk(report);
  } catch (err) {
    const mapped = mapStorageError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleStorageMaintain(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  let idempotencyKey: string | undefined;
  const contentLength = ctx.request.headers.get("content-length");
  if (contentLength && Number(contentLength) > 0) {
    const parsed = await readJsonBody<{ idempotency_key?: unknown }>(ctx.request);
    if (parsed.ok && typeof parsed.data.idempotency_key === "string") {
      idempotencyKey = parsed.data.idempotency_key.trim() || undefined;
    }
  }

  try {
    const result = await runAutonomousStorageMaintenance(ctx.env, auth.owner.ownerId, {
      idempotencyKey,
    });
    return jsonOk(result);
  } catch (err) {
    const mapped = mapStorageError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleStorageAudit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const audit = await getOwnerStorageAudit(ctx.env, auth.owner.ownerId);
  return jsonOk(audit);
}

export async function handleQuarantineFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const fileId = ctx.params.fileId?.trim();
  if (!fileId || !/^[A-Za-z0-9_-]{1,128}$/.test(fileId)) {
    return jsonError(400, "INVALID_FILE_ID", "Invalid file identifier.");
  }

  const parsed = await readJsonBody<{ reason?: unknown }>(ctx.request);
  const reason =
    parsed.ok && typeof parsed.data.reason === "string"
      ? parsed.data.reason
      : "Quarantined for review.";

  const updated = await quarantineOwnerFile(ctx.env, auth.owner.ownerId, fileId, reason);
  if (!updated) {
    return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
  }

  return jsonOk({ file: updated });
}

export async function handleRestoreFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const fileId = ctx.params.fileId?.trim();
  if (!fileId || !/^[A-Za-z0-9_-]{1,128}$/.test(fileId)) {
    return jsonError(400, "INVALID_FILE_ID", "Invalid file identifier.");
  }

  try {
    const res = await restoreOwnerFile(ctx.env, auth.owner.ownerId, fileId);
    if (!res.ok) {
      return jsonError(res.status, res.code, res.message);
    }
    return jsonOk({ file: res.file });
  } catch (err) {
    const mapped = mapStorageError(err);
    if (mapped) return mapped;
    throw err;
  }
}
