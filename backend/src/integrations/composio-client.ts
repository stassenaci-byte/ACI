import { DEFAULT_COMPOSIO_API_BASE_URL, type Env, inspectComposioConfig } from "../env.js";

export type ComposioErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_BASE_URL"
  | "INVALID_CALLBACK_URL"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "HTTP_ERROR"
  | "MALFORMED_RESPONSE"
  | "NETWORK_ERROR";

export class ComposioClientError extends Error {
  readonly code: ComposioErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: ComposioErrorCode, message: string, status = 502, retryable = false) {
    super(message);
    this.name = "ComposioClientError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ComposioToolkitItem {
  slug: string;
  name: string;
  description: string;
  logoUrl: string | null;
  categories: string[];
  authSchemes: string[];
  version: string | null;
  isDeprecated: boolean;
  noAuth: boolean;
  toolsCount: number | null;
  rawMetadata: Record<string, unknown>;
}

export interface ComposioToolItem {
  slug: string;
  toolkitSlug: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown> | null;
  authRequired: boolean;
  isDeprecated: boolean;
  version: string | null;
  tags: string[];
  rawMetadata: Record<string, unknown>;
}

export interface ComposioAuthConfigItem {
  id: string;
  toolkitSlug: string;
  name: string;
  authScheme: string | null;
  isComposioManaged: boolean;
  status: string | null;
}

export interface ComposioConnectedAccountItem {
  id: string;
  toolkitSlug: string;
  userId: string | null;
  authConfigId: string | null;
  status: string;
  authScheme: string | null;
  redirectUrl: string | null;
  scopes: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ComposioPage<T> {
  items: T[];
  nextCursor: string | null;
  totalItems: number | null;
  currentPage: number | null;
}

export interface ComposioExecuteResult {
  successful: boolean;
  data: unknown;
  error: string | null;
  logId: string | null;
}

export type FetchLike = typeof fetch;

export interface ComposioClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: FetchLike;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 2_000;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

const PRIVATE_HOST_PATTERNS: ReadonlyArray<RegExp> = [
  /^localhost$/i,
  /\.local$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
];

const TOKEN_LEAK_PATTERN =
  /(?:x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\s*[:=]\s*["']?([^\s"',;}{]+)["']?/gi;

export function redactComposioSecret(text: string, apiKey?: string): string {
  let out = text;
  if (apiKey && apiKey.trim().length > 0) {
    out = out.split(apiKey.trim()).join("[REDACTED]");
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{12,}/gi, "Bearer [REDACTED]");
  out = out.replace(TOKEN_LEAK_PATTERN, (match, secretPart: string) => {
    if (!secretPart || secretPart === "[REDACTED]") return match;
    return match.replace(secretPart, "[REDACTED]");
  });
  return out;
}

export function validateSafeHttpsUrl(rawUrl: string, errorCode: ComposioErrorCode = "INVALID_BASE_URL"): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ComposioClientError(errorCode, `Invalid URL: ${rawUrl}`, 400, false);
  }
  if (parsed.protocol !== "https:") {
    throw new ComposioClientError(errorCode, "Composio URLs must use HTTPS.", 400, false);
  }
  if (parsed.username || parsed.password) {
    throw new ComposioClientError(errorCode, "URLs must not embed credentials.", 400, false);
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || PRIVATE_HOST_PATTERNS.some((p) => p.test(hostname))) {
    throw new ComposioClientError(errorCode, "Disallowed private or loopback host.", 400, false);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim().length > 0) {
      out.push(entry.trim());
    } else {
      const rec = asRecord(entry);
      const named = rec ? (asString(rec.slug) ?? asString(rec.name) ?? asString(rec.id)) : null;
      if (named) out.push(named);
    }
  }
  return Array.from(new Set(out));
}

