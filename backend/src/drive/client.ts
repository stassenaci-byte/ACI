import type { Env } from "../env.js";
import {
  createDriveUploadSession,
  getDriveUploadSession,
  updateDriveUploadSessionProgress,
  upsertDriveIndexedFile,
  markDriveIndexedFileDeleted,
} from "../db/drive.js";
import {
  validateDriveFileId,
  validateDriveItemName,
  validateFileSizeBytes,
  validateMimeType,
} from "../http/validation.js";
import { decryptSecret, encryptSecret } from "../security/crypto.js";
import { classifyDriveMimeAndName } from "./ingestion.js";
import { getValidDriveCredential, type ValidDriveCredential } from "./oauth.js";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_FILE_FIELDS =
  "id,name,mimeType,size,parents,modifiedTime,createdTime,md5Checksum,sha256Checksum,webViewLink,iconLink,trashed,description,capabilities(canEdit,canDelete,canRename)";
const DRIVE_LIST_FIELDS = `nextPageToken,incompleteSearch,files(${DRIVE_FILE_FIELDS})`;

export const MAX_DIRECT_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB single-request guard on Worker
export const MAX_RESUMABLE_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB total resumable limit

export const GOOGLE_WORKSPACE_EXPORT_MAP: Record<
  string,
  { defaultMime: string; supported: Record<string, string> }
> = {
  "application/vnd.google-apps.document": {
    defaultMime: "text/markdown",
    supported: {
      "text/markdown": ".md",
      "text/plain": ".txt",
      "application/pdf": ".pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    },
  },
  "application/vnd.google-apps.spreadsheet": {
    defaultMime: "text/csv",
    supported: {
      "text/csv": ".csv",
      "application/pdf": ".pdf",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    },
  },
  "application/vnd.google-apps.presentation": {
    defaultMime: "text/plain",
    supported: {
      "text/plain": ".txt",
      "application/pdf": ".pdf",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    },
  },
  "application/vnd.google-apps.drawing": {
    defaultMime: "image/png",
    supported: {
      "image/png": ".png",
      "image/svg+xml": ".svg",
      "application/pdf": ".pdf",
    },
  },
};

export interface DriveRemoteFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  parents: string[];
  modifiedTime: string | null;
  createdTime: string | null;
  md5Checksum: string | null;
  sha256Checksum: string | null;
  webViewLink: string | null;
  iconLink: string | null;
  trashed: boolean;
  description: string | null;
  isFolder: boolean;
  isGoogleWorkspaceDoc: boolean;
  exportFormats: string[];
  contentCategory: string;
  canEdit: boolean;
  canDelete: boolean;
  canRename: boolean;
}

export interface DriveAccountAbout {
  displayName: string | null;
  emailAddress: string | null;
  photoLink: string | null;
  storageQuota: {
    limitBytes: number | null;
    usageBytes: number | null;
    usageInDriveBytes: number | null;
    usageInDriveTrashBytes: number | null;
  };
}

export interface DriveListResult {
  files: DriveRemoteFile[];
  nextPageToken: string | null;
  incompleteSearch: boolean;
}

export interface DriveChangeItem {
  fileId: string;
  removed: boolean;
  time: string | null;
  file: DriveRemoteFile | null;
}

export interface DriveChangesPage {
  changes: DriveChangeItem[];
  nextPageToken: string | null;
  newStartPageToken: string | null;
}

export class DriveApiError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
    public readonly options?: {
      retryable?: boolean;
      retryAfterSeconds?: number;
      googleReason?: string;
    }
  ) {
    super(message);
    this.name = "DriveApiError";
  }
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseGoogleErrorPayload(
  res: Response
): Promise<{ message: string; reason: string | undefined }> {
  try {
    const text = await res.text();
    const json = JSON.parse(text) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    const reason = json.error?.errors?.[0]?.reason;
    const message = json.error?.message ?? json.error?.errors?.[0]?.message ?? `Drive API HTTP ${res.status}`;
    return { message, reason };
  } catch {
    return { message: `Google Drive API returned HTTP ${res.status}.`, reason: undefined };
  }
}

