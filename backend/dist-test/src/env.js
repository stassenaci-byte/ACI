export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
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
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export function inspectGitHubConfig(env) {
    const token = env.GITHUB_TOKEN?.trim() ?? "";
    const repo = env.GITHUB_REPO?.trim() ?? "";
    const baseBranch = env.GITHUB_BASE_BRANCH?.trim() || "main";
    const missing = [];
    if (!token)
        missing.push("GITHUB_TOKEN");
    if (!repo || !GITHUB_REPO_PATTERN.test(repo))
        missing.push("GITHUB_REPO");
    return {
        configured: missing.length === 0,
        repo: GITHUB_REPO_PATTERN.test(repo) ? repo : null,
        baseBranch,
        hasToken: token.length > 0,
        missing,
    };
}
export function getSelfImprovementLimits(env) {
    const parsedRetries = Number.parseInt(env.SELF_IMPROVEMENT_MAX_RETRIES ?? "", 10);
    const parsedConcurrency = Number.parseInt(env.SELF_IMPROVEMENT_MAX_CONCURRENCY ?? "", 10);
    return {
        maxRetries: Number.isInteger(parsedRetries) ? Math.min(5, Math.max(0, parsedRetries)) : 2,
        maxConcurrency: Number.isInteger(parsedConcurrency)
            ? Math.min(5, Math.max(1, parsedConcurrency))
            : 1,
    };
}
//# sourceMappingURL=env.js.map