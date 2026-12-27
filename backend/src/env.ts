export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export interface Env {
  DB: D1Database;
  ORIGINAL_FILES?: R2Bucket;
  DERIVED_FILES?: R2Bucket;
  CREATIONS_BUCKET?: R2Bucket;

  // Non-secret config variables
  ACI_VERSION?: string;
  ACI_ENVIRONMENT?: string;
  GOOGLE_OAUTH_REDIRECT_URI?: string;
  GEMINI_MODEL?: string;
  GEMINI_ALLOWED_MODELS?: string;
  GITHUB_REPO?: string;
  GITHUB_BASE_BRANCH?: string;
  GITHUB_KNOWLEDGE_BRANCH?: string;
  SELF_IMPROVEMENT_MAX_RETRIES?: string;
  SELF_IMPROVEMENT_MAX_CONCURRENCY?: string;

  // Cloudflare Secrets (configured via `wrangler secret put`)
  TOKEN_ENCRYPTION_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ACI_BOOTSTRAP_SECRET?: string;
  GEMINI_API_KEY?: string;
  GITHUB_TOKEN?: string; // Legacy name retained for existing deployments.
  ACI_GH_TOKEN?: string;
  MICROWORKER_API_KEY?: string;
  MICROWORKER_API_BASE_URL?: string;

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

  return {
    tokenEncryptionConfigured: hasEncryptionKey,
    googleOAuthConfigured: hasOAuth,
    bootstrapSecretConfigured: hasBootstrap,
    geminiConfigured: hasGemini,
  };
}

export function getConfiguredGeminiModel(env: Env): string {
  const configured = env.GEMINI_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_GEMINI_MODEL;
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
