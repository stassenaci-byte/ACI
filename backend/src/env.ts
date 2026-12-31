const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

function sanitizeModelName(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim();
  if (!trimmed || !MODEL_NAME_PATTERN.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export const DEFAULT_GEMINI_MODEL = sanitizeModelName("gemini-3.5-flash-lite", "gemini-3.5-flash-lite");
export const DEFAULT_OPENAI_MODEL = sanitizeModelName("gpt-4o-mini", "gpt-4o-mini");
export const DEFAULT_OPENAI_ALLOWED_MODELS: ReadonlyArray<string> = [
  "gpt-4o-mini",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "gpt-4o",
];

export interface Env {
  DB: D1Database;
  ORIGINAL_FILES?: R2Bucket;
  DERIVED_FILES?: R2Bucket;
  CREATIONS_BUCKET?: R2Bucket;

  // Non-secret config variables
  ACI_VERSION?: string;
  ACI_ENVIRONMENT?: string;
  GOOGLE_OAUTH_REDIRECT_URI?: string;
  GOOGLE_OAUTH_APP_MODE?: string;
  GOOGLE_OAUTH_VERIFICATION_STATUS?: string;
  GEMINI_MODEL?: string;
  GEMINI_ALLOWED_MODELS?: string;
  OPENAI_MODEL?: string;
  OPENAI_ALLOWED_MODELS?: string;
  OPENAI_ALLOW_PAID_USAGE?: string;
  OPENAI_DAILY_REQUEST_LIMIT?: string;
  OPENAI_DAILY_TOKEN_LIMIT?: string;
  OPENAI_DAILY_COST_LIMIT_USD?: string;
  OPENAI_MONTHLY_COST_LIMIT_USD?: string;
  GITHUB_REPO?: string;
  GITHUB_BASE_BRANCH?: string;
  GITHUB_KNOWLEDGE_BRANCH?: string;
  SELF_IMPROVEMENT_MAX_RETRIES?: string;
  SELF_IMPROVEMENT_MAX_CONCURRENCY?: string;
  ACI_SCHEDULER_BUDGET_MS?: string;
  ACI_SCHEDULER_MAX_MISSION_STEPS?: string;
  ACI_SCHEDULER_MAX_TASKS?: string;
  ACI_SCHEDULER_MAX_CONCURRENCY?: string;

  // Cloudflare Secrets (configured via `wrangler secret put`)
  TOKEN_ENCRYPTION_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ACI_BOOTSTRAP_SECRET?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GITHUB_TOKEN?: string; // Legacy name retained for existing deployments.
  ACI_GH_TOKEN?: string;
  MICROWORKER_API_KEY?: string;
  MICROWORKER_API_BASE_URL?: string;
  COMPOSIO_API_KEY?: string;
  COMPOSIO_API_BASE_URL?: string;
  COMPOSIO_DEFAULT_SYNC_MAX_PAGES?: string;

  // Optional secondary OpenAI-compatible endpoint (e.g., local Ollama/LM Studio or free-tier compatible API)
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_MODEL?: string;
  OPENAI_COMPATIBLE_API_KEY?: string;

  // Optional native Cloudflare Workers AI binding (zero external API key required when bound in Worker config)
  AI?: {
    run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  };
  WORKERS_AI_MODEL?: string;
}

export interface SecretStatus {
  tokenEncryptionConfigured: boolean;
  googleOAuthConfigured: boolean;
  bootstrapSecretConfigured: boolean;
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  composioConfigured: boolean;
}

export function inspectSecretStatus(env: Env): SecretStatus {
  const hasEncryptionKey = Boolean(env.TOKEN_ENCRYPTION_KEY && env.TOKEN_ENCRYPTION_KEY.trim().length > 0);
  const hasOAuth = Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID &&
      env.GOOGLE_OAUTH_CLIENT_ID.trim().length > 0 &&
      env.GOOGLE_OAUTH_CLIENT_SECRET &&
      env.GOOGLE_OAUTH_CLIENT_SECRET.trim().length > 0 &&
      env.GOOGLE_OAUTH_REDIRECT_URI &&
      env.GOOGLE_OAUTH_REDIRECT_URI.trim().length > 0
  );
  const hasBootstrap = Boolean(env.ACI_BOOTSTRAP_SECRET && env.ACI_BOOTSTRAP_SECRET.trim().length > 0);
  const hasGemini = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  const hasOpenAi = Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim().length > 0);
  const hasComposio = Boolean(env.COMPOSIO_API_KEY && env.COMPOSIO_API_KEY.trim().length > 0);

  return {
    tokenEncryptionConfigured: hasEncryptionKey,
    googleOAuthConfigured: hasOAuth,
    bootstrapSecretConfigured: hasBootstrap,
    geminiConfigured: hasGemini,
    openaiConfigured: hasOpenAi,
    composioConfigured: hasComposio,
  };
}

