export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
export function inspectSecretStatus(env) {
    const hasEncryptionKey = Boolean(env.TOKEN_ENCRYPTION_KEY && env.TOKEN_ENCRYPTION_KEY.trim().length > 0);
    const hasOAuth = Boolean(env.GOOGLE_OAUTH_CLIENT_ID &&
        env.GOOGLE_OAUTH_CLIENT_ID.trim().length > 0 &&
        env.GOOGLE_OAUTH_CLIENT_SECRET &&
        env.GOOGLE_OAUTH_CLIENT_SECRET.trim().length > 0 &&
        env.GOOGLE_OAUTH_REDIRECT_URI &&
        env.GOOGLE_OAUTH_REDIRECT_URI.trim().length > 0);
    const hasBootstrap = Boolean(env.ACI_BOOTSTRAP_SECRET && env.ACI_BOOTSTRAP_SECRET.trim().length > 0);
    const hasGemini = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
    return {
        tokenEncryptionConfigured: hasEncryptionKey,
        googleOAuthConfigured: hasOAuth,
        bootstrapSecretConfigured: hasBootstrap,
        geminiConfigured: hasGemini,
    };
}
export function getConfiguredGeminiModel(env) {
    const configured = env.GEMINI_MODEL?.trim();
    return configured && configured.length > 0 ? configured : DEFAULT_GEMINI_MODEL;
}
export function getAllowedGeminiModels(env) {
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
//# sourceMappingURL=env.js.map