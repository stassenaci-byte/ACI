/**
 * Safe, read-only (GET-only) Microworker.app API v1 connector.
 *
 * Security invariants:
 * - API key (`MICROWORKER_API_KEY`) is read strictly server-side from Cloudflare Worker secrets.
 * - Base URL is pinned to HTTPS `https://microworker.app/api/v1` (blocks custom hosts / SSRF).
 * - Only explicitly allowlisted GET endpoints (`me`, `wallet`, `tasks`, `submissions`, `usage`)
 *   and allowlisted query parameters may be called.
 * - All mutating, funding, deposit, campaign-creation, and review-write actions are disabled.
 * - Upstream errors, timeouts, and retry-after responses are classified cleanly with secret redaction.
 */
import { sanitizeSecretText } from "../ai/improvement-safety.js";
import type { Env } from "../env.js";

export const MICROWORKER_CANONICAL_BASE_URL = "https://microworker.app/api/v1";
export const MICROWORKER_WEB_URL = "https://microworker.app/";
export const MICROWORKER_REQUEST_TIMEOUT_MS = 10_000;
const MICROWORKER_MAX_ATTEMPTS = 2;
const MICROWORKER_MAX_RETRY_DELAY_MS = 1_500;
const MICROWORKER_MAX_RESPONSE_BYTES = 1_000_000;

export const ALLOWED_MICROWORKER_ENDPOINTS = [
  "me",
  "wallet",
  "tasks",
  "submissions",
  "usage",
] as const;

export type MicroworkerEndpoint = (typeof ALLOWED_MICROWORKER_ENDPOINTS)[number];

const ALLOWED_ENDPOINT_SET = new Set<string>(ALLOWED_MICROWORKER_ENDPOINTS);

export const VALID_TASK_STATUSES = new Set([
  "draft",
  "open",
  "paused",
  "completed",
  "cancelled",
  "expired",
]);

export const VALID_SUBMISSION_STATUSES = new Set([
  "claimed",
  "pending",
  "approved",
  "rejected",
  "auto_approved",
  "expired",
  "cancelled",
]);

export interface MicroworkerConfigStatus {
  configured: boolean;
  baseUrl: string;
  validBaseUrl: boolean;
  error: string | null;
}

export class MicroworkerConnectorError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "MicroworkerConnectorError";
  }
}

export function getMicroworkerApiKey(env: Env): string {
  return env.MICROWORKER_API_KEY?.trim() ?? "";
}

export function redactMicroworkerSecret(input: string, apiKey: string): string {
  let out = input;
  if (apiKey) {
    out = out.split(apiKey).join("[REDACTED]");
  }
  // Redact any Microworker-style key tokens echoed by upstream responses
  out = out.replace(/\bmwk_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_MW_KEY]");
  out = sanitizeSecretText(out, apiKey ? [apiKey] : []);
  return out;
}

export function resolveSafeMicroworkerBaseUrl(rawOverride?: string): {
  ok: true;
  baseUrl: string;
} | {
  ok: false;
  error: string;
} {
  const candidate = rawOverride?.trim() || MICROWORKER_CANONICAL_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Invalid MICROWORKER_API_BASE_URL format." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Microworker API base URL must use HTTPS." };
  }
  if (parsed.hostname.toLowerCase() !== "microworker.app") {
    return { ok: false, error: "Microworker API host must be microworker.app." };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "Microworker API must use the default HTTPS port." };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, error: "Microworker API base URL cannot contain credentials, query, or fragment." };
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (normalizedPath !== "/api/v1") {
    return { ok: false, error: "Microworker API base path must be /api/v1." };
  }
  return { ok: true, baseUrl: MICROWORKER_CANONICAL_BASE_URL };
}

export function inspectMicroworkerConfig(env: Env): MicroworkerConfigStatus {
  const apiKey = getMicroworkerApiKey(env);
  const baseCheck = resolveSafeMicroworkerBaseUrl(env.MICROWORKER_API_BASE_URL);
  if (!baseCheck.ok) {
    return {
      configured: false,
      baseUrl: MICROWORKER_CANONICAL_BASE_URL,
      validBaseUrl: false,
      error: baseCheck.error,
    };
  }
  if (!apiKey) {
    return {
      configured: false,
      baseUrl: baseCheck.baseUrl,
      validBaseUrl: true,
      error: "MICROWORKER_API_KEY secret is not configured on this Worker.",
    };
  }
  return {
    configured: true,
    baseUrl: baseCheck.baseUrl,
    validBaseUrl: true,
    error: null,
  };
}