function extractPageEnvelope(payload: unknown): {
  rawItems: unknown[];
  nextCursor: string | null;
  totalItems: number | null;
  currentPage: number | null;
} {
  if (Array.isArray(payload)) {
    return { rawItems: payload, nextCursor: null, totalItems: payload.length, currentPage: 1 };
  }
  const rec = asRecord(payload);
  if (!rec) {
    throw new ComposioClientError(
      "MALFORMED_RESPONSE",
      "Composio API returned an unexpected non-object payload.",
      502,
      false
    );
  }

  let rawItems: unknown[] | null = null;
  if (Array.isArray(rec.items)) {
    rawItems = rec.items;
  } else if (Array.isArray(rec.data)) {
    rawItems = rec.data;
  } else if (Array.isArray(rec.results)) {
    rawItems = rec.results;
  } else if (Array.isArray(rec.toolkits)) {
    rawItems = rec.toolkits;
  } else if (Array.isArray(rec.tools)) {
    rawItems = rec.tools;
  } else if (Array.isArray(rec.connected_accounts)) {
    rawItems = rec.connected_accounts;
  } else if (Array.isArray(rec.auth_configs)) {
    rawItems = rec.auth_configs;
  }

  if (!rawItems) {
    throw new ComposioClientError(
      "MALFORMED_RESPONSE",
      "Composio API response is missing an items/data array.",
      502,
      false
    );
  }

  const nextCursor =
    asString(rec.next_cursor) ??
    asString(rec.nextCursor) ??
    (asRecord(rec.pagination) ? asString(asRecord(rec.pagination)?.next_cursor) : null);
  const totalItems =
    asNumber(rec.total_items) ??
    asNumber(rec.totalItems) ??
    asNumber(rec.total) ??
    (asRecord(rec.pagination) ? asNumber(asRecord(rec.pagination)?.total_items) : null);
  const currentPage =
    asNumber(rec.current_page) ??
    asNumber(rec.currentPage) ??
    (asRecord(rec.pagination) ? asNumber(asRecord(rec.pagination)?.current_page) : null);

  return { rawItems, nextCursor, totalItems, currentPage };
}

function normalizeToolkit(raw: unknown): ComposioToolkitItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const slug = asString(rec.slug) ?? asString(rec.key) ?? asString(rec.app_key);
  if (!slug) return null;
  const meta = asRecord(rec.meta) ?? {};
  const name = asString(rec.name) ?? asString(meta.name) ?? slug;
  const description = asString(meta.description) ?? asString(rec.description) ?? "";
  const logoUrl = asString(meta.logo) ?? asString(rec.logo) ?? asString(rec.logo_url);
  const categories = asStringArray(meta.categories ?? rec.categories);
  const authSchemes = asStringArray(rec.auth_schemes ?? rec.authSchemes ?? rec.managed_auth_schemes);
  const version = asString(rec.version) ?? asString(meta.version);
  const isDeprecated = asBoolean(rec.deprecated) || asBoolean(rec.is_deprecated) || asBoolean(meta.is_deprecated);
  const noAuth = asBoolean(rec.no_auth) || asBoolean(rec.noAuth);
  const toolsCount = asNumber(meta.tools_count) ?? asNumber(rec.tools_count) ?? asNumber(rec.actions_count);

  const safeMeta: Record<string, unknown> = {
    app_url: asString(meta.app_url) ?? asString(rec.app_url),
    triggers_count: asNumber(meta.triggers_count) ?? asNumber(rec.triggers_count),
    managed_auth_schemes: asStringArray(rec.managed_auth_schemes),
    composio_managed_auth_schemes: asStringArray(rec.composio_managed_auth_schemes),
  };

  return {
    slug: slug.toLowerCase(),
    name,
    description,
    logoUrl,
    categories,
    authSchemes,
    version,
    isDeprecated,
    noAuth,
    toolsCount: toolsCount !== null ? Math.max(0, Math.floor(toolsCount)) : null,
    rawMetadata: safeMeta,
  };
}

