import type { Env } from "../env.js";
import { constantTimeEqual, fromBase64, toBase64Url, toHex } from "../security/crypto.js";

export type R2BucketName = "ORIGINAL_FILES" | "DERIVED_FILES" | "CREATIONS_BUCKET";
export type OwnerR2Category = "uploads" | "derived" | "temp" | "creations";

export const VALID_R2_BUCKETS: ReadonlySet<R2BucketName> = new Set([
  "ORIGINAL_FILES",
  "DERIVED_FILES",
  "CREATIONS_BUCKET",
]);

export const MAX_R2_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB
export const DEFAULT_PRESIGN_TTL_SECONDS = 900; // 15 minutes
export const MAX_PRESIGN_TTL_SECONDS = 3600; // 1 hour
export const DEFAULT_TEMP_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const MAX_TEMP_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const UPLOAD_SIGNING_DOMAIN = "aci:r2:presign:v1";

export class R2ConfigError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "R2ConfigError";
  }
}

export class R2ValidationError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "R2ValidationError";
  }
}

export class R2AuthorizationError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "R2AuthorizationError";
  }
}

export class R2NotFoundError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "R2NotFoundError";
  }
}

export class R2StorageError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "R2StorageError";
  }
}

export function parseR2BucketName(raw: unknown): R2BucketName | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim() as R2BucketName;
  return VALID_R2_BUCKETS.has(trimmed) ? trimmed : null;
}

export function isR2BucketBound(env: Env, bucketName: R2BucketName): boolean {
  const bucket = env[bucketName];
  return Boolean(
    bucket &&
      typeof bucket.head === "function" &&
      typeof bucket.get === "function" &&
      typeof bucket.put === "function" &&
      typeof bucket.delete === "function"
  );
}

export function resolveR2Bucket(env: Env, bucketName: R2BucketName): R2Bucket {
  if (!isR2BucketBound(env, bucketName)) {
    throw new R2ConfigError(
      503,
      "R2_NOT_CONFIGURED",
      `Cloudflare R2 bucket binding (${bucketName}) is not attached on this Worker environment.`
    );
  }
  return env[bucketName]!;
}

export function sanitizeObjectFilename(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new R2ValidationError(400, "INVALID_FILENAME", "file_name must be a non-empty string.");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 255) {
    throw new R2ValidationError(
      400,
      "INVALID_FILENAME",
      "file_name must be between 1 and 255 characters."
    );
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed) || trimmed.includes("/") || trimmed.includes("\\")) {
    throw new R2ValidationError(
      400,
      "INVALID_FILENAME",
      "file_name contains forbidden path or control characters."
    );
  }
  if (trimmed === "." || trimmed === "..") {
    throw new R2ValidationError(400, "INVALID_FILENAME", "file_name cannot be '.' or '..'.");
  }

  const sanitized = trimmed
    .replaceAll("..", "_")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!sanitized || sanitized === "." || sanitized === "..") {
    throw new R2ValidationError(400, "INVALID_FILENAME", "file_name contains no safe characters.");
  }

  return sanitized.slice(0, 120);
}

function assertSafeIdentifier(value: string, label: string): string {
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) {
    throw new R2ValidationError(400, "INVALID_IDENTIFIER", `Invalid ${label} format.`);
  }
  return trimmed;
}

export function buildOwnerR2Key(params: {
  ownerId: string;
  category: OwnerR2Category;
  objectId: string;
  version?: number;
  filename: string;
}): string {
  const ownerId = assertSafeIdentifier(params.ownerId, "ownerId");
  const objectId = assertSafeIdentifier(params.objectId, "objectId");
  const safeName = sanitizeObjectFilename(params.filename);

  if (params.category === "creations") {
    const version = Number.isInteger(params.version) && (params.version ?? 0) >= 1 ? params.version! : 1;
    return `owners/${ownerId}/creations/${objectId}/v${version}/${safeName}`;
  }
  return `owners/${ownerId}/${params.category}/${objectId}/${safeName}`;
}

