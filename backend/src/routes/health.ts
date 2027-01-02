import { runDatabaseAndStorageHealthCheck } from "../db/health.js";
import { getConfiguredGeminiModel, inspectSecretStatus } from "../env.js";
import { jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";

export async function handleHealthCheck(ctx: RouteContext): Promise<Response> {
  const report = await runDatabaseAndStorageHealthCheck(ctx.env);
  const secrets = inspectSecretStatus(ctx.env);
  const r2Healthy = !report.r2Configured || report.r2Ready;
  const healthy = report.d1Ready && r2Healthy;

  return jsonOk(
    {
      status: healthy ? "ok" : "degraded",
      version: ctx.env.ACI_VERSION ?? "0.1.0",
      environment: ctx.env.ACI_ENVIRONMENT ?? "development",
      d1_ready: report.d1Ready,
      r2_ready: report.r2Ready,
      r2_optional: report.r2Optional,
      checks: {
        d1: {
          ready: report.d1Ready,
          table_count: report.d1TableCount,
          error: report.d1Error,
        },
        r2: {
          optional: report.r2Optional,
          configured: report.r2Configured,
          ready: report.r2Ready,
          status: report.r2Status,
          note: report.r2Note,
          buckets: report.r2Buckets,
          error: report.r2Error,
        },
        secrets: {
          token_encryption_configured: secrets.tokenEncryptionConfigured,
          google_oauth_configured: secrets.googleOAuthConfigured,
          composio_configured: secrets.composioConfigured,
          bootstrap_secret_configured: secrets.bootstrapSecretConfigured,
          gemini_configured: secrets.geminiConfigured,
          openai_configured: secrets.openaiConfigured,
        },
        ai: {
          provider: "gemini",
          configured: secrets.geminiConfigured,
          model: getConfiguredGeminiModel(ctx.env),
          fallbacks_enabled: Boolean(ctx.env.GEMINI_FALLBACK_MODEL || ctx.env.OPENAI_API_KEY),
          fallback_provider: ctx.env.GEMINI_FALLBACK_MODEL ? "gemini-secondary" : (ctx.env.OPENAI_API_KEY ? "openai" : "none"),
        },
      },
      checked_at: Date.now(),
    },
    healthy ? 200 : 503
  );
}
