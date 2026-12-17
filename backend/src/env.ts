export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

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

  // Cloudflare Secrets (configured via `wrangler secret put`)
  TOKEN_ENCRYPTION_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ACI_BOOTSTRAP_SECRET?: string;
  GEMINI_API_KEY?: string;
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
    return Array.from(new Set([defaultModel, "gemini-2.5-flash", "gemini-2.5-pro"]));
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