export function assertOwnerScopedKey(ownerId: string, r2Key: string): string {
  const safeOwner = assertSafeIdentifier(ownerId, "ownerId");
  if (typeof r2Key !== "string" || r2Key.length === 0 || r2Key.length > 512) {
    throw new R2AuthorizationError(403, "FORBIDDEN_R2_KEY", "Invalid or empty R2 object key.");
  }
  if (
    r2Key.startsWith("/") ||
    r2Key.includes("\\") ||
    r2Key.includes("\u0000") ||
    r2Key.includes("//")
  ) {
    throw new R2AuthorizationError(
      403,
      "FORBIDDEN_R2_KEY",
      "R2 object key contains forbidden path characters."
    );
  }
  const segments = r2Key.split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    throw new R2AuthorizationError(
      403,
      "FORBIDDEN_R2_KEY",
      "R2 object key contains invalid traversal segments."
    );
  }
  const expectedPrefix = `owners/${safeOwner}/`;
  if (!r2Key.startsWith(expectedPrefix)) {
    throw new R2AuthorizationError(
      403,
      "FORBIDDEN_R2_KEY",
      "Access denied: R2 object key is outside authenticated owner scope."
    );
  }
  return r2Key;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return toHex(new Uint8Array(digest));
}

function decodeBase64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replaceAll("-", "+").replaceAll("_", "/");
  const mod = padded.length % 4;
  const suffix = mod === 0 ? "" : "=".repeat(4 - mod);
  return fromBase64(`${padded}${suffix}`);
}

