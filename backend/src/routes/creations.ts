import {
  createCreationWithVersion,
  deleteCreationForOwner,
  getCreationForOwner,
  getCreationVersionForOwner,
  listCreationsForOwner,
  listCreationVersionsForOwner,
} from "../db/creations.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import {
  deleteOwnerObject,
  getOwnerObject,
  isR2BucketBound,
  R2AuthorizationError,
  R2ConfigError,
  R2NotFoundError,
  R2StorageError,
  R2ValidationError,
} from "../storage/r2.js";

function mapCreationR2Error(err: unknown): Response | null {
  if (
    err instanceof R2ConfigError ||
    err instanceof R2ValidationError ||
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

function validateCreationIdParam(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

interface DeleteCreationBody extends Record<string, unknown> {
  confirm?: unknown;
  confirm_creation_id?: unknown;
}

export async function handleListCreations(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const items = await listCreationsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ items });
}

export async function handleCreateCreation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    category?: string;
    summary?: string;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  if (!title || title.length > 200) {
    return jsonError(400, "INVALID_TITLE", "title must be 1–200 characters.");
  }

  const rawCategory = parsed.data.category?.trim() ?? "document";
  const category =
    rawCategory === "code" || rawCategory === "system" || rawCategory === "media"
      ? rawCategory
      : "document";

  const creation = await createCreationWithVersion(ctx.env.DB, {
    id: crypto.randomUUID(),
    ownerId: auth.owner.ownerId,
    title,
    category,
    summary: parsed.data.summary?.trim() ?? "",
    r2Bucket: null,
    r2Key: null,
  });

  return jsonOk({ creation }, 201);
}

export async function handleGetCreationDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  if (!creation) {
    return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
  }

  const versions = await listCreationVersionsForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  return jsonOk({ creation, versions });
}

export async function handleDownloadCreationArtifact(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const rawVersion = ctx.url.searchParams.get("version");
  let versionNumber: number | undefined;
  if (rawVersion !== null) {
    const parsed = Number(rawVersion);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return jsonError(400, "INVALID_VERSION", "version must be a positive integer.");
    }
    versionNumber = parsed;
  }

  try {
    const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    if (!creation) {
      return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
    }

    const version = await getCreationVersionForOwner(
      ctx.env.DB,
      auth.owner.ownerId,
      creationId,
      versionNumber ?? creation.current_version
    );
    const targetKey = version?.r2_key ?? (versionNumber === undefined ? creation.r2_key : null);

    if (!targetKey) {
      return jsonError(
        404,
        "CREATION_ARTIFACT_NOT_FOUND",
        "Creation has no stored R2 artifact for the requested version."
      );
    }

    const obj = await getOwnerObject(ctx.env, {
      bucketName: "CREATIONS_BUCKET",
      ownerId: auth.owner.ownerId,
      r2Key: targetKey,
    });

    const filenamePart = targetKey.split("/").pop() || `${creation.id}.txt`;
    const headers = new Headers({
      "Content-Type": obj.httpMetadata?.contentType || "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filenamePart.replace(/["\\\r\n]/g, "_")}"`,
      "Content-Length": String(obj.size),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
    if (obj.etag) headers.set("ETag", obj.etag);
    const sha = version?.checksum_sha256 ?? obj.customMetadata?.sha256_hex;
    if (sha) headers.set("X-ACI-SHA256", sha);

    return new Response(obj.body, { status: 200, headers });
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleDeleteCreation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const parsed = await readJsonBody<DeleteCreationBody>(ctx.request);
  if (!parsed.ok) {
    return jsonError(
      400,
      "DELETE_CONFIRMATION_REQUIRED",
      "Deleting a creation requires JSON body { confirm: true, confirm_creation_id }."
    );
  }
  if (parsed.data.confirm !== true || parsed.data.confirm_creation_id !== creationId) {
    return jsonError(
      400,
      "DELETE_CONFIRMATION_REQUIRED",
      "Explicit delete confirmation with confirm=true and matching confirm_creation_id is required."
    );
  }

  try {
    const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    if (!creation) {
      return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
    }

    const versions = await listCreationVersionsForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    const keysToDelete = new Set<string>();
    if (creation.r2_key) keysToDelete.add(creation.r2_key);
    for (const v of versions) {
      if (v.r2_key) keysToDelete.add(v.r2_key);
    }

    if (keysToDelete.size > 0) {
      if (!isR2BucketBound(ctx.env, "CREATIONS_BUCKET")) {
        return jsonError(
          503,
          "R2_NOT_CONFIGURED",
          "Cloudflare R2 bucket binding (CREATIONS_BUCKET) is not attached; cannot remove stored artifacts safely."
        );
      }
      for (const r2Key of keysToDelete) {
        await deleteOwnerObject(ctx.env, {
          bucketName: "CREATIONS_BUCKET",
          ownerId: auth.owner.ownerId,
          r2Key,
        });
      }
    }

    await deleteCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);

    return jsonOk({
      deleted: true,
      creation_id: creationId,
      deleted_object_count: keysToDelete.size,
    });
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}