export function assertAllowedMicroworkerEndpoint(endpoint: string): MicroworkerEndpoint {
  const cleaned = endpoint.trim().replace(/^\/+|\/+$/g, "");
  if (!ALLOWED_ENDPOINT_SET.has(cleaned)) {
    throw new MicroworkerConnectorError(
      403,
      "MICROWORKER_ENDPOINT_NOT_ALLOWED",
      `Endpoint "/${cleaned}" is not allowed. Only read-only GET endpoints (${ALLOWED_MICROWORKER_ENDPOINTS.join(", ")}) are permitted.`
    );
  }
  return cleaned as MicroworkerEndpoint;
}

export function validatePositiveIntParam(
  raw: string | null,
  name: string,
  min: number,
  max: number
): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new MicroworkerConnectorError(
      400,
      "INVALID_QUERY_PARAM",
      `Query parameter "${name}" must be an integer between ${min} and ${max}.`
    );
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new MicroworkerConnectorError(
      400,
      "INVALID_QUERY_PARAM",
      `Query parameter "${name}" must be between ${min} and ${max}.`
    );
  }
  return value;
}

export function validateTasksQuery(searchParams: URLSearchParams): URLSearchParams {
  const safe = new URLSearchParams();
  const status = searchParams.get("status")?.trim();
  if (status) {
    if (!VALID_TASK_STATUSES.has(status)) {
      throw new MicroworkerConnectorError(
        400,
        "INVALID_QUERY_PARAM",
        `Invalid tasks status "${status}". Allowed: ${Array.from(VALID_TASK_STATUSES).join(", ")}.`
      );
    }
    safe.set("status", status);
  }
  const page = validatePositiveIntParam(searchParams.get("page"), "page", 1, 1000);
  if (page !== undefined) safe.set("page", String(page));

  const pageSize = validatePositiveIntParam(searchParams.get("pageSize"), "pageSize", 5, 100);
  if (pageSize !== undefined) safe.set("pageSize", String(pageSize));
  return safe;
}

const ORDER_REF_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9._~=+:/-]{1,256}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/;

export function validateSubmissionsQuery(searchParams: URLSearchParams): URLSearchParams {
  const safe = new URLSearchParams();
  const status = searchParams.get("status")?.trim();
  if (status) {
    if (!VALID_SUBMISSION_STATUSES.has(status)) {
      throw new MicroworkerConnectorError(
        400,
        "INVALID_QUERY_PARAM",
        `Invalid submissions status "${status}". Allowed: ${Array.from(VALID_SUBMISSION_STATUSES).join(", ")}.`
      );
    }
    safe.set("status", status);
  }
  const taskId = validatePositiveIntParam(searchParams.get("task_id"), "task_id", 1, Number.MAX_SAFE_INTEGER);
  if (taskId !== undefined) safe.set("task_id", String(taskId));

  const sinceId = validatePositiveIntParam(searchParams.get("since_id"), "since_id", 0, Number.MAX_SAFE_INTEGER);
  if (sinceId !== undefined) safe.set("since_id", String(sinceId));

  const limit = validatePositiveIntParam(searchParams.get("limit"), "limit", 1, 500);
  if (limit !== undefined) safe.set("limit", String(limit));

  const orderRef = searchParams.get("order_ref")?.trim();
  if (orderRef) {
    if (!ORDER_REF_PATTERN.test(orderRef)) {
      throw new MicroworkerConnectorError(
        400,
        "INVALID_QUERY_PARAM",
        "Query parameter \"order_ref\" contains invalid characters."
      );
    }
    safe.set("order_ref", orderRef);
  }

  const updatedSince = searchParams.get("updated_since")?.trim();
  if (updatedSince) {
    if (!ISO_DATE_PATTERN.test(updatedSince) || Number.isNaN(Date.parse(updatedSince))) {
      throw new MicroworkerConnectorError(
        400,
        "INVALID_QUERY_PARAM",
        "Query parameter \"updated_since\" must be a valid ISO-8601 date/time."
      );
    }
    safe.set("updated_since", updatedSince);
  }

  const cursor = searchParams.get("cursor")?.trim();
  if (cursor) {
    if (!CURSOR_PATTERN.test(cursor)) {
      throw new MicroworkerConnectorError(
        400,
        "INVALID_QUERY_PARAM",
        "Query parameter \"cursor\" is invalid."
      );
    }
    safe.set("cursor", cursor);
  }

  return safe;
}