async function deriveUploadSigningKey(env: Env): Promise<CryptoKey> {
  const secretRaw = env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!secretRaw) {
    throw new R2ConfigError(
      503,
      "R2_SIGNING_NOT_CONFIGURED",
      "TOKEN_ENCRYPTION_KEY secret must be configured to issue or verify signed upload URLs."
    );
  }

  let keyBytes: Uint8Array;
  try {
    keyBytes = fromBase64(secretRaw);
  } catch {
    throw new R2ConfigError(
      503,
      "R2_SIGNING_NOT_CONFIGURED",
      "TOKEN_ENCRYPTION_KEY is malformed and cannot derive upload signing keys."
    );
  }
  if (keyBytes.byteLength < 16) {
    throw new R2ConfigError(
      503,
      "R2_SIGNING_NOT_CONFIGURED",
      "TOKEN_ENCRYPTION_KEY must decode to at least 16 bytes."
    );
  }

  const rootHmac = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const subKeyBytes = await crypto.subtle.sign(
    "HMAC",
    rootHmac,
    TEXT_ENCODER.encode(UPLOAD_SIGNING_DOMAIN)
  );
  return crypto.subtle.importKey(
    "raw",
    subKeyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export interface SignedUploadTokenClaims {
  fid: string;
  oid: string;
  bkt: R2BucketName;
  key: string;
  size: number;
  mime: string;
  exp: number;
}

export async function createSignedUploadToken(
  env: Env,
  claims: SignedUploadTokenClaims
): Promise<string> {
  assertOwnerScopedKey(claims.oid, claims.key);
  const signingKey = await deriveUploadSigningKey(env);
  const payloadB64 = toBase64Url(TEXT_ENCODER.encode(JSON.stringify(claims)));
  const sigBuf = await crypto.subtle.sign("HMAC", signingKey, TEXT_ENCODER.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySignedUploadToken(
  env: Env,
  token: string,
  now = Date.now()
): Promise<SignedUploadTokenClaims> {
  if (typeof token !== "string" || token.length < 16 || token.length > 4096) {
    throw new R2AuthorizationError(401, "INVALID_UPLOAD_TOKEN", "Missing or malformed upload token.");
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new R2AuthorizationError(401, "INVALID_UPLOAD_TOKEN", "Malformed signed upload token.");
  }
  const [payloadB64, sigB64] = parts;

  const signingKey = await deriveUploadSigningKey(env);
  const expectedSigBuf = await crypto.subtle.sign(
    "HMAC",
    signingKey,
    TEXT_ENCODER.encode(payloadB64)
  );
  const expectedSigB64 = toBase64Url(new Uint8Array(expectedSigBuf));
  if (!constantTimeEqual(sigB64, expectedSigB64)) {
    throw new R2AuthorizationError(401, "INVALID_UPLOAD_TOKEN", "Invalid upload token signature.");
  }

  let parsed: Partial<SignedUploadTokenClaims>;
  try {
    const rawJson = TEXT_DECODER.decode(decodeBase64UrlToBytes(payloadB64));
    parsed = JSON.parse(rawJson) as Partial<SignedUploadTokenClaims>;
  } catch {
    throw new R2AuthorizationError(401, "INVALID_UPLOAD_TOKEN", "Corrupted upload token payload.");
  }

  const bucket = parseR2BucketName(parsed.bkt);
  if (
    typeof parsed.fid !== "string" ||
    typeof parsed.oid !== "string" ||
    !bucket ||
    typeof parsed.key !== "string" ||
    typeof parsed.size !== "number" ||
    !Number.isInteger(parsed.size) ||
    parsed.size < 0 ||
    typeof parsed.mime !== "string" ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp)
  ) {
    throw new R2AuthorizationError(401, "INVALID_UPLOAD_TOKEN", "Incomplete upload token claims.");
  }

  if (parsed.exp <= now) {
    throw new R2AuthorizationError(401, "UPLOAD_TOKEN_EXPIRED", "Signed upload URL has expired.");
  }

  assertOwnerScopedKey(parsed.oid, parsed.key);

  return {
    fid: parsed.fid,
    oid: parsed.oid,
    bkt: bucket,
    key: parsed.key,
    size: parsed.size,
    mime: parsed.mime,
    exp: parsed.exp,
  };
}

export interface StoredR2ObjectSummary {
  bucketName: R2BucketName;
  r2Key: string;
  sizeBytes: number;
  sha256Hex: string;
  etag: string | null;
  uploadedAt: number;
}

export async function putOwnerObject(
  env: Env,
  params: {
    bucketName: R2BucketName;
    ownerId: string;
    r2Key: string;
    body: ArrayBuffer | Uint8Array | string;
    contentType: string;
    expectedSizeBytes?: number;
    customMetadata?: Record<string, string>;
  }
): Promise<StoredR2ObjectSummary> {
  const bucket = resolveR2Bucket(env, params.bucketName);
  const safeKey = assertOwnerScopedKey(params.ownerId, params.r2Key);

  const bytes =
    typeof params.body === "string"
      ? TEXT_ENCODER.encode(params.body)
      : params.body instanceof Uint8Array
        ? params.body
        : new Uint8Array(params.body);

  if (bytes.byteLength > MAX_R2_UPLOAD_BYTES) {
    throw new R2ValidationError(
      413,
      "FILE_TOO_LARGE",
      `Object size ${bytes.byteLength} exceeds max allowed ${MAX_R2_UPLOAD_BYTES} bytes.`
    );
  }

  if (params.expectedSizeBytes !== undefined && bytes.byteLength !== params.expectedSizeBytes) {
    throw new R2ValidationError(
      400,
      "UPLOAD_SIZE_MISMATCH",
      `Uploaded byte length (${bytes.byteLength}) does not match declared size (${params.expectedSizeBytes}).`
    );
  }

  const sha256Hex = await computeSha256Hex(bytes);

  try {
    const putResult = await bucket.put(safeKey, bytes, {
      httpMetadata: {
        contentType: params.contentType,
      },
      customMetadata: {
        owner_id: params.ownerId,
        sha256_hex: sha256Hex,
        ...(params.customMetadata ?? {}),
      },
    });
    return {
      bucketName: params.bucketName,
      r2Key: safeKey,
      sizeBytes: bytes.byteLength,
      sha256Hex,
      etag: putResult?.etag ?? null,
      uploadedAt: Date.now(),
    };
  } catch {
    throw new R2StorageError(
      502,
      "R2_OPERATION_FAILED",
      `Cloudflare R2 write operation failed for bucket ${params.bucketName}.`
    );
  }
}

export async function headOwnerObject(
  env: Env,
  params: {
    bucketName: R2BucketName;
    ownerId: string;
    r2Key: string;
  }
): Promise<R2Object | null> {
  const bucket = resolveR2Bucket(env, params.bucketName);
  const safeKey = assertOwnerScopedKey(params.ownerId, params.r2Key);
  try {
    return await bucket.head(safeKey);
  } catch {
    throw new R2StorageError(
      502,
      "R2_OPERATION_FAILED",
      `Cloudflare R2 head operation failed for bucket ${params.bucketName}.`
    );
  }
}

export async function getOwnerObject(
  env: Env,
  params: {
    bucketName: R2BucketName;
    ownerId: string;
    r2Key: string;
  }
): Promise<R2ObjectBody> {
  const bucket = resolveR2Bucket(env, params.bucketName);
  const safeKey = assertOwnerScopedKey(params.ownerId, params.r2Key);
  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(safeKey);
  } catch {
    throw new R2StorageError(
      502,
      "R2_OPERATION_FAILED",
      `Cloudflare R2 read operation failed for bucket ${params.bucketName}.`
    );
  }
  if (!object) {
    throw new R2NotFoundError("R2_OBJECT_NOT_FOUND", "Requested R2 object was not found.");
  }
  return object;
}

export async function deleteOwnerObject(
  env: Env,
  params: {
    bucketName: R2BucketName;
    ownerId: string;
    r2Key: string;
  }
): Promise<void> {
  const bucket = resolveR2Bucket(env, params.bucketName);
  const safeKey = assertOwnerScopedKey(params.ownerId, params.r2Key);
  try {
    await bucket.delete(safeKey);
  } catch {
    throw new R2StorageError(
      502,
      "R2_OPERATION_FAILED",
      `Cloudflare R2 delete operation failed for bucket ${params.bucketName}.`
    );
  }
}

export function isTempObjectExpired(
  customMetadata: Record<string, string> | undefined,
  now = Date.now()
): boolean {
  const rawExpires = customMetadata?.expires_at;
  if (!rawExpires) return false;
  const parsed = Number(rawExpires);
  return Number.isFinite(parsed) && parsed <= now;
}

export async function cleanupExpiredTempObjects(
  env: Env,
  params: {
    ownerId: string;
    now?: number;
    limit?: number;
  }
): Promise<{ scanned: number; deletedKeys: string[] }> {
  const now = params.now ?? Date.now();
  const limit = Math.min(500, Math.max(1, params.limit ?? 200));
  const bucket = resolveR2Bucket(env, "DERIVED_FILES");
  const ownerId = assertSafeIdentifier(params.ownerId, "ownerId");
  const prefix = `owners/${ownerId}/temp/`;

  let listed: R2Objects;
  try {
    listed = await bucket.list({ prefix, limit });
  } catch {
    throw new R2StorageError(
      502,
      "R2_OPERATION_FAILED",
      "Cloudflare R2 list operation failed during temporary artifact cleanup."
    );
  }

  const expiredKeys: string[] = [];
  for (const obj of listed.objects) {
    assertOwnerScopedKey(ownerId, obj.key);
    let customMeta = obj.customMetadata;
    if (!customMeta) {
      try {
        customMeta = (await bucket.head(obj.key))?.customMetadata;
      } catch {
        throw new R2StorageError(
          502,
          "R2_OPERATION_FAILED",
          "Cloudflare R2 head operation failed during temporary artifact cleanup."
        );
      }
    }
    if (isTempObjectExpired(customMeta, now)) {
      expiredKeys.push(obj.key);
    }
  }

  for (const key of expiredKeys) {
    try {
      await bucket.delete(key);
    } catch {
      throw new R2StorageError(
        502,
        "R2_OPERATION_FAILED",
        "Cloudflare R2 delete operation failed during temporary artifact cleanup."
      );
    }
  }

  return {
    scanned: listed.objects.length,
    deletedKeys: expiredKeys,
  };
}
