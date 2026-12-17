import { deleteFileRecord, deleteFileRecordsByKeys, getFileForOwner, insertFileRecord, listFilesForOwner, markFileFailed, markFileIngested, } from "../db/files.js";
import { jsonError, jsonOk } from "../http/response.js";
import { readJsonBody, validateFileSizeBytes, validateMimeType, } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { assertOwnerScopedKey, buildOwnerR2Key, cleanupExpiredTempObjects, createSignedUploadToken, DEFAULT_PRESIGN_TTL_SECONDS, DEFAULT_TEMP_TTL_SECONDS, deleteOwnerObject, getOwnerObject, headOwnerObject, isR2BucketBound, isTempObjectExpired, MAX_PRESIGN_TTL_SECONDS, MAX_R2_UPLOAD_BYTES, MAX_TEMP_TTL_SECONDS, parseR2BucketName, putOwnerObject, R2AuthorizationError, R2ConfigError, R2NotFoundError, R2StorageError, R2ValidationError, resolveR2Bucket, sanitizeObjectFilename, verifySignedUploadToken, } from "../storage/r2.js";
const VALID_SOURCE_TYPES = new Set([
    "android_upload",
    "google_drive",
    "derived",
]);
const VALID_STATUSES = new Set([
    "pending",
    "ingested",
    "indexing",
    "indexed",
    "failed",
]);
const RESERVED_FILE_IDS = new Set(["presign", "upload", "cleanup-temp"]);
function mapR2Error(err) {
    if (err instanceof R2ConfigError ||
        err instanceof R2ValidationError ||
        err instanceof R2AuthorizationError ||
        err instanceof R2StorageError) {
        return jsonError(err.httpStatus, err.code, err.message);
    }
    if (err instanceof R2NotFoundError) {
        return jsonError(404, err.code, err.message);
    }
    return null;
}
function validateFileIdParam(raw) {
    if (!raw)
        return null;
    const trimmed = raw.trim();
    if (!trimmed || RESERVED_FILE_IDS.has(trimmed))
        return null;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed))
        return null;
    return trimmed;
}
function parseBucketAndCategory(params) {
    const bucketName = params.rawBucket === undefined || params.rawBucket === null || params.rawBucket === ""
        ? "ORIGINAL_FILES"
        : (parseR2BucketName(params.rawBucket) ??
            (() => {
                throw new R2ValidationError(400, "INVALID_BUCKET", "bucket must be ORIGINAL_FILES, DERIVED_FILES, or CREATIONS_BUCKET.");
            })());
    const kind = typeof params.rawArtifactKind === "string" ? params.rawArtifactKind.trim().toLowerCase() : "";
    if (kind === "temp") {
        if (bucketName !== "DERIVED_FILES") {
            throw new R2ValidationError(400, "INVALID_BUCKET", "Temporary artifacts must use DERIVED_FILES bucket.");
        }
        return { bucketName: "DERIVED_FILES", category: "temp", sourceType: "derived" };
    }
    if (bucketName === "DERIVED_FILES") {
        return { bucketName, category: "derived", sourceType: "derived" };
    }
    if (bucketName === "CREATIONS_BUCKET") {
        return { bucketName, category: "creations", sourceType: "derived" };
    }
    return { bucketName: "ORIGINAL_FILES", category: "uploads", sourceType: "android_upload" };
}
function parseTempTtlSeconds(raw) {
    if (raw === undefined || raw === null || raw === "") {
        return DEFAULT_TEMP_TTL_SECONDS;
    }
    const num = Number(raw);
    if (!Number.isInteger(num) || num < 60 || num > MAX_TEMP_TTL_SECONDS) {
        throw new R2ValidationError(400, "INVALID_TTL_SECONDS", `ttl_seconds must be an integer between 60 and ${MAX_TEMP_TTL_SECONDS}.`);
    }
    return num;
}
function buildDownloadHeaders(params) {
    const safeName = params.filename.replace(/["\\\r\n]/g, "_");
    const headers = new Headers({
        "Content-Type": params.mimeType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
    });
    if (params.sizeBytes !== undefined) {
        headers.set("Content-Length", String(params.sizeBytes));
    }
    if (params.etag) {
        headers.set("ETag", params.etag);
    }
    if (params.sha256Hex) {
        headers.set("X-ACI-SHA256", params.sha256Hex);
    }
    return headers;
}
export async function handleListFiles(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const rawBucket = ctx.url.searchParams.get("bucket");
    const rawSourceType = ctx.url.searchParams.get("source_type");
    const rawStatus = ctx.url.searchParams.get("status");
    const rawLimit = ctx.url.searchParams.get("limit");
    let bucket;
    if (rawBucket) {
        const parsedBucket = parseR2BucketName(rawBucket);
        if (!parsedBucket) {
            return jsonError(400, "INVALID_BUCKET", "bucket must be ORIGINAL_FILES, DERIVED_FILES, or CREATIONS_BUCKET.");
        }
        bucket = parsedBucket;
    }
    let sourceType;
    if (rawSourceType) {
        if (!VALID_SOURCE_TYPES.has(rawSourceType)) {
            return jsonError(400, "INVALID_SOURCE_TYPE", "source_type must be android_upload, google_drive, or derived.");
        }
        sourceType = rawSourceType;
    }
    let status;
    if (rawStatus) {
        if (!VALID_STATUSES.has(rawStatus)) {
            return jsonError(400, "INVALID_STATUS", "Invalid processing_status filter.");
        }
        status = rawStatus;
    }
    const parsedLimit = rawLimit ? Number(rawLimit) : 100;
    const limit = Number.isInteger(parsedLimit) ? parsedLimit : 100;
    const items = await listFilesForOwner(ctx.env.DB, auth.owner.ownerId, {
        bucket,
        sourceType,
        status,
        limit,
    });
    return jsonOk({ items });
}
export async function handlePresignUpload(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const parsed = await readJsonBody(ctx.request);
    if (!parsed.ok) {
        return jsonError(400, "INVALID_REQUEST", parsed.error);
    }
    try {
        const body = parsed.data;
        const safeFilename = sanitizeObjectFilename(body.file_name);
        const mimeType = validateMimeType(body.mime_type);
        if (!mimeType) {
            return jsonError(400, "INVALID_MIME_TYPE", "mime_type must be a valid MIME type string.");
        }
        const sizeBytes = validateFileSizeBytes(body.size_bytes, MAX_R2_UPLOAD_BYTES);
        if (sizeBytes === null) {
            return jsonError(400, "INVALID_FILE_SIZE", `size_bytes must be an integer between 0 and ${MAX_R2_UPLOAD_BYTES}.`);
        }
        const { bucketName, category, sourceType } = parseBucketAndCategory({
            rawBucket: body.bucket,
            rawArtifactKind: body.artifact_kind,
        });
        resolveR2Bucket(ctx.env, bucketName);
        let ttlSeconds = DEFAULT_PRESIGN_TTL_SECONDS;
        if (body.expires_in_seconds !== undefined && body.expires_in_seconds !== null) {
            const candidate = Number(body.expires_in_seconds);
            if (!Number.isInteger(candidate) || candidate < 30 || candidate > MAX_PRESIGN_TTL_SECONDS) {
                return jsonError(400, "INVALID_EXPIRES_IN", `expires_in_seconds must be an integer between 30 and ${MAX_PRESIGN_TTL_SECONDS}.`);
            }
            ttlSeconds = candidate;
        }
        const now = Date.now();
        const expiresAt = now + ttlSeconds * 1000;
        const fileId = crypto.randomUUID();
        const r2Key = buildOwnerR2Key({
            ownerId: auth.owner.ownerId,
            category,
            objectId: fileId,
            filename: safeFilename,
        });
        const signedToken = await createSignedUploadToken(ctx.env, {
            fid: fileId,
            oid: auth.owner.ownerId,
            bkt: bucketName,
            key: r2Key,
            size: sizeBytes,
            mime: mimeType,
            exp: expiresAt,
        });
        await insertFileRecord(ctx.env.DB, {
            id: fileId,
            ownerId: auth.owner.ownerId,
            sourceType,
            r2Bucket: bucketName,
            r2Key,
            originalFilename: safeFilename,
            mimeType,
            sizeBytes,
            processingStatus: "pending",
            now,
        });
        const uploadUrl = `${ctx.url.origin}/v1/files/${encodeURIComponent(fileId)}/upload?token=${encodeURIComponent(signedToken)}`;
        return jsonOk({
            file_id: fileId,
            r2_bucket: bucketName,
            r2_key: r2Key,
            upload_url: uploadUrl,
            method: "PUT",
            expires_at: expiresAt,
            max_size_bytes: MAX_R2_UPLOAD_BYTES,
        }, 201);
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handlePutFileUpload(ctx) {
    const fileId = validateFileIdParam(ctx.params.fileId);
    if (!fileId) {
        return jsonError(400, "INVALID_FILE_ID", "Invalid file identifier.");
    }
    const tokenParam = ctx.url.searchParams.get("token");
    try {
        let ownerId;
        let expectedSizeBytes;
        let declaredMimeType;
        if (tokenParam !== null) {
            const claims = await verifySignedUploadToken(ctx.env, tokenParam);
            if (claims.fid !== fileId) {
                return jsonError(403, "INVALID_UPLOAD_TOKEN", "Upload token does not match target file identifier.");
            }
            ownerId = claims.oid;
            expectedSizeBytes = claims.size;
            declaredMimeType = claims.mime;
        }
        else {
            const auth = await requireOwnerSession(ctx.request, ctx.env);
            if (!auth.ok)
                return auth.response;
            ownerId = auth.owner.ownerId;
        }
        const file = await getFileForOwner(ctx.env.DB, ownerId, fileId);
        if (!file) {
            return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
        }
        if (file.processing_status !== "pending" && !(tokenParam === null && file.processing_status === "failed")) {
            return jsonError(409, "UPLOAD_ALREADY_COMPLETED", "This presigned upload slot has already been finalized.");
        }
        const safeKey = assertOwnerScopedKey(ownerId, file.r2_key);
        const bodyBuffer = await ctx.request.arrayBuffer();
        const effectiveMime = declaredMimeType ??
            validateMimeType(ctx.request.headers.get("content-type")?.split(";")[0]) ??
            file.mime_type;
        const isTemp = safeKey.startsWith(`owners/${ownerId}/temp/`);
        const customMetadata = isTemp
            ? {
                artifact_kind: "temp",
                expires_at: String(Date.now() + DEFAULT_TEMP_TTL_SECONDS * 1000),
            }
            : undefined;
        let stored;
        try {
            stored = await putOwnerObject(ctx.env, {
                bucketName: file.r2_bucket,
                ownerId,
                r2Key: safeKey,
                body: bodyBuffer,
                contentType: effectiveMime,
                expectedSizeBytes,
                customMetadata,
            });
        }
        catch (err) {
            if (err instanceof R2StorageError || err instanceof R2ValidationError || err instanceof R2ConfigError) {
                await markFileFailed(ctx.env.DB, {
                    ownerId,
                    fileId: file.id,
                    errorMessage: err.message,
                });
            }
            throw err;
        }
        const updated = await markFileIngested(ctx.env.DB, {
            ownerId,
            fileId: file.id,
            sizeBytes: stored.sizeBytes,
            sha256Hex: stored.sha256Hex,
            mimeType: effectiveMime,
        });
        return jsonOk({ file: updated ?? file });
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handleDirectUpload(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    try {
        const contentTypeHeader = ctx.request.headers.get("content-type") ?? "";
        let rawFilename;
        let rawMimeType;
        let rawBucket;
        let rawArtifactKind;
        let rawTtlSeconds;
        let payloadBytes;
        if (contentTypeHeader.toLowerCase().includes("multipart/form-data")) {
            let formData;
            try {
                formData = await ctx.request.formData();
            }
            catch {
                return jsonError(400, "INVALID_MULTIPART_BODY", "Malformed multipart/form-data upload payload.");
            }
            const filePart = formData.get("file");
            if (!filePart || typeof filePart === "string") {
                return jsonError(400, "MISSING_FILE_PART", "Multipart upload must include a 'file' binary part.");
            }
            const uploadedBlob = filePart;
            rawFilename = formData.get("file_name") ?? uploadedBlob.name;
            rawMimeType = formData.get("mime_type") ?? uploadedBlob.type ?? "application/octet-stream";
            rawBucket = formData.get("bucket");
            rawArtifactKind = formData.get("artifact_kind");
            rawTtlSeconds = formData.get("ttl_seconds");
            payloadBytes = new Uint8Array(await uploadedBlob.arrayBuffer());
        }
        else {
            rawFilename = ctx.url.searchParams.get("file_name") ?? ctx.request.headers.get("x-file-name");
            rawMimeType =
                ctx.url.searchParams.get("mime_type") ??
                    (contentTypeHeader.split(";")[0]?.trim() || "application/octet-stream");
            rawBucket = ctx.url.searchParams.get("bucket") ?? ctx.request.headers.get("x-aci-bucket");
            rawArtifactKind = ctx.url.searchParams.get("artifact_kind");
            rawTtlSeconds = ctx.url.searchParams.get("ttl_seconds");
            payloadBytes = new Uint8Array(await ctx.request.arrayBuffer());
        }
        const safeFilename = sanitizeObjectFilename(rawFilename);
        const mimeType = validateMimeType(rawMimeType) ?? "application/octet-stream";
        if (payloadBytes.byteLength > MAX_R2_UPLOAD_BYTES) {
            return jsonError(413, "FILE_TOO_LARGE", `Uploaded size (${payloadBytes.byteLength} bytes) exceeds limit of ${MAX_R2_UPLOAD_BYTES} bytes.`);
        }
        const { bucketName, category, sourceType } = parseBucketAndCategory({
            rawBucket,
            rawArtifactKind,
        });
        resolveR2Bucket(ctx.env, bucketName);
        const now = Date.now();
        const customMetadata = {};
        if (category === "temp") {
            const ttlSeconds = parseTempTtlSeconds(rawTtlSeconds);
            customMetadata.artifact_kind = "temp";
            customMetadata.expires_at = String(now + ttlSeconds * 1000);
        }
        const fileId = crypto.randomUUID();
        const r2Key = buildOwnerR2Key({
            ownerId: auth.owner.ownerId,
            category,
            objectId: fileId,
            filename: safeFilename,
        });
        await insertFileRecord(ctx.env.DB, {
            id: fileId,
            ownerId: auth.owner.ownerId,
            sourceType,
            r2Bucket: bucketName,
            r2Key,
            originalFilename: safeFilename,
            mimeType,
            sizeBytes: payloadBytes.byteLength,
            processingStatus: "pending",
            now,
        });
        let stored;
        try {
            stored = await putOwnerObject(ctx.env, {
                bucketName,
                ownerId: auth.owner.ownerId,
                r2Key,
                body: payloadBytes,
                contentType: mimeType,
                customMetadata: Object.keys(customMetadata).length > 0 ? customMetadata : undefined,
            });
        }
        catch (err) {
            await markFileFailed(ctx.env.DB, {
                ownerId: auth.owner.ownerId,
                fileId,
                errorMessage: err instanceof Error ? err.message : "R2 upload failed",
            });
            throw err;
        }
        const updated = await markFileIngested(ctx.env.DB, {
            ownerId: auth.owner.ownerId,
            fileId,
            sizeBytes: stored.sizeBytes,
            sha256Hex: stored.sha256Hex,
            mimeType,
        });
        return jsonOk({
            file: updated,
            expires_at: customMetadata.expires_at ? Number(customMetadata.expires_at) : null,
        }, 201);
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handleGetFileMetadata(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const fileId = validateFileIdParam(ctx.params.fileId);
    if (!fileId) {
        return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
    }
    try {
        const file = await getFileForOwner(ctx.env.DB, auth.owner.ownerId, fileId);
        if (!file) {
            return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
        }
        assertOwnerScopedKey(auth.owner.ownerId, file.r2_key);
        if (!isR2BucketBound(ctx.env, file.r2_bucket)) {
            return jsonOk({
                file,
                storage: {
                    bucket: file.r2_bucket,
                    key: file.r2_key,
                    bound: false,
                    present: false,
                    etag: null,
                    uploaded_at: null,
                    expires_at: null,
                },
            });
        }
        const head = await headOwnerObject(ctx.env, {
            bucketName: file.r2_bucket,
            ownerId: auth.owner.ownerId,
            r2Key: file.r2_key,
        });
        if (head && isTempObjectExpired(head.customMetadata)) {
            await deleteOwnerObject(ctx.env, {
                bucketName: file.r2_bucket,
                ownerId: auth.owner.ownerId,
                r2Key: file.r2_key,
            });
            await deleteFileRecord(ctx.env.DB, auth.owner.ownerId, file.id);
            return jsonError(404, "FILE_EXPIRED", "Temporary R2 artifact has expired and was removed.");
        }
        const expiresAtRaw = head?.customMetadata?.expires_at;
        return jsonOk({
            file,
            storage: {
                bucket: file.r2_bucket,
                key: file.r2_key,
                bound: true,
                present: head !== null,
                etag: head?.etag ?? null,
                size_bytes: head?.size ?? null,
                uploaded_at: head?.uploaded ? head.uploaded.getTime() : null,
                expires_at: expiresAtRaw ? Number(expiresAtRaw) : null,
            },
        });
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handleDownloadFile(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const fileId = validateFileIdParam(ctx.params.fileId);
    if (!fileId) {
        return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
    }
    try {
        const file = await getFileForOwner(ctx.env.DB, auth.owner.ownerId, fileId);
        if (!file) {
            return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
        }
        const obj = await getOwnerObject(ctx.env, {
            bucketName: file.r2_bucket,
            ownerId: auth.owner.ownerId,
            r2Key: file.r2_key,
        });
        if (isTempObjectExpired(obj.customMetadata)) {
            await deleteOwnerObject(ctx.env, {
                bucketName: file.r2_bucket,
                ownerId: auth.owner.ownerId,
                r2Key: file.r2_key,
            });
            await deleteFileRecord(ctx.env.DB, auth.owner.ownerId, file.id);
            return jsonError(404, "FILE_EXPIRED", "Temporary R2 artifact has expired and was removed.");
        }
        return new Response(obj.body, {
            status: 200,
            headers: buildDownloadHeaders({
                mimeType: obj.httpMetadata?.contentType || file.mime_type,
                filename: file.original_filename,
                sizeBytes: obj.size,
                etag: obj.etag,
                sha256Hex: file.sha256_hex ?? obj.customMetadata?.sha256_hex ?? null,
            }),
        });
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handleDeleteFile(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const fileId = validateFileIdParam(ctx.params.fileId);
    if (!fileId) {
        return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
    }
    const parsed = await readJsonBody(ctx.request);
    if (!parsed.ok) {
        return jsonError(400, "DELETE_CONFIRMATION_REQUIRED", "Deleting a file requires JSON body { confirm: true, confirm_file_id }.");
    }
    if (parsed.data.confirm !== true || parsed.data.confirm_file_id !== fileId) {
        return jsonError(400, "DELETE_CONFIRMATION_REQUIRED", "Explicit delete confirmation with confirm=true and matching confirm_file_id is required.");
    }
    try {
        const file = await getFileForOwner(ctx.env.DB, auth.owner.ownerId, fileId);
        if (!file) {
            return jsonError(404, "FILE_NOT_FOUND", "File metadata record was not found.");
        }
        await deleteOwnerObject(ctx.env, {
            bucketName: file.r2_bucket,
            ownerId: auth.owner.ownerId,
            r2Key: file.r2_key,
        });
        await deleteFileRecord(ctx.env.DB, auth.owner.ownerId, file.id);
        return jsonOk({
            deleted: true,
            file_id: file.id,
            r2_bucket: file.r2_bucket,
            r2_key: file.r2_key,
        });
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
export async function handleCleanupExpiredTempFiles(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    try {
        const result = await cleanupExpiredTempObjects(ctx.env, {
            ownerId: auth.owner.ownerId,
        });
        const d1DeletedCount = await deleteFileRecordsByKeys(ctx.env.DB, auth.owner.ownerId, "DERIVED_FILES", result.deletedKeys);
        return jsonOk({
            scanned: result.scanned,
            cleaned_count: result.deletedKeys.length,
            d1_records_removed: d1DeletedCount,
            deleted_keys: result.deletedKeys,
        });
    }
    catch (err) {
        const mapped = mapR2Error(err);
        if (mapped)
            return mapped;
        throw err;
    }
}
//# sourceMappingURL=files.js.map