export function mapRawDriveFile(raw: Record<string, unknown>): DriveRemoteFile {
  const id = String(raw.id ?? "");
  const name = String(raw.name ?? "Untitled");
  const mimeType = String(raw.mimeType ?? "application/octet-stream");
  const sizeNum = raw.size !== undefined && raw.size !== null ? Number(raw.size) : 0;
  const parents = Array.isArray(raw.parents) ? raw.parents.map((p) => String(p)) : [];
  const capabilities = (raw.capabilities as Record<string, unknown> | undefined) ?? {};
  const isFolder = mimeType === "application/vnd.google-apps.folder";
  const exportConfig = GOOGLE_WORKSPACE_EXPORT_MAP[mimeType];
  const isGoogleWorkspaceDoc = mimeType.startsWith("application/vnd.google-apps.") && !isFolder;

  return {
    id,
    name,
    mimeType,
    sizeBytes: Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : 0,
    parents,
    modifiedTime: typeof raw.modifiedTime === "string" ? raw.modifiedTime : null,
    createdTime: typeof raw.createdTime === "string" ? raw.createdTime : null,
    md5Checksum: typeof raw.md5Checksum === "string" ? raw.md5Checksum : null,
    sha256Checksum: typeof raw.sha256Checksum === "string" ? raw.sha256Checksum : null,
    webViewLink: typeof raw.webViewLink === "string" ? raw.webViewLink : null,
    iconLink: typeof raw.iconLink === "string" ? raw.iconLink : null,
    trashed: raw.trashed === true,
    description: typeof raw.description === "string" ? raw.description : null,
    isFolder,
    isGoogleWorkspaceDoc,
    exportFormats: exportConfig ? Object.keys(exportConfig.supported) : [],
    contentCategory: classifyDriveMimeAndName(mimeType, name),
    canEdit: capabilities.canEdit !== false,
    canDelete: capabilities.canDelete !== false,
    canRename: capabilities.canRename !== false,
  };
}

function requireWriteAccess(cred: ValidDriveCredential): void {
  if (cred.accessMode !== "readwrite") {
    throw new DriveApiError(
      403,
      "INSUFFICIENT_DRIVE_SCOPE",
      `Drive slot ${cred.slotIndex} is authorized as read-only (drive.readonly). Re-authorize this slot with Read & Write access (https://www.googleapis.com/auth/drive) to create, upload, edit, move, or delete files.`
    );
  }
}

async function driveFetchWithAuth(
  env: Env,
  ownerId: string,
  slotIndex: number,
  options: {
    url: string;
    init?: RequestInit;
    requireWrite?: boolean;
    idempotentRetry?: boolean;
    fetchImpl?: typeof fetch;
    retryDelayMs?: number;
  }
): Promise<{ response: Response; credential: ValidDriveCredential }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxAttempts = options.idempotentRetry ? 3 : 1;
  const baseDelayMs = options.retryDelayMs ?? 150;

  let credential = await getValidDriveCredential(env, ownerId, slotIndex, { fetchImpl });
  if (options.requireWrite) {
    requireWriteAccess(credential);
  }

  let refreshedAfter401 = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers = new Headers(options.init?.headers ?? {});
    headers.set("Authorization", `Bearer ${credential.accessToken}`);

    let res: Response;
    try {
      res = await fetchImpl(options.url, {
        ...options.init,
        headers,
      });
    } catch (err) {
      if (attempt < maxAttempts) {
        await sleep(baseDelayMs * attempt);
        continue;
      }
      throw new DriveApiError(
        502,
        "DRIVE_NETWORK_ERROR",
        err instanceof Error ? err.message : "Network error communicating with Google Drive.",
        { retryable: true }
      );
    }

    if (res.status === 401 && !refreshedAfter401) {
      refreshedAfter401 = true;
      credential = await getValidDriveCredential(env, ownerId, slotIndex, {
        forceRefresh: true,
        fetchImpl,
      });
      if (options.requireWrite) {
        requireWriteAccess(credential);
      }
      attempt = 0; // Retry once immediately with refreshed access token
      continue;
    }

    if (res.ok) {
      return { response: res, credential };
    }

    if (attempt < maxAttempts && isRetryableStatus(res.status)) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 3000)
        : baseDelayMs * attempt;
      await sleep(delay);
      continue;
    }

    const parsed = await parseGoogleErrorPayload(res);
    const retryAfterSec = Number(res.headers.get("retry-after"));
    const retryAfterSeconds = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec : undefined;

    if (res.status === 403 && parsed.reason === "insufficientPermissions") {
      throw new DriveApiError(
        403,
        "INSUFFICIENT_DRIVE_SCOPE",
        `Google Drive rejected the operation due to insufficient OAuth permissions (${parsed.message}). Re-authorize with Read & Write Drive scope.`,
        { googleReason: parsed.reason }
      );
    }
    if (res.status === 404) {
      throw new DriveApiError(404, "DRIVE_FILE_NOT_FOUND", parsed.message, {
        googleReason: parsed.reason,
      });
    }
    if (res.status === 429 || (res.status === 403 && (parsed.reason === "rateLimitExceeded" || parsed.reason === "userRateLimitExceeded"))) {
      throw new DriveApiError(429, "DRIVE_RATE_LIMITED", parsed.message, {
        retryable: true,
        retryAfterSeconds,
        googleReason: parsed.reason,
      });
    }

    throw new DriveApiError(
      res.status >= 500 ? 502 : res.status,
      "DRIVE_API_ERROR",
      parsed.message,
      {
        retryable: isRetryableStatus(res.status),
        retryAfterSeconds,
        googleReason: parsed.reason,
      }
    );
  }

  throw new DriveApiError(502, "DRIVE_API_ERROR", "Exhausted Google Drive API attempts.", {
    retryable: true,
  });
}