function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, 300);
  return undefined;
}

function shouldRetryStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function extractSafeUpstreamMessage(rawText: string, apiKey: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(rawText) as { error?: unknown; message?: unknown };
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      detail = parsed.message;
    } else if (typeof parsed.error === "string" && parsed.error.trim()) {
      detail = parsed.error;
    }
  } catch {
    detail = rawText;
  }
  return redactMicroworkerSecret(detail, apiKey).replace(/\s+/g, " ").trim().slice(0, 180);
}

function classifyUpstreamFailure(status: number, rawText: string, headers: Headers, apiKey: string): MicroworkerConnectorError {
  const detail = extractSafeUpstreamMessage(rawText, apiKey);
  const suffix = detail ? ` (${detail})` : "";
  const retryAfter = parseRetryAfterSeconds(headers);

  if (status === 401) {
    return new MicroworkerConnectorError(
      401,
      "MICROWORKER_UNAUTHORIZED",
      "Microworker rejected the Worker's MICROWORKER_API_KEY. Verify the key in the Microworker developer dashboard and rotate the Cloudflare secret."
    );
  }
  if (status === 403) {
    return new MicroworkerConnectorError(
      403,
      "MICROWORKER_FORBIDDEN",
      `Microworker denied access to this read endpoint${suffix}. Check API key scopes or account status.`
    );
  }
  if (status === 404) {
    return new MicroworkerConnectorError(
      404,
      "MICROWORKER_UPSTREAM_NOT_FOUND",
      `Microworker returned 404 for this endpoint${suffix}.`
    );
  }
  if (status === 429) {
    return new MicroworkerConnectorError(
      429,
      "MICROWORKER_RATE_LIMITED",
      `Microworker rate limit reached${retryAfter ? ` — retry after ${retryAfter}s` : ""}.`,
      retryAfter
    );
  }
  if (status >= 500) {
    return new MicroworkerConnectorError(
      502,
      "MICROWORKER_UPSTREAM_ERROR",
      `Microworker API is temporarily unavailable (HTTP ${status})${suffix}.`
    );
  }
  return new MicroworkerConnectorError(
    502,
    "MICROWORKER_UPSTREAM_ERROR",
    `Microworker API returned HTTP ${status}${suffix}.`
  );
}

/**
 * Recursively strips any accidental echo of the raw secret key or `mwk_` tokens
 * from string fields inside upstream JSON payloads while leaving safe metadata
 * such as the short masked `prefix` (e.g. `mwk_Ab12Cd34` -> kept only if <= 14 chars).
 */
export function sanitizeUpstreamPayload(value: unknown, apiKey: string): unknown {
  if (typeof value === "string") {
    if (apiKey && value.includes(apiKey)) {
      return value.split(apiKey).join("[REDACTED]");
    }
    // Redact long tokens; keep short display prefixes like "mwk_Ab12Cd34" (<= 14 chars)
    return value.replace(/\bmwk_[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_MW_KEY]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUpstreamPayload(item, apiKey));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (lower === "api_key" || lower === "apikey" || lower === "secret" || lower === "verify_secret") {
        continue;
      }
      out[k] = sanitizeUpstreamPayload(v, apiKey);
    }
    return out;
  }
  return value;
}

export interface MicroworkerFetchResult {
  endpoint: MicroworkerEndpoint;
  data: unknown;
  syncedAt: number;
  attempts: number;
}

