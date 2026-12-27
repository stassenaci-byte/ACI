/**
 * Reusable MCP (Model Context Protocol) over Streamable HTTP client.
 *
 * Designed so ACI can safely connect to official Microworker MCP and future
 * MCP servers without duplicating transport, session, SSE, retry, timeout, or
 * secret-redaction logic.
 *
 * Security invariants:
 * - Requires HTTPS pinned endpoint URLs (no plain HTTP, no custom ports, no URL credentials).
 * - Auth header is supplied exclusively from server-side secrets.
 * - All errors and summaries pass through secret redaction.
 * - Bounded response bytes, timeout via AbortController, and bounded pagination.
 * - Retries mutating `tools/call` requests ONLY when an explicit idempotency key is provided.
 * - Never fabricates mock tool listings or fake call results.
 */

export const MCP_DEFAULT_PROTOCOL_VERSION = "2025-03-26";
export const MCP_DEFAULT_TIMEOUT_MS = 12_000;
export const MCP_MAX_RESPONSE_BYTES = 2_000_000;
const MCP_MAX_ATTEMPTS = 2;
const MCP_MAX_RETRY_DELAY_MS = 1_500;
const MCP_MAX_TOOL_PAGES = 10;

export interface McpToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpInitializeResult {
  protocolVersion: string;
  serverInfo?: {
    name?: string;
    version?: string;
  };
  capabilities?: Record<string, unknown>;
  instructions?: string;
}

export interface McpCallToolResult {
  content: Array<Record<string, unknown>>;
  structuredContent?: unknown;
  isError?: boolean;
  raw: Record<string, unknown>;
}

export interface McpClientOptions {
  endpointUrl: string;
  allowedHost: string;
  allowedPath: string;
  bearerToken?: string;
  clientName?: string;
  clientVersion?: string;
  protocolVersion?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
  redact?: (value: string) => string;
}

export interface McpSessionState {
  sessionId: string | null;
  protocolVersion: string | null;
  serverInfo?: { name?: string; version?: string };
  capabilities?: Record<string, unknown>;
  instructions?: string;
  initialized: boolean;
}

export class McpClientError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly options?: {
      retryAfterSeconds?: number;
      rpcCode?: number;
      upstreamDetails?: string;
    }
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

export function validatePinnedHttpsMcpEndpoint(
  rawUrl: string,
  allowedHost: string,
  allowedPath: string
): { ok: true; url: string } | { ok: false; error: string } {
  const candidate = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Invalid MCP endpoint URL format." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "MCP endpoint URL must use HTTPS." };
  }
  if (parsed.hostname.toLowerCase() !== allowedHost.toLowerCase()) {
    return { ok: false, error: `MCP endpoint host must be ${allowedHost}.` };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "MCP endpoint must use the default HTTPS port." };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return {
      ok: false,
      error: "MCP endpoint URL cannot contain credentials, query string, or fragment.",
    };
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
  const expectedPath = allowedPath.replace(/\/+$/, "") || "/";
  if (normalizedPath !== expectedPath) {
    return { ok: false, error: `MCP endpoint path must be ${expectedPath}.` };
  }
  return { ok: true, url: `https://${allowedHost.toLowerCase()}${expectedPath}` };
}