export type GoogleOAuthAppMode = "testing" | "production" | "internal" | "unknown";
export type GoogleOAuthConsentStatus = "verified" | "unverified" | "internal" | "unknown";

export interface GoogleOAuthPolicyStatus {
  configured: boolean;
  appMode: GoogleOAuthAppMode;
  consentStatus: GoogleOAuthConsentStatus;
  sevenDayRefreshExpiryApplies: boolean;
  guidance: string;
}

export function inspectGoogleOAuthPolicyStatus(env: Env): GoogleOAuthPolicyStatus {
  const configured = inspectSecretStatus(env).googleOAuthConfigured;
  const rawMode = env.GOOGLE_OAUTH_APP_MODE?.trim().toLowerCase();
  const appMode: GoogleOAuthAppMode =
    rawMode === "testing" || rawMode === "production" || rawMode === "internal"
      ? rawMode
      : "unknown";
  const rawConsent = env.GOOGLE_OAUTH_VERIFICATION_STATUS?.trim().toLowerCase();
  const consentStatus: GoogleOAuthConsentStatus =
    rawConsent === "verified" || rawConsent === "unverified" || rawConsent === "internal"
      ? rawConsent
      : appMode === "internal"
        ? "internal"
        : "unknown";

  const sevenDayRefreshExpiryApplies = appMode === "testing";
  const guidance = !configured
    ? "Google OAuth credentials are not configured on this Worker."
    : appMode === "testing"
      ? "External Testing mode: Google expires OAuth refresh tokens after 7 days regardless of automatic refresh. Move the OAuth consent screen to Production (and complete verification if requesting restricted scopes like drive/drive.readonly for external users) to maintain long-lived connections."
      : appMode === "production" && consentStatus === "unverified"
        ? "External Production (unverified): Google may show an unverified-app warning and cap user counts until verification is completed. Automatic refresh works normally until the user revokes access or changes credentials."
        : appMode === "production"
          ? "External Production mode: refresh tokens remain valid until revoked by the user, password change, admin policy, or 6 months of inactivity."
          : appMode === "internal"
            ? "Internal Workspace mode: tokens are limited to your Google Workspace organization and do not incur the 7-day External Testing expiry."
            : "OAuth publishing mode is not declared on this Worker (set GOOGLE_OAUTH_APP_MODE to 'testing', 'production', or 'internal' for accurate expiry diagnostics). If tokens unexpectedly expire every 7 days, check whether the Google Cloud OAuth consent screen is still in Testing mode.";

  return {
    configured,
    appMode,
    consentStatus,
    sevenDayRefreshExpiryApplies,
    guidance,
  };
}

export const DEFAULT_COMPOSIO_API_BASE_URL = "https://backend.composio.dev/api/v3";

export function inspectComposioConfig(env: Env): {
  configured: boolean;
  baseUrl: string;
  apiVersion: string;
  defaultSyncMaxPages: number;
  note: string;
} {
  const configured = Boolean(env.COMPOSIO_API_KEY && env.COMPOSIO_API_KEY.trim().length > 0);
  const rawBase = env.COMPOSIO_API_BASE_URL?.trim();
  const baseUrl = rawBase ? rawBase.replace(/\/+$/, "") : DEFAULT_COMPOSIO_API_BASE_URL;
  const parsedPages = Number.parseInt(env.COMPOSIO_DEFAULT_SYNC_MAX_PAGES ?? "", 10);
  const defaultSyncMaxPages = Number.isInteger(parsedPages)
    ? Math.min(200, Math.max(1, parsedPages))
    : 25;
  const apiVersion = baseUrl.includes("/v3.1") ? "v3.1" : "v3";
  return {
    configured,
    baseUrl,
    apiVersion,
    defaultSyncMaxPages,
    note: configured
      ? `Composio API key configured via Worker secret (${apiVersion}). Catalogue discovery never auto-connects external accounts.`
      : "Not configured: set COMPOSIO_API_KEY via `wrangler secret put COMPOSIO_API_KEY` on the target Worker.",
  };
}

export function getConfiguredOpenAiModel(env: Env): string {
  const configured = env.OPENAI_MODEL?.trim();
  return sanitizeModelName(configured, DEFAULT_OPENAI_MODEL);
}

export function getAllowedOpenAiModels(env: Env): string[] {
  const defaultModel = getConfiguredOpenAiModel(env);
  const rawList = env.OPENAI_ALLOWED_MODELS?.trim();
  if (!rawList) {
    return Array.from(new Set([defaultModel, ...DEFAULT_OPENAI_ALLOWED_MODELS]));
  }
  const parsed = rawList
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
  if (!parsed.includes(defaultModel)) {
    parsed.unshift(defaultModel);
  }
  return Array.from(new Set(parsed));
}