export async function getDriveAccountAbout(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fetchImpl: typeof fetch = fetch
): Promise<DriveAccountAbout> {
  const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent(
    "user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)"
  )}`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    init: { method: "GET" },
    idempotentRetry: true,
    fetchImpl,
  });
  const body = (await response.json()) as {
    user?: { displayName?: string; emailAddress?: string; photoLink?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  };

  const toNullableInt = (v: string | undefined): number | null => {
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    displayName: body.user?.displayName ?? null,
    emailAddress: body.user?.emailAddress ?? null,
    photoLink: body.user?.photoLink ?? null,
    storageQuota: {
      limitBytes: toNullableInt(body.storageQuota?.limit),
      usageBytes: toNullableInt(body.storageQuota?.usage),
      usageInDriveBytes: toNullableInt(body.storageQuota?.usageInDrive),
      usageInDriveTrashBytes: toNullableInt(body.storageQuota?.usageInDriveTrash),
    },
  };
}

export async function listDriveFiles(
  env: Env,
  ownerId: string,
  slotIndex: number,
  options?: {
    folderId?: string | null;
    query?: string | null;
    mimeType?: string | null;
    pageSize?: number;
    pageToken?: string | null;
    includeTrashed?: boolean;
    fetchImpl?: typeof fetch;
  }
): Promise<DriveListResult> {
  const clauses: string[] = [];
  if (!options?.includeTrashed) {
    clauses.push("trashed = false");
  }

  if (options?.folderId && options.folderId.trim().length > 0) {
    const cleanFolder = options.folderId.trim();
    if (cleanFolder !== "root" && !validateDriveFileId(cleanFolder)) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid Google Drive folder ID.");
    }
    clauses.push(`'${escapeDriveQueryLiteral(cleanFolder)}' in parents`);
  }

  if (options?.query && options.query.trim().length > 0) {
    const cleanQuery = options.query.trim().slice(0, 120);
    if (/[\u0000-\u001f]/.test(cleanQuery)) {
      throw new DriveApiError(400, "INVALID_SEARCH_QUERY", "Search query contains control characters.");
    }
    clauses.push(`name contains '${escapeDriveQueryLiteral(cleanQuery)}'`);
  }

  if (options?.mimeType && options.mimeType.trim().length > 0) {
    const mime = validateMimeType(options.mimeType);
    if (!mime) {
      throw new DriveApiError(400, "INVALID_MIME_TYPE", "Invalid MIME type filter.");
    }
    clauses.push(`mimeType = '${escapeDriveQueryLiteral(mime)}'`);
  }

  const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 30));
  const url = new URL(`${DRIVE_API_BASE}/files`);
  url.searchParams.set("fields", DRIVE_LIST_FIELDS);
  url.searchParams.set("pageSize", String(pageSize));
  url.searchParams.set("orderBy", "folder,modifiedTime desc,name");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  if (clauses.length > 0) {
    url.searchParams.set("q", clauses.join(" and "));
  }
  if (options?.pageToken && options.pageToken.trim().length > 0) {
    url.searchParams.set("pageToken", options.pageToken.trim());
  }

  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url: url.toString(),
    init: { method: "GET" },
    idempotentRetry: true,
    fetchImpl: options?.fetchImpl,
  });

  const body = (await response.json()) as {
    files?: Array<Record<string, unknown>>;
    nextPageToken?: string;
    incompleteSearch?: boolean;
  };

  return {
    files: (body.files ?? []).map(mapRawDriveFile),
    nextPageToken: body.nextPageToken ?? null,
    incompleteSearch: body.incompleteSearch === true,
  };
}

export async function getDriveFileMetadata(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fileId: string,
  fetchImpl: typeof fetch = fetch
): Promise<DriveRemoteFile> {
  const validId = validateDriveFileId(fileId);
  if (!validId) {
    throw new DriveApiError(400, "INVALID_FILE_ID", "Invalid Google Drive file ID.");
  }
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(validId)}?fields=${encodeURIComponent(
    DRIVE_FILE_FIELDS
  )}&supportsAllDrives=true`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    init: { method: "GET" },
    idempotentRetry: true,
    fetchImpl,
  });
  const raw = (await response.json()) as Record<string, unknown>;
  return mapRawDriveFile(raw);
}