function normalizeTool(raw: unknown): ComposioToolItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const slug = asString(rec.slug) ?? asString(rec.name_slug) ?? asString(rec.key);
  if (!slug) return null;
  const toolkitObj = asRecord(rec.toolkit);
  const derivedToolkit =
    asString(toolkitObj?.slug) ??
    asString(rec.toolkit_slug) ??
    asString(rec.toolkitSlug) ??
    asString(rec.app_name) ??
    asString(rec.appName) ??
    slug.split("_")[0];
  if (!derivedToolkit) return null;

  const inputSchema =
    asRecord(rec.input_parameters) ??
    asRecord(rec.inputParameters) ??
    asRecord(rec.input_schema) ??
    asRecord(rec.parameters) ??
    {};
  const outputSchema =
    asRecord(rec.output_parameters) ??
    asRecord(rec.outputParameters) ??
    asRecord(rec.output_schema) ??
    asRecord(rec.response_schema) ??
    null;

  const tags = asStringArray(rec.tags);
  const noAuth = asBoolean(rec.no_auth) || asBoolean(rec.noAuth);
  const authRequired = typeof rec.auth_required === "boolean" ? rec.auth_required : !noAuth;

  return {
    slug: slug.toUpperCase(),
    toolkitSlug: derivedToolkit.toLowerCase(),
    name: asString(rec.name) ?? asString(rec.display_name) ?? slug,
    description: asString(rec.description) ?? "",
    inputSchema,
    outputSchema,
    authRequired,
    isDeprecated: asBoolean(rec.deprecated) || asBoolean(rec.is_deprecated),
    version: asString(rec.version),
    tags,
    rawMetadata: {
      scopes: asStringArray(rec.scopes),
      available_versions: asStringArray(rec.available_versions),
    },
  };
}

function normalizeAuthConfig(raw: unknown): ComposioAuthConfigItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id) ?? asString(rec.auth_config_id);
  const toolkitObj = asRecord(rec.toolkit);
  const toolkitSlug = asString(toolkitObj?.slug) ?? asString(rec.toolkit_slug) ?? asString(rec.toolkitSlug);
  if (!id || !toolkitSlug) return null;
  return {
    id,
    toolkitSlug: toolkitSlug.toLowerCase(),
    name: asString(rec.name) ?? toolkitSlug,
    authScheme: asString(rec.auth_scheme) ?? asString(rec.authScheme),
    isComposioManaged: asBoolean(rec.is_composio_managed) || asBoolean(rec.isComposioManaged),
    status: asString(rec.status),
  };
}

function normalizeConnectedAccount(raw: unknown): ComposioConnectedAccountItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id) ?? asString(rec.connected_account_id) ?? asString(rec.nanoid);
  if (!id) return null;
  const toolkitObj = asRecord(rec.toolkit);
  const toolkitSlug =
    asString(toolkitObj?.slug) ?? asString(rec.toolkit_slug) ?? asString(rec.toolkitSlug) ?? "unknown";
  const authConfigObj = asRecord(rec.auth_config);
  const stateObj = asRecord(rec.state);
  const authScheme =
    asString(rec.auth_scheme) ??
    asString(stateObj?.authScheme) ??
    asString(authConfigObj?.auth_scheme) ??
    null;

  return {
    id,
    toolkitSlug: toolkitSlug.toLowerCase(),
    userId: asString(rec.user_id) ?? asString(rec.userId) ?? asString(rec.entity_id),
    authConfigId: asString(authConfigObj?.id) ?? asString(rec.auth_config_id),
    status: (asString(rec.status) ?? "UNKNOWN").toUpperCase(),
    authScheme,
    redirectUrl: asString(rec.redirect_url) ?? asString(rec.redirectUrl) ?? asString(stateObj?.redirectUrl),
    scopes: asStringArray(rec.scopes ?? stateObj?.scopes),
    createdAt: asString(rec.created_at) ?? asString(rec.createdAt),
    updatedAt: asString(rec.updated_at) ?? asString(rec.updatedAt),
  };
}

