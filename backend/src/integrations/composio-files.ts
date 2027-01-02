import type { Env } from "../env.js";

export interface ComposioStagedFile {
  id: string;
  name: string;
  mimetype: string;
  s3key: string;
}

export async function stageComposioFile(params: {
  env: Env;
  toolkitSlug: string;
  toolSlug: string;
  filename: string;
  mimetype: string;
  md5: string;
  bytes: Uint8Array;
  fetchImpl?: typeof fetch;
}): Promise<ComposioStagedFile> {
  const apiKey = params.env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) throw new Error("COMPOSIO_NOT_CONFIGURED: COMPOSIO_API_KEY is not configured.");
  if (!/^[a-f0-9]{32}$/i.test(params.md5)) {
    throw new Error("COMPOSIO_FILE_MD5_INVALID: A valid 32-character MD5 hash is required.");
  }

  const rawBase = params.env.COMPOSIO_API_BASE_URL?.trim() || "https://backend.composio.dev/api/v3";
  const uploadRequestBase = rawBase.replace(/\/api\/v3(?:\.1)?\/?$/i, "/api/v3.1");
  const requestUrl = `${uploadRequestBase}/files/upload/request`;
  const fetchImpl = params.fetchImpl ?? fetch;

  const request = await fetchImpl(requestUrl, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      toolkit_slug: params.toolkitSlug,
      tool_slug: params.toolSlug,
      filename: params.filename,
      mimetype: params.mimetype,
      md5: params.md5.toLowerCase(),
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!request.ok) {
    const message = await request.text().catch(() => "");
    throw new Error(`COMPOSIO_FILE_REQUEST_FAILED: Composio file staging request failed (HTTP ${request.status}) ${message.slice(0, 240)}`);
  }

  const payload = await request.json() as {
    id?: unknown;
    key?: unknown;
    new_presigned_url?: unknown;
    newPresignedUrl?: unknown;
  };
  const id = typeof payload.id === "string" ? payload.id : "";
  const key = typeof payload.key === "string" ? payload.key : "";
  const presignedUrl = typeof payload.new_presigned_url === "string"
    ? payload.new_presigned_url
    : typeof payload.newPresignedUrl === "string" ? payload.newPresignedUrl : "";
  if (!id || !key || !presignedUrl) {
    throw new Error("COMPOSIO_FILE_REQUEST_MALFORMED: Composio did not return a complete file upload reference.");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(presignedUrl);
  } catch {
    throw new Error("COMPOSIO_FILE_UPLOAD_URL_INVALID: Composio returned an invalid file upload URL.");
  }
  if (parsedUrl.protocol !== "https:" || !parsedUrl.hostname.endsWith(".amazonaws.com")) {
    throw new Error("COMPOSIO_FILE_UPLOAD_HOST_BLOCKED: Composio returned an unexpected upload host.");
  }

  const upload = await fetchImpl(presignedUrl, {
    method: "PUT",
    headers: { "content-type": params.mimetype },
    body: params.bytes,
    signal: AbortSignal.timeout(90_000),
  });
  if (!upload.ok) {
    throw new Error(`COMPOSIO_FILE_UPLOAD_FAILED: File upload to Composio storage failed (HTTP ${upload.status}).`);
  }

  return {
    id,
    name: params.filename,
    mimetype: params.mimetype,
    s3key: key,
  };
}