export async function fetchMicroworkerGet(
  env: Env,
  endpoint: string,
  options: {
    searchParams?: URLSearchParams;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxAttempts?: number;
    sleepImpl?: (ms: number) => Promise<void>;
  } = {}
): Promise<MicroworkerFetchResult> {
  const safeEndpoint = assertAllowedMicroworkerEndpoint(endpoint);
  const config = inspectMicroworkerConfig(env);
  if (!config.validBaseUrl) {
    throw new MicroworkerConnectorError(500, "MICROWORKER_INVALID_CONFIG", config.error ?? "Invalid Microworker config.");
  }
  if (!config.configured) {
    throw new MicroworkerConnectorError(
      503,
      "MICROWORKER_NOT_CONFIGURED",
      "MICROWORKER_API_KEY secret is not configured on this Worker. Set it via `wrangler secret put MICROWORKER_API_KEY`."
    );
  }

  const apiKey = getMicroworkerApiKey(env);
  const url = new URL(`${config.baseUrl}/${safeEndpoint}`);
  if (options.searchParams) {
    url.search = options.searchParams.toString();
  }
  // Defense-in-depth: re-verify final URL stays strictly on https://microworker.app/api/v1/{endpoint}
  if (
    url.protocol !== "https:" ||
    url.hostname !== "microworker.app" ||
    url.pathname !== `/api/v1/${safeEndpoint}`
  ) {
    throw new MicroworkerConnectorError(
      403,
      "MICROWORKER_ENDPOINT_NOT_ALLOWED",
      "Blocked disallowed Microworker request target."
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? MICROWORKER_REQUEST_TIMEOUT_MS;
  const maxAttempts = Math.min(3, Math.max(1, options.maxAttempts ?? MICROWORKER_MAX_ATTEMPTS));
  const sleepFn = options.sleepImpl ?? sleep;

  let lastError: MicroworkerConnectorError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "User-Agent": "ACI-Microworker-SafeConnector/1.0",
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        const rawText = await response.text().catch(() => "");
        const classified = classifyUpstreamFailure(response.status, rawText, response.headers, apiKey);
        if (attempt < maxAttempts && shouldRetryStatus(response.status)) {
          lastError = classified;
          const waitMs = classified.retryAfterSeconds
            ? Math.min(classified.retryAfterSeconds * 1000, MICROWORKER_MAX_RETRY_DELAY_MS)
            : 250 * attempt;
          await sleepFn(waitMs);
          continue;
        }
        throw classified;
      }

      const rawText = await response.text();
      if (rawText.length > MICROWORKER_MAX_RESPONSE_BYTES) {
        throw new MicroworkerConnectorError(
          502,
          "MICROWORKER_RESPONSE_TOO_LARGE",
          "Microworker returned an unexpectedly large response payload."
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new MicroworkerConnectorError(
          502,
          "MICROWORKER_INVALID_JSON",
          "Microworker returned invalid JSON."
        );
      }

      return {
        endpoint: safeEndpoint,
        data: sanitizeUpstreamPayload(parsed, apiKey),
        syncedAt: Date.now(),
        attempts: attempt,
      };
    } catch (err) {
      if (err instanceof MicroworkerConnectorError) {
        throw err;
      }
      const isAbort = err instanceof Error && err.name === "AbortError";
      const safeErrMsg = redactMicroworkerSecret(err instanceof Error ? err.message : String(err), apiKey)
        .replace(/\s+/g, " ")
        .slice(0, 160);
      lastError = new MicroworkerConnectorError(
        isAbort ? 504 : 502,
        isAbort ? "MICROWORKER_TIMEOUT" : "MICROWORKER_NETWORK_ERROR",
        isAbort
          ? `Microworker API request timed out after ${Math.round(timeoutMs / 1000)}s.`
          : `Could not reach Microworker API (${safeErrMsg || "network error"}).`
      );
      if (attempt < maxAttempts) {
        await sleepFn(250 * attempt);
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new MicroworkerConnectorError(502, "MICROWORKER_UPSTREAM_ERROR", "Microworker request failed.");
}

export const MICROWORKER_PLATFORM_CAPABILITIES = {
  api_base_url: MICROWORKER_CANONICAL_BASE_URL,
  worker_web_url: MICROWORKER_WEB_URL,
  api_orientation: "employer_read_only",
  read_only_enforced: true,
  financial_operations_disabled: true,
  allowed_get_endpoints: ALLOWED_MICROWORKER_ENDPOINTS.map((e) => `/v1/microworker/${e}`),
  automated_capabilities: [
    "Check API key connection, scopes, and rate limits (/me)",
    "Read account wallet balance and ledger entries returned by API (/wallet)",
    "List tasks posted by this account with effort/risk intelligence (/tasks)",
    "Track submissions and approval rates on posted tasks (/submissions)",
    "Monitor API usage, errors, and hourly write counters (/usage)",
    "Analyze pasted worker task listings, flag risks, and prepare reviewable proof drafts",
  ],
  manual_worker_actions_required: [
    "Browse available worker tasks on https://microworker.app/ in a browser",
    "Claim/accept tasks inside your logged-in Microworker browser session",
    "Capture real screenshots, videos, or required proof directly",
    "Review and personally submit proofs on microworker.app",
    "All withdrawals, deposits, funding, and campaign actions stay disabled in ACI",
  ],
  worker_marketplace_api_supported: false,
} as const;