function parseRetryAfterMs(headerValue: string | null, attempt: number): number {
  if (headerValue) {
    const seconds = Number.parseFloat(headerValue);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.round(seconds * 1000));
    }
  }
  return Math.min(MAX_RETRY_DELAY_MS, 250 * Math.pow(2, attempt));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ComposioClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: ComposioClientOptions) {
    const apiKey = options.apiKey?.trim() ?? "";
    if (!apiKey) {
      throw new ComposioClientError(
        "NOT_CONFIGURED",
        "COMPOSIO_API_KEY is not configured on this Worker.",
        503,
        false
      );
    }
    this.apiKey = apiKey;
    const rawBase = options.baseUrl?.trim() || DEFAULT_COMPOSIO_API_BASE_URL;
    this.baseUrl = validateSafeHttpsUrl(rawBase, "INVALID_BASE_URL");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = Math.min(3, Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES));
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  static fromEnv(env: Env, options?: Omit<ComposioClientOptions, "apiKey" | "baseUrl">): ComposioClient {
    const config = inspectComposioConfig(env);
    return new ComposioClient({
      apiKey: env.COMPOSIO_API_KEY,
      baseUrl: config.baseUrl,
      timeoutMs: options?.timeoutMs,
      maxRetries: options?.maxRetries,
      fetchImpl: options?.fetchImpl,
    });
  }

  private async requestJson(
    method: "GET" | "POST" | "DELETE",
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
    body?: Record<string, unknown>,
    retrySafe = method === "GET"
  ): Promise<unknown> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && String(value).length > 0) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const attempts = retrySafe ? this.maxRetries + 1 : 1;
    let lastError: ComposioClientError | null = null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = {
          "x-api-key": this.apiKey,
          Accept: "application/json",
        };
        if (body !== undefined) {
          headers["Content-Type"] = "application/json";
        }
        const response = await this.fetchImpl(url.toString(), {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        const rawText = await response.text();
        if (!response.ok) {
          const safeText = redactComposioSecret(rawText.slice(0, 400), this.apiKey);
          const errorCode: ComposioErrorCode =
            response.status === 401
              ? "UNAUTHORIZED"
              : response.status === 403
                ? "FORBIDDEN"
                : response.status === 404
                  ? "NOT_FOUND"
                  : response.status === 429
                    ? "RATE_LIMITED"
                    : "HTTP_ERROR";
          const retryable = RETRYABLE_STATUSES.has(response.status);
          lastError = new ComposioClientError(
            errorCode,
            `Composio API HTTP ${response.status}: ${safeText || response.statusText}`,
            response.status,
            retryable
          );
          if (retrySafe && retryable && attempt + 1 < attempts) {
            await sleep(parseRetryAfterMs(response.headers.get("retry-after"), attempt));
            continue;
          }
          throw lastError;
        }

        if (!rawText.trim()) {
          return {};
        }

        try {
          return JSON.parse(rawText) as unknown;
        } catch {
          throw new ComposioClientError(
            "MALFORMED_RESPONSE",
            "Composio API returned invalid JSON.",
            502,
            false
          );
        }
      } catch (err) {
        if (err instanceof ComposioClientError) {
          if (retrySafe && err.retryable && attempt + 1 < attempts) {
            await sleep(parseRetryAfterMs(null, attempt));
            continue;
          }
          throw err;
        }
        const isAbort = err instanceof Error && err.name === "AbortError";
        const message = redactComposioSecret(
          err instanceof Error ? err.message : String(err),
          this.apiKey
        );
        lastError = new ComposioClientError(
          isAbort ? "TIMEOUT" : "NETWORK_ERROR",
          isAbort ? `Composio request timed out after ${this.timeoutMs}ms.` : `Composio network error: ${message}`,
          isAbort ? 504 : 502,
          true
        );
        if (retrySafe && attempt + 1 < attempts) {
          await sleep(parseRetryAfterMs(null, attempt));
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    throw lastError ?? new ComposioClientError("NETWORK_ERROR", "Composio request failed.", 502, false);
  }

  async listToolkits(params?: {
    cursor?: string | null;
    limit?: number;
    search?: string;
    category?: string;
  }): Promise<ComposioPage<ComposioToolkitItem>> {
    const payload = await this.requestJson("GET", "/toolkits", {
      cursor: params?.cursor ?? undefined,
      limit: Math.min(100, Math.max(1, params?.limit ?? 50)),
      search: params?.search,
      category: params?.category,
    });
    const env = extractPageEnvelope(payload);
    const items = env.rawItems.map(normalizeToolkit).filter((item): item is ComposioToolkitItem => item !== null);
    return {
      items,
      nextCursor: env.nextCursor,
      totalItems: env.totalItems,
      currentPage: env.currentPage,
    };
  }

  async listTools(params?: {
    toolkitSlug?: string;
    search?: string;
    cursor?: string | null;
    limit?: number;
    tags?: string;
  }): Promise<ComposioPage<ComposioToolItem>> {
    const payload = await this.requestJson("GET", "/tools", {
      toolkit_slug: params?.toolkitSlug,
      search: params?.search,
      cursor: params?.cursor ?? undefined,
      limit: Math.min(100, Math.max(1, params?.limit ?? 50)),
      tags: params?.tags,
    });
    const env = extractPageEnvelope(payload);
    const items = env.rawItems.map(normalizeTool).filter((item): item is ComposioToolItem => item !== null);
    return {
      items,
      nextCursor: env.nextCursor,
      totalItems: env.totalItems,
      currentPage: env.currentPage,
    };
  }

  async getTool(toolSlug: string): Promise<ComposioToolItem> {
    const cleanSlug = encodeURIComponent(toolSlug.trim().toUpperCase());
    const payload = await this.requestJson("GET", `/tools/${cleanSlug}`);
    const normalized = normalizeTool(payload);
    if (!normalized) {
      throw new ComposioClientError(
        "MALFORMED_RESPONSE",
        `Composio tool response for '${toolSlug}' was malformed.`,
        502,
        false
      );
    }
    return normalized;
  }

  async listAuthConfigs(params?: {
    toolkitSlug?: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<ComposioPage<ComposioAuthConfigItem>> {
    const payload = await this.requestJson("GET", "/auth_configs", {
      toolkit_slug: params?.toolkitSlug,
      cursor: params?.cursor ?? undefined,
      limit: Math.min(100, Math.max(1, params?.limit ?? 50)),
    });
    const env = extractPageEnvelope(payload);
    const items = env.rawItems
      .map(normalizeAuthConfig)
      .filter((item): item is ComposioAuthConfigItem => item !== null);
    return {
      items,
      nextCursor: env.nextCursor,
      totalItems: env.totalItems,
      currentPage: env.currentPage,
    };
  }

  async listConnectedAccounts(params?: {
    userIds?: string[];
    toolkitSlugs?: string[];
    cursor?: string | null;
    limit?: number;
  }): Promise<ComposioPage<ComposioConnectedAccountItem>> {
    const payload = await this.requestJson("GET", "/connected_accounts", {
      user_ids: params?.userIds?.length ? params.userIds.join(",") : undefined,
      toolkit_slugs: params?.toolkitSlugs?.length ? params.toolkitSlugs.join(",") : undefined,
      cursor: params?.cursor ?? undefined,
      limit: Math.min(100, Math.max(1, params?.limit ?? 50)),
    });
    const env = extractPageEnvelope(payload);
    const items = env.rawItems
      .map(normalizeConnectedAccount)
      .filter((item): item is ComposioConnectedAccountItem => item !== null);
    return {
      items,
      nextCursor: env.nextCursor,
      totalItems: env.totalItems,
      currentPage: env.currentPage,
    };
  }

  async initiateConnectedAccount(params: {
    authConfigId: string;
    userId: string;
    callbackUrl?: string;
  }): Promise<ComposioConnectedAccountItem> {
    const body: Record<string, unknown> = {
      auth_config: { id: params.authConfigId },
      connection: { user_id: params.userId },
    };
    if (params.callbackUrl) {
      const safeCallback = validateSafeHttpsUrl(params.callbackUrl, "INVALID_CALLBACK_URL");
      (body.connection as Record<string, unknown>).callback_url = safeCallback;
    }
    const payload = await this.requestJson("POST", "/connected_accounts", undefined, body, false);
    const rec = asRecord(payload);
    const normalized = normalizeConnectedAccount(rec);
    if (!normalized) {
      throw new ComposioClientError(
        "MALFORMED_RESPONSE",
        "Composio initiate connected account returned an unexpected response.",
        502,
        false
      );
    }
    return normalized;
  }

  async executeTool(params: {
    toolSlug: string;
    connectedAccountId?: string | null;
    userId: string;
    arguments: Record<string, unknown>;
  }): Promise<ComposioExecuteResult> {
    const cleanSlug = encodeURIComponent(params.toolSlug.trim().toUpperCase());
    const body: Record<string, unknown> = {
      user_id: params.userId,
      arguments: params.arguments,
    };
    if (params.connectedAccountId) {
      body.connected_account_id = params.connectedAccountId;
    }
    const payload = await this.requestJson("POST", `/tools/execute/${cleanSlug}`, undefined, body, false);
    const rec = asRecord(payload);
    if (!rec) {
      return { successful: true, data: payload, error: null, logId: null };
    }
    const errorVal = asString(rec.error);
    const successful = typeof rec.successful === "boolean" ? rec.successful : errorVal === null;
    return {
      successful,
      data: rec.data !== undefined ? rec.data : rec,
      error: errorVal ? redactComposioSecret(errorVal, this.apiKey) : null,
      logId: asString(rec.log_id) ?? asString(rec.logId),
    };
  }
}
