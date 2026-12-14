export function inspectSecretStatus(env) {
    const hasEncryptionKey = Boolean(env.TOKEN_ENCRYPTION_KEY && env.TOKEN_ENCRYPTION_KEY.trim().length > 0);
    const hasOAuth = Boolean(env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_ID.trim().length > 0 &&
        env.GOOGLE_OAUTH_CLIENT_SECRET &&
        env.GOOGLE_OAUTH_CLIENT_SECRET.trim().length > 0 &&
        env.GOOGLE_OAUTH_REDIRECT_URI &&
        env.GOOGLE_OAUTH_REDIRECT_URI.trim().length > 0);
    const hasBootstrap = Boolean(env.ACI_BOOTSTRAP_SECRET && env.ACI_BOOTSTRAP_SECRET.trim().length > 0);
    return {
        tokenEncryptionConfigured: hasEncryptionKey,
        googleOAuthConfigured: hasOAuth,
        bootstrapSecretConfigured: hasBootstrap,
    };
}
//# sourceMappingURL=env.js.map