export async function downloadDriveFileContent(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fileId: string,
  options?: {
    exportMimeType?: string | null;
    maxBytes?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<{
  metadata: DriveRemoteFile;
  contentType: string;
  exported: boolean;
  bytes: Uint8Array;
}> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const metadata = await getDriveFileMetadata(env, ownerId, slotIndex, fileId, fetchImpl);
  if (metadata.isFolder) {
    throw new DriveApiError(400, "CANNOT_DOWNLOAD_FOLDER", "Folders cannot be downloaded as file bytes.");
  }

  const maxBytes = options?.maxBytes ?? MAX_DIRECT_UPLOAD_BYTES;
  if (!metadata.isGoogleWorkspaceDoc && metadata.sizeBytes > maxBytes) {
    throw new DriveApiError(
      413,
      "FILE_TOO_LARGE",
      `File "${metadata.name}" (${metadata.sizeBytes} bytes) exceeds the ${maxBytes}-byte Worker download limit.`
    );
  }

  let downloadUrl: string;
  let contentType: string;
  let exported = false;

  if (metadata.isGoogleWorkspaceDoc) {
    const exportCfg = GOOGLE_WORKSPACE_EXPORT_MAP[metadata.mimeType];
    if (!exportCfg) {
      throw new DriveApiError(
        400,
        "UNSUPPORTED_EXPORT_TYPE",
        `Google Workspace type "${metadata.mimeType}" cannot be exported automatically.`
      );
    }
    const targetMime = options?.exportMimeType?.trim() || exportCfg.defaultMime;
    if (!exportCfg.supported[targetMime]) {
      throw new DriveApiError(
        400,
        "UNSUPPORTED_EXPORT_FORMAT",
        `Format "${targetMime}" is not supported for ${metadata.mimeType}. Supported: ${Object.keys(
          exportCfg.supported
        ).join(", ")}.`
      );
    }
    downloadUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(
      metadata.id
    )}/export?mimeType=${encodeURIComponent(targetMime)}`;
    contentType = targetMime;
    exported = true;
  } else {
    downloadUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(metadata.id)}?alt=media&supportsAllDrives=true`;
    contentType = metadata.mimeType;
  }

  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url: downloadUrl,
    init: { method: "GET" },
    idempotentRetry: true,
    fetchImpl,
  });

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new DriveApiError(
      413,
      "FILE_TOO_LARGE",
      `Downloaded payload (${arrayBuffer.byteLength} bytes) exceeds ${maxBytes} bytes.`
    );
  }

  return {
    metadata,
    contentType: response.headers.get("content-type") ?? contentType,
    exported,
    bytes: new Uint8Array(arrayBuffer),
  };
}

