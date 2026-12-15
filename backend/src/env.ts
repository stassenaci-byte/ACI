export interface Env {
  DB: D1Database;
  ORIGINAL_FILES?: R2Bucket;
  DERIVED_FILES?: R2Bucket;
  CREATIONS_BUCKET?: R2Bucket;

  // Non-secret config variables
  ACI_VERSION?: string;
  ACI_ENVIRONMENT?: string;
  GOOGLE_OAUTH_REDIRECT_URI?: string;

  // Cloudflare Secrets (configured via `wrangler secret put`)
  TOKEN_ENCRYPTION_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ACI_BOOTSTRAP_SECRET?: string;
}

export interface SecretStatus {
  tokenEncryptionConfigured: boolean;
  googleOAuthConfigured: boolean;
  bootstrapSecretConfigured: boolean;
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

  return {
    tokenEncryptionConfigured: hasEncryptionKey,
    googleOAuthConfigured: hasOAuth,
    bootstrapSecretConfigured: hasBootstrap,
  };
}