export function isOpenAiPaidUsageEnvBlocked(env: Env): boolean {
  const flag = env.OPENAI_ALLOW_PAID_USAGE?.trim().toLowerCase();
  return flag === "false" || flag === "0" || flag === "no";
}

export function inspectOpenAiConfig(env: Env): {
  configured: boolean;
  defaultModel: string;
  allowedModels: string[];
  paidUsageEnvBlocked: boolean;
  note: string;
} {
  const configured = Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim().length > 0);
  const defaultModel = getConfiguredOpenAiModel(env);
  const allowedModels = getAllowedOpenAiModels(env);
  const paidUsageEnvBlocked = isOpenAiPaidUsageEnvBlocked(env);
  const note = !configured
    ? "Not configured: set OPENAI_API_KEY via wrangler secret put OPENAI_API_KEY. Paid API — spending safeguards stay OFF until explicitly enabled."
    : paidUsageEnvBlocked
      ? `Configured (default: ${defaultModel}), but OPENAI_ALLOW_PAID_USAGE=false blocks paid requests on this deployment.`
      : `Configured via OPENAI_API_KEY Worker secret (default: ${defaultModel}). Paid API — requires explicit owner opt-in and enforces spending limits.`;
  return { configured, defaultModel, allowedModels, paidUsageEnvBlocked, note };
}

export function getConfiguredGeminiModel(env: Env): string {
  const configured = env.GEMINI_MODEL?.trim();
  return sanitizeModelName(configured, DEFAULT_GEMINI_MODEL);
}

export function getAllowedGeminiModels(env: Env): string[] {
  const defaultModel = getConfiguredGeminiModel(env);
  const rawList = env.GEMINI_ALLOWED_MODELS?.trim();
  if (!rawList) {
    return Array.from(new Set([defaultModel, DEFAULT_GEMINI_MODEL]));
  }
  const parsed = rawList
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
  if (!parsed.includes(defaultModel)) {
    parsed.unshift(defaultModel);
  }
  return Array.from(new Set(parsed));
}

export interface GitHubConfigStatus {
  configured: boolean;
  repo: string | null;
  baseBranch: string;
  hasToken: boolean;
  missing: string[];
}

const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export function getGitHubToken(env: Env): string {
  return env.ACI_GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || "";
}

export function inspectGitHubConfig(env: Env): GitHubConfigStatus {
  const token = getGitHubToken(env);
  const repo = env.GITHUB_REPO?.trim() ?? "";
  const baseBranch = env.GITHUB_BASE_BRANCH?.trim() || "main";
  const missing: string[] = [];
  if (!token) missing.push("ACI_GH_TOKEN");
  if (!repo || !GITHUB_REPO_PATTERN.test(repo)) missing.push("GITHUB_REPO");

  return {
    configured: missing.length === 0,
    repo: GITHUB_REPO_PATTERN.test(repo) ? repo : null,
    baseBranch,
    hasToken: token.length > 0,
    missing,
  };
}

export function getSelfImprovementLimits(env: Env): {
  maxRetries: number;
  maxConcurrency: number;
} {
  const parsedRetries = Number.parseInt(env.SELF_IMPROVEMENT_MAX_RETRIES ?? "", 10);
  const parsedConcurrency = Number.parseInt(env.SELF_IMPROVEMENT_MAX_CONCURRENCY ?? "", 10);
  return {
    maxRetries: Number.isInteger(parsedRetries) ? Math.min(5, Math.max(0, parsedRetries)) : 2,
    maxConcurrency: Number.isInteger(parsedConcurrency)
      ? Math.min(5, Math.max(1, parsedConcurrency))
      : 1,
  };
}


export interface SchedulerWorkLimits {
  budgetMs: number;
  reserveMs: number;
  maxMissionSteps: number;
  maxTasks: number;
  maxConcurrency: number;
}

function boundedInteger(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/**
 * Conservative per-invocation work limits. The wall-clock budget is a soft
 * stop-launching-work deadline, not a way to extend Cloudflare platform limits.
 * Work already in flight is allowed to finish and persists its own checkpoint.
 */
export function getSchedulerWorkLimits(env: Env): SchedulerWorkLimits {
  const budgetMs = boundedInteger(env.ACI_SCHEDULER_BUDGET_MS, 60_000, 20_000, 180_000);
  return {
    budgetMs,
    reserveMs: Math.min(10_000, Math.max(5_000, Math.floor(budgetMs * 0.12))),
    maxMissionSteps: boundedInteger(env.ACI_SCHEDULER_MAX_MISSION_STEPS, 3, 1, 5),
    maxTasks: boundedInteger(env.ACI_SCHEDULER_MAX_TASKS, 8, 1, 20),
    maxConcurrency: boundedInteger(env.ACI_SCHEDULER_MAX_CONCURRENCY, 3, 1, 5),
  };
}