export async function createDriveFolder(
  env: Env,
  ownerId: string,
  slotIndex: number,
  params: {
    name: string;
    parentId?: string | null;
  },
  fetchImpl: typeof fetch = fetch
): Promise<DriveRemoteFile> {
  const validName = validateDriveItemName(params.name);
  if (!validName) {
    throw new DriveApiError(400, "INVALID_FILE_NAME", "Folder name is invalid.");
  }

  let parents: string[] | undefined;
  if (params.parentId && params.parentId.trim().length > 0 && params.parentId !== "root") {
    const validParent = validateDriveFileId(params.parentId);
    if (!validParent) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid parent folder ID.");
    }
    parents = [validParent];
  }

  const url = `${DRIVE_API_BASE}/files?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    requireWrite: true,
    fetchImpl,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        name: validName,
        mimeType: "application/vnd.google-apps.folder",
        ...(parents ? { parents } : {}),
      }),
    },
  });

  const file = mapRawDriveFile((await response.json()) as Record<string, unknown>);
  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex,
    driveFileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    parentIds: file.parents,
    modifiedTime: file.modifiedTime,
    webViewLink: file.webViewLink,
    isFolder: true,
    trashed: file.trashed,
    contentCategory: file.contentCategory,
  });
  return file;
}

export async function uploadDriveFileMultipart(
  env: Env,
  ownerId: string,
  slotIndex: number,
  params: {
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    parentId?: string | null;
    description?: string | null;
  },
  fetchImpl: typeof fetch = fetch
): Promise<DriveRemoteFile> {
  const validName = validateDriveItemName(params.fileName);
  if (!validName) {
    throw new DriveApiError(400, "INVALID_FILE_NAME", "File name is invalid.");
  }
  const validMime = validateMimeType(params.mimeType);
  if (!validMime) {
    throw new DriveApiError(400, "INVALID_MIME_TYPE", "File MIME type is invalid.");
  }
  const validSize = validateFileSizeBytes(params.bytes.byteLength, MAX_DIRECT_UPLOAD_BYTES);
  if (validSize === null) {
    throw new DriveApiError(
      413,
      "FILE_TOO_LARGE",
      `File size exceeds direct multipart upload limit (${MAX_DIRECT_UPLOAD_BYTES} bytes). Use resumable upload.`
    );
  }

  let parents: string[] | undefined;
  if (params.parentId && params.parentId.trim().length > 0 && params.parentId !== "root") {
    const validParent = validateDriveFileId(params.parentId);
    if (!validParent) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid parent folder ID.");
    }
    parents = [validParent];
  }

  const boundary = `aci_boundary_${crypto.randomUUID().replaceAll("-", "")}`;
  const metadataPart = JSON.stringify({
    name: validName,
    mimeType: validMime,
    ...(parents ? { parents } : {}),
    ...(params.description ? { description: params.description.slice(0, 1000) } : {}),
  });

  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: ${validMime}\r\n\r\n`
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(preamble.byteLength + params.bytes.byteLength + epilogue.byteLength);
  body.set(preamble, 0);
  body.set(params.bytes, preamble.byteLength);
  body.set(epilogue, preamble.byteLength + params.bytes.byteLength);

  const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(
    DRIVE_FILE_FIELDS
  )}&supportsAllDrives=true`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    requireWrite: true,
    fetchImpl,
    init: {
      method: "POST",
      headers: {
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  });

  const file = mapRawDriveFile((await response.json()) as Record<string, unknown>);
  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex,
    driveFileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes || params.bytes.byteLength,
    parentIds: file.parents,
    modifiedTime: file.modifiedTime,
    md5Checksum: file.md5Checksum,
    webViewLink: file.webViewLink,
    isFolder: file.isFolder,
    trashed: file.trashed,
    contentCategory: file.contentCategory,
  });
  return file;
}

export async function startResumableDriveUpload(
  env: Env,
  ownerId: string,
  slotIndex: number,
  params: {
    fileName: string;
    mimeType: string;
    totalSizeBytes: number;
    parentId?: string | null;
  },
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<{
  uploadSessionId: string;
  totalSizeBytes: number;
  expiresAt: number;
}> {
  if (!env.TOKEN_ENCRYPTION_KEY?.trim()) {
    throw new DriveApiError(503, "ENCRYPTION_NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY is required.");
  }
  const validName = validateDriveItemName(params.fileName);
  if (!validName) {
    throw new DriveApiError(400, "INVALID_FILE_NAME", "File name is invalid.");
  }
  const validMime = validateMimeType(params.mimeType);
  if (!validMime) {
    throw new DriveApiError(400, "INVALID_MIME_TYPE", "File MIME type is invalid.");
  }
  const validSize = validateFileSizeBytes(params.totalSizeBytes, MAX_RESUMABLE_UPLOAD_BYTES);
  if (validSize === null || validSize <= 0) {
    throw new DriveApiError(
      400,
      "INVALID_FILE_SIZE",
      `Resumable file size must be between 1 and ${MAX_RESUMABLE_UPLOAD_BYTES} bytes.`
    );
  }

  let parents: string[] | undefined;
  if (params.parentId && params.parentId.trim().length > 0 && params.parentId !== "root") {
    const validParent = validateDriveFileId(params.parentId);
    if (!validParent) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid parent folder ID.");
    }
    parents = [validParent];
  }

  const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(
    DRIVE_FILE_FIELDS
  )}&supportsAllDrives=true`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    requireWrite: true,
    fetchImpl,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": validMime,
        "X-Upload-Content-Length": String(validSize),
      },
      body: JSON.stringify({
        name: validName,
        mimeType: validMime,
        ...(parents ? { parents } : {}),
      }),
    },
  });

  const location = response.headers.get("location")?.trim();
  if (!location || !location.startsWith("https://")) {
    throw new DriveApiError(
      502,
      "DRIVE_RESUMABLE_INIT_FAILED",
      "Google Drive did not return a valid resumable upload session URI."
    );
  }

  const encryptedUri = await encryptSecret(location, env.TOKEN_ENCRYPTION_KEY);
  const uploadSessionId = crypto.randomUUID();
  const expiresAt = now + 24 * 60 * 60 * 1000;

  await createDriveUploadSession(env.DB, {
    id: uploadSessionId,
    ownerId,
    slotIndex,
    fileName: validName,
    mimeType: validMime,
    totalSizeBytes: validSize,
    uploadUriCiphertext: encryptedUri.ciphertext,
    uploadUriIv: encryptedUri.iv,
    expiresAt,
    now,
  });

  return {
    uploadSessionId,
    totalSizeBytes: validSize,
    expiresAt,
  };
}

