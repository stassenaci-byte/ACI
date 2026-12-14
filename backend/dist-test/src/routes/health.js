import { runDatabaseAndStorageHealthCheck } from "../db/health.js";
import { inspectSecretStatus } from "../env.js";
import { jsonOk } from "../http/response.js";
export async function handleHealthCheck(ctx) {
    const report = await runDatabaseAndStorageHealthCheck(ctx.env);
    const secrets = inspectSecretStatus(ctx.env);
    const healthy = report.d1Ready && report.r2Ready;
    return jsonOk({
        status: healthy ? "ok" : "degraded",
        version: ctx.env.ACI_VERSION ?? "0.1.0",
        environment: ctx.env.ACI_ENVIRONMENT ?? "development",
        d1_ready: report.d1Ready,
        r2_ready: report.r2Ready,
        checks: {
            d1: {
                ready: report.d1Ready,
                table_count: report.d1TableCount,
                error: report.d1Error,
            },
            r2: {
                ready: report.r2Ready,
                buckets: report.r2Buckets,
                error: report.r2Error,
            },
            secrets: {
                token_encryption_configured: secrets.tokenEncryptionConfigured,
                google_oauth_configured: secrets.googleOAuthConfigured,
                bootstrap_secret_configured: secrets.bootstrapSecretConfigured,
            },
        },
        checked_at: Date.now(),
    }, healthy ? 200 : 503);
}
//# sourceMappingURL=health.js.map