function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const numeric = Number.parseInt(header.trim(), 10);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.min(3600, numeric);
  }
  const parsedDate = Date.parse(header);
  if (!Number.isNaN(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    return Math.max(0, Math.min(3600, diffSec));
  }
  return undefined;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new McpClientError(
        502,
        "MCP_RESPONSE_TOO_LARGE",
        `MCP response exceeded the ${maxBytes}-byte safety limit.`
      );
    }
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (text.length > maxBytes) {
      throw new McpClientError(
        502,
        "MCP_RESPONSE_TOO_LARGE",
        `MCP response exceeded the ${maxBytes}-byte safety limit.`
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  const chunks: string[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new McpClientError(
        502,
        "MCP_RESPONSE_TOO_LARGE",
        `MCP response exceeded the ${maxBytes}-byte safety limit.`
      );
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

/**
 * Extracts JSON-RPC messages from either `application/json` or `text/event-stream` (SSE).
 */
export function parseStreamableHttpJsonRpc(
  contentType: string,
  bodyText: string,
  expectedId: number | string | null
): Record<string, unknown> | null {
  const trimmed = bodyText.trim();
  if (!trimmed) return null;

  const isSse =
    contentType.toLowerCase().includes("text/event-stream") ||
    trimmed.startsWith("event:") ||
    trimmed.startsWith("data:");

  if (!isSse) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      if (expectedId !== null) {
        const match = parsed.find(
          (entry) =>
            entry &&
            typeof entry === "object" &&
            (entry as Record<string, unknown>).id === expectedId
        );
        if (match && typeof match === "object") return match as Record<string, unknown>;
      }
      const firstObj = parsed.find((entry) => entry && typeof entry === "object");
      return (firstObj as Record<string, unknown> | undefined) ?? null;
    }
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  }

  const messages: Record<string, unknown>[] = [];
  const events = trimmed.split(/\r?\n\r?\n/);
  for (const rawEvent of events) {
    const dataLines: string[] = [];
    for (const line of rawEvent.split(/\r?\n/)) {
      if (line.startsWith(":")) continue; // SSE comment / keepalive
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        messages.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed SSE keepalive/non-JSON frame
    }
  }

  if (messages.length === 0) {
    throw new McpClientError(
      502,
      "MCP_INVALID_SSE_RESPONSE",
      "MCP server returned an event stream with no readable JSON-RPC message."
    );
  }
  if (expectedId !== null) {
    const matched = messages.find((m) => m.id === expectedId);
    if (matched) return matched;
  }
  return messages[messages.length - 1] ?? null;
}

export class StreamableHttpMcpClient {
  private readonly endpointUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly redact: (value: string) => string;
  private readonly protocolVersion: string;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private readonly bearerToken: string;
  private nextRequestId = 1;
  private session: McpSessionState = {
    sessionId: null,
    protocolVersion: null,
    initialized: false,
  };

  constructor(options: McpClientOptions) {
    const validated = validatePinnedHttpsMcpEndpoint(
      options.endpointUrl,
      options.allowedHost,
      options.allowedPath
    );
    if (!validated.ok) {
      throw new McpClientError(400, "MCP_INVALID_ENDPOINT", validated.error);
    }
    this.endpointUrl = validated.url;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MCP_MAX_RESPONSE_BYTES;
    this.redact = options.redact ?? ((v: string) => v);
    this.protocolVersion = options.protocolVersion ?? MCP_DEFAULT_PROTOCOL_VERSION;
    this.clientName = options.clientName ?? "aci-backend";
    this.clientVersion = options.clientVersion ?? "1.0.0";
    this.bearerToken = options.bearerToken?.trim() ?? "";
  }

  getSessionState(): McpSessionState {
    return { ...this.session };
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    if (this.session.sessionId) {
      headers["Mcp-Session-Id"] = this.session.sessionId;
    }
    if (this.session.protocolVersion) {
      headers["MCP-Protocol-Version"] = this.session.protocolVersion;
    }
    if (extra) {
      Object.assign(headers, extra);
    }
    return headers;
  }

  private classifyHttpError(status: number, bodyText: string, retryAfterHeader: string | null): McpClientError {
    const retryAfterSeconds = parseRetryAfterSeconds(retryAfterHeader);
    const snippet = this.redact(bodyText.slice(0, 240)).trim();

    if (status === 401) {
      return new McpClientError(
        401,
        "MCP_UNAUTHORIZED",
        "MCP server rejected the configured API key (401 Unauthorized). Verify the key and that it has not been revoked.",
        { upstreamDetails: snippet }
      );
    }
    if (status === 403) {
      return new McpClientError(
        403,
        "MCP_FORBIDDEN",
        "MCP API key lacks the required permission scope for this operation (403 Forbidden).",
        { upstreamDetails: snippet }
      );
    }
    if (status === 404 && this.session.sessionId) {
      // Per MCP Streamable HTTP spec, 404 with session ID means session expired.
      this.session.sessionId = null;
      this.session.initialized = false;
      return new McpClientError(
        409,
        "MCP_SESSION_EXPIRED",
        "MCP session expired on the server. Re-initialize and retry."
      );
    }
    if (status === 429) {
      return new McpClientError(
        429,
        "MCP_RATE_LIMITED",
        retryAfterSeconds !== undefined
          ? `MCP server rate limit reached. Retry after ${retryAfterSeconds}s.`
          : "MCP server rate limit reached. Please retry shortly.",
        { retryAfterSeconds, upstreamDetails: snippet }
      );
    }
    if (status >= 500) {
      return new McpClientError(
        502,
        "MCP_UPSTREAM_UNAVAILABLE",
        `MCP server returned upstream error HTTP ${status}.`,
        { retryAfterSeconds, upstreamDetails: snippet }
      );
    }
    return new McpClientError(
      status >= 400 && status < 500 ? status : 502,
      "MCP_HTTP_ERROR",
      snippet ? `MCP server returned HTTP ${status}: ${snippet}` : `MCP server returned HTTP ${status}.`,
      { upstreamDetails: snippet }
    );
  }

  private async postJsonRpc(
    payload: Record<string, unknown>,
    options: {
      expectResponse: boolean;
      retrySafe: boolean;
      idempotencyKey?: string;
    }
  ): Promise<Record<string, unknown> | null> {
    const requestId = options.expectResponse ? (payload.id as number | string | null) : null;
    const maxAttempts = options.retrySafe ? MCP_MAX_ATTEMPTS : 1;
    const extraHeaders: Record<string, string> = {};
    if (options.idempotencyKey) {
      extraHeaders["Idempotency-Key"] = options.idempotencyKey;
    }

    let lastError: McpClientError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(this.endpointUrl, {
          method: "POST",
          headers: this.buildHeaders(extraHeaders),
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const serverSessionId = response.headers.get("mcp-session-id") ?? response.headers.get("Mcp-Session-Id");
        if (serverSessionId && serverSessionId.trim()) {
          this.session.sessionId = serverSessionId.trim();
        }

        if (!response.ok) {
          const errorBody = await readBoundedText(response, 16_384).catch(() => "");
          const err = this.classifyHttpError(
            response.status,
            errorBody,
            response.headers.get("retry-after")
          );
          const retryable = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504;
          if (retryable && attempt < maxAttempts) {
            lastError = err;
            const waitMs = Math.min(
              MCP_MAX_RETRY_DELAY_MS,
              (err.options?.retryAfterSeconds ?? 1) * 300
            );
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            continue;
          }
          throw err;
        }

        if (!options.expectResponse || response.status === 202 || response.status === 204) {
          return null;
        }

        const rawText = await readBoundedText(response, this.maxResponseBytes);
        const contentType = response.headers.get("content-type") ?? "";
        let rpcMessage: Record<string, unknown> | null;
        try {
          rpcMessage = parseStreamableHttpJsonRpc(contentType, rawText, requestId);
        } catch (parseErr) {
          if (parseErr instanceof McpClientError) throw parseErr;
          throw new McpClientError(
            502,
            "MCP_INVALID_JSON",
            "MCP server returned an unreadable JSON-RPC response."
          );
        }

        if (!rpcMessage) {
          throw new McpClientError(
            502,
            "MCP_EMPTY_RESPONSE",
            "MCP server returned an empty JSON-RPC response."
          );
        }

        if (rpcMessage.error && typeof rpcMessage.error === "object") {
          const errObj = rpcMessage.error as Record<string, unknown>;
          const rpcCode = typeof errObj.code === "number" ? errObj.code : undefined;
          const rawMessage =
            typeof errObj.message === "string" ? errObj.message : "MCP tool call failed.";
          const safeMessage = this.redact(rawMessage);
          const statusCode =
            rpcCode === -32602 || rpcCode === -32600
              ? 400
              : rpcCode === -32601
                ? 404
                : 502;
          throw new McpClientError(statusCode, "MCP_RPC_ERROR", safeMessage, { rpcCode });
        }

        return rpcMessage;
      } catch (err) {
        if (err instanceof McpClientError) {
          throw err;
        }
        const isAbort = err instanceof Error && err.name === "AbortError";
        const mapped = new McpClientError(
          isAbort ? 504 : 502,
          isAbort ? "MCP_TIMEOUT" : "MCP_NETWORK_ERROR",
          isAbort
            ? `MCP request timed out after ${this.timeoutMs}ms.`
            : `Failed to reach MCP server: ${this.redact(err instanceof Error ? err.message : "network error")}`
        );
        if (attempt < maxAttempts) {
          lastError = mapped;
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        throw mapped;
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    throw (
      lastError ??
      new McpClientError(502, "MCP_REQUEST_FAILED", "MCP request failed after retries.")
    );
  }

  async initialize(): Promise<McpInitializeResult> {
    const id = this.nextRequestId++;
    const response = await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        id,
        method: "initialize",
        params: {
          protocolVersion: this.protocolVersion,
          capabilities: {},
          clientInfo: {
            name: this.clientName,
            version: this.clientVersion,
          },
        },
      },
      { expectResponse: true, retrySafe: true }
    );

    const result = (response?.result ?? {}) as Record<string, unknown>;
    const negotiatedVersion =
      typeof result.protocolVersion === "string" && result.protocolVersion.trim()
        ? result.protocolVersion.trim()
        : this.protocolVersion;

    this.session.protocolVersion = negotiatedVersion;
    this.session.serverInfo =
      result.serverInfo && typeof result.serverInfo === "object"
        ? (result.serverInfo as { name?: string; version?: string })
        : undefined;
    this.session.capabilities =
      result.capabilities && typeof result.capabilities === "object"
        ? (result.capabilities as Record<string, unknown>)
        : undefined;
    this.session.instructions =
      typeof result.instructions === "string"
        ? this.redact(result.instructions)
        : undefined;
    this.session.initialized = true;

    // Best-effort MCP handshake completion notification.
    await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: {},
      },
      { expectResponse: false, retrySafe: true }
    ).catch(() => undefined);

    return {
      protocolVersion: negotiatedVersion,
      serverInfo: this.session.serverInfo,
      capabilities: this.session.capabilities,
      instructions: this.session.instructions,
    };
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    if (!this.session.initialized) {
      await this.initialize();
    }
    const collected: McpToolDescriptor[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < MCP_MAX_TOOL_PAGES; page++) {
      const id = this.nextRequestId++;
      const params: Record<string, unknown> = cursor ? { cursor } : {};
      const response = await this.postJsonRpc(
        {
          jsonrpc: "2.0",
          id,
          method: "tools/list",
          params,
        },
        { expectResponse: true, retrySafe: true }
      );
      const result = (response?.result ?? {}) as Record<string, unknown>;
      const rawTools = Array.isArray(result.tools) ? result.tools : [];
      for (const entry of rawTools) {
        if (!entry || typeof entry !== "object") continue;
        const tool = entry as Record<string, unknown>;
        if (typeof tool.name !== "string" || !tool.name.trim()) continue;
        collected.push({
          name: tool.name.trim(),
          description: typeof tool.description === "string" ? this.redact(tool.description) : undefined,
          inputSchema:
            tool.inputSchema && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema)
              ? (tool.inputSchema as Record<string, unknown>)
              : undefined,
          annotations:
            tool.annotations && typeof tool.annotations === "object" && !Array.isArray(tool.annotations)
              ? (tool.annotations as Record<string, unknown>)
              : undefined,
        });
      }
      const nextCursor =
        typeof result.nextCursor === "string" && result.nextCursor.trim()
          ? result.nextCursor.trim()
          : undefined;
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }

    return collected;
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    options: {
      isReadOnly: boolean;
      idempotencyKey?: string;
    }
  ): Promise<McpCallToolResult> {
    if (!this.session.initialized) {
      await this.initialize();
    }
    const id = this.nextRequestId++;
    const retrySafe = options.isReadOnly || Boolean(options.idempotencyKey);
    const response = await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: args,
        },
      },
      {
        expectResponse: true,
        retrySafe,
        idempotencyKey: options.idempotencyKey,
      }
    );

    const result = (response?.result ?? {}) as Record<string, unknown>;
    const content = Array.isArray(result.content)
      ? result.content.filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
      : [];

    return {
      content,
      structuredContent: result.structuredContent,
      isError: result.isError === true,
      raw: result,
    };
  }
}