export async function uploadResumableDriveChunk(
  env: Env,
  ownerId: string,
  slotIndex: number,
  uploadSessionId: string,
  params: {
    chunkBytes: Uint8Array;
    contentRange: string;
  },
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<{
  completed: boolean;
  bytesUploaded: number;
  file?: DriveRemoteFile;
}> {
  if (!env.TOKEN_ENCRYPTION_KEY?.trim()) {
    throw new DriveApiError(503, "ENCRYPTION_NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY is required.");
  }

  const session = await getDriveUploadSession(env.DB, ownerId, slotIndex, uploadSessionId);
  if (!session) {
    throw new DriveApiError(404, "UPLOAD_SESSION_NOT_FOUND", "Resumable upload session not found.");
  }
  if (session.status !== "active" || session.expires_at <= now) {
    throw new DriveApiError(409, "UPLOAD_SESSION_INACTIVE", "Resumable upload session is no longer active.");
  }

  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/.exec(params.contentRange.trim());
  if (!match) {
    throw new DriveApiError(
      400,
      "INVALID_CONTENT_RANGE",
      "Content-Range must match 'bytes <start>-<end>/<total>'."
    );
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    total !== session.total_size_bytes ||
    end < start ||
    end - start + 1 !== params.chunkBytes.byteLength ||
    end >= total
  ) {
    throw new DriveApiError(
      400,
      "INVALID_CONTENT_RANGE",
      "Content-Range bounds do not match chunk payload length or session total size."
    );
  }

  const cred = await getValidDriveCredential(env, ownerId, slotIndex, { fetchImpl });
  requireWriteAccess(cred);

  const uploadUri = await decryptSecret(
    {
      ciphertext: session.upload_uri_ciphertext,
      iv: session.upload_uri_iv,
    },
    env.TOKEN_ENCRYPTION_KEY
  );

  const res = await fetchImpl(uploadUri, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${cred.accessToken}`,
      "Content-Type": session.mime_type,
      "Content-Range": `bytes ${start}-${end}/${total}`,
    },
    body: params.chunkBytes,
  });

  if (res.status === 308) {
    const newUploaded = end + 1;
    await updateDriveUploadSessionProgress(env.DB, {
      id: session.id,
      ownerId,
      bytesUploaded: newUploaded,
      status: "active",
      now,
    });
    return { completed: false, bytesUploaded: newUploaded };
  }

  if (res.ok) {
    const file = mapRawDriveFile((await res.json()) as Record<string, unknown>);
    await updateDriveUploadSessionProgress(env.DB, {
      id: session.id,
      ownerId,
      bytesUploaded: total,
      status: "completed",
      driveFileId: file.id,
      now,
    });
    await upsertDriveIndexedFile(env.DB, {
      ownerId,
      slotIndex,
      driveFileId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes || total,
      parentIds: file.parents,
      modifiedTime: file.modifiedTime,
      md5Checksum: file.md5Checksum,
      webViewLink: file.webViewLink,
      isFolder: file.isFolder,
      trashed: file.trashed,
      contentCategory: file.contentCategory,
      now,
    });
    return { completed: true, bytesUploaded: total, file };
  }

  await updateDriveUploadSessionProgress(env.DB, {
    id: session.id,
    ownerId,
    bytesUploaded: session.bytes_uploaded,
    status: "failed",
    now,
  });
  const parsed = await parseGoogleErrorPayload(res);
  throw new DriveApiError(res.status >= 500 ? 502 : res.status, "DRIVE_UPLOAD_FAILED", parsed.message);
}

export async function updateDriveFileMetadata(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fileId: string,
  updates: {
    name?: string;
    description?: string;
    addParentId?: string;
    removeParentId?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<DriveRemoteFile> {
  const validId = validateDriveFileId(fileId);
  if (!validId) {
    throw new DriveApiError(400, "INVALID_FILE_ID", "Invalid Google Drive file ID.");
  }

  const body: Record<string, unknown> = {};
  if (updates.name !== undefined) {
    const validName = validateDriveItemName(updates.name);
    if (!validName) {
      throw new DriveApiError(400, "INVALID_FILE_NAME", "Updated file name is invalid.");
    }
    body.name = validName;
  }
  if (updates.description !== undefined) {
    body.description = String(updates.description).slice(0, 1000);
  }

  const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(validId)}`);
  url.searchParams.set("fields", DRIVE_FILE_FIELDS);
  url.searchParams.set("supportsAllDrives", "true");

  if (updates.addParentId) {
    const addId = updates.addParentId === "root" ? "root" : validateDriveFileId(updates.addParentId);
    if (!addId) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid destination parent folder ID.");
    }
    url.searchParams.set("addParents", addId);
    if (!updates.removeParentId) {
      const current = await getDriveFileMetadata(env, ownerId, slotIndex, validId, fetchImpl);
      if (current.parents.length > 0) {
        url.searchParams.set("removeParents", current.parents.join(","));
      }
    }
  }
  if (updates.removeParentId) {
    const remId =
      updates.removeParentId === "root" ? "root" : validateDriveFileId(updates.removeParentId);
    if (!remId) {
      throw new DriveApiError(400, "INVALID_FOLDER_ID", "Invalid source parent folder ID.");
    }
    url.searchParams.set("removeParents", remId);
  }

  if (
    Object.keys(body).length === 0 &&
    !url.searchParams.has("addParents") &&
    !url.searchParams.has("removeParents")
  ) {
    throw new DriveApiError(400, "EMPTY_UPDATE", "Provide name, description, or folder move parameters.");
  }

  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url: url.toString(),
    requireWrite: true,
    fetchImpl,
    init: {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    },
  });

  const file = mapRawDriveFile((await response.json()) as Record<string, unknown>);
  await upsertDriveIndexedFile(env.DB, {
    ownerId,
    slotIndex,
    driveFileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    parentIds: file.parents,
    modifiedTime: file.modifiedTime,
    md5Checksum: file.md5Checksum,
    webViewLink: file.webViewLink,
    isFolder: file.isFolder,
    trashed: file.trashed,
    contentCategory: file.contentCategory,
  });
  return file;
}

export async function deleteDriveFileWithConfirmation(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fileId: string,
  confirmation: {
    confirm: boolean;
    confirmFileId: string;
    permanent?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<{ fileId: string; deleted: boolean; mode: "trashed" | "permanent" }> {
  const validId = validateDriveFileId(fileId);
  if (!validId) {
    throw new DriveApiError(400, "INVALID_FILE_ID", "Invalid Google Drive file ID.");
  }
  if (confirmation.confirm !== true || confirmation.confirmFileId.trim() !== validId) {
    throw new DriveApiError(
      400,
      "CONFIRMATION_REQUIRED",
      "Explicit deletion confirmation is required: pass confirm=true and confirm_file_id matching the target file ID."
    );
  }

  const permanent = confirmation.permanent === true;
  if (permanent) {
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(validId)}?supportsAllDrives=true`;
    await driveFetchWithAuth(env, ownerId, slotIndex, {
      url,
      requireWrite: true,
      fetchImpl,
      init: { method: "DELETE" },
    });
  } else {
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(validId)}?fields=${encodeURIComponent(
      DRIVE_FILE_FIELDS
    )}&supportsAllDrives=true`;
    await driveFetchWithAuth(env, ownerId, slotIndex, {
      url,
      requireWrite: true,
      fetchImpl,
      init: {
        method: "PATCH",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ trashed: true }),
      },
    });
  }

  await markDriveIndexedFileDeleted(env.DB, ownerId, slotIndex, validId);
  return {
    fileId: validId,
    deleted: true,
    mode: permanent ? "permanent" : "trashed",
  };
}

export async function getDriveChangesStartPageToken(
  env: Env,
  ownerId: string,
  slotIndex: number,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const url = `${DRIVE_API_BASE}/changes/startPageToken?supportsAllDrives=true`;
  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url,
    idempotentRetry: true,
    fetchImpl,
    init: { method: "GET" },
  });
  const body = (await response.json()) as { startPageToken?: string };
  if (!body.startPageToken) {
    throw new DriveApiError(502, "DRIVE_SYNC_ERROR", "Google Drive did not return startPageToken.");
  }
  return body.startPageToken;
}

export async function listDriveChangesPage(
  env: Env,
  ownerId: string,
  slotIndex: number,
  pageToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<DriveChangesPage> {
  const url = new URL(`${DRIVE_API_BASE}/changes`);
  url.searchParams.set("pageToken", pageToken);
  url.searchParams.set("pageSize", "100");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  url.searchParams.set(
    "fields",
    `nextPageToken,newStartPageToken,changes(fileId,removed,time,file(${DRIVE_FILE_FIELDS}))`
  );

  const { response } = await driveFetchWithAuth(env, ownerId, slotIndex, {
    url: url.toString(),
    idempotentRetry: true,
    fetchImpl,
    init: { method: "GET" },
  });
  const body = (await response.json()) as {
    nextPageToken?: string;
    newStartPageToken?: string;
    changes?: Array<{
      fileId?: string;
      removed?: boolean;
      time?: string;
      file?: Record<string, unknown>;
    }>;
  };

  return {
    nextPageToken: body.nextPageToken ?? null,
    newStartPageToken: body.newStartPageToken ?? null,
    changes: (body.changes ?? []).map((c) => ({
      fileId: String(c.fileId ?? c.file?.id ?? ""),
      removed: c.removed === true,
      time: typeof c.time === "string" ? c.time : null,
      file: c.file ? mapRawDriveFile(c.file) : null,
    })),
  };
}
