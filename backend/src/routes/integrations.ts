import { listProviderDescriptors } from "../ai/provider-registry.js";
import { discoverResources } from "../ai/resource-discovery.js";
import {
  listIntegrationConnections,
  upsertIntegrationApproval,
  type IntegrationAuthMode,
  type IntegrationCategory,
} from "../db/integrations.js";
import { inspectGitHubConfig, inspectSecretStatus } from "../env.js";
import { inspectMicroworkerConfig } from "../integrations/microworker.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { isR2BucketBound } from "../storage/r2.js";

interface CatalogEntry {
  provider_key: string;
  display_name: string;
  category: IntegrationCategory;
  auth_mode: IntegrationAuthMode;
  zero_cost_tier: boolean;
  runtime_configured: boolean;
  description: string;
}

function buildIntegrationCatalog(ctx: RouteContext): CatalogEntry[] {
  const secrets = inspectSecretStatus(ctx.env);
  const github = inspectGitHubConfig(ctx.env);
  const providers = listProviderDescriptors(ctx.env);
  const gemini = providers.find((p) => p.id === "gemini");
  const openai = providers.find((p) => p.id === "openai");
  const workersAi = providers.find((p) => p.id === "workers_ai");
  const openaiCompatible = providers.find((p) => p.id === "openai_compatible");
  const r2Bound =
    isR2BucketBound(ctx.env, "ORIGINAL_FILES") ||
    isR2BucketBound(ctx.env, "DERIVED_FILES") ||
    isR2BucketBound(ctx.env, "CREATIONS_BUCKET");

  return [
    {
      provider_key: "gemini",
      display_name: "Google Gemini API",
      category: "ai_provider",
      auth_mode: "api_key_secret",
      zero_cost_tier: true,
      runtime_configured: Boolean(gemini?.configured),
      description: `Default model: ${gemini?.default_model ?? "unset"}. Accessed server-side via GEMINI_API_KEY secret.`,
    },
    {
      provider_key: "openai",
      display_name: "OpenAI API (Paid — Safeguards Enforced)",
      category: "ai_provider",
      auth_mode: "api_key_secret",
      zero_cost_tier: false,
      runtime_configured: Boolean(openai?.configured),
      description:
        openai?.note ??
        "Optional paid OpenAI API via server-side OPENAI_API_KEY secret. Disabled by default with daily/monthly spending limits.",
    },
    {
      provider_key: "workers_ai",
      display_name: "Cloudflare Workers AI (Zero-Key Fallback)",
      category: "ai_provider",
      auth_mode: "none",
      zero_cost_tier: true,
      runtime_configured: Boolean(workersAi?.configured),
      description:
        workersAi?.note ??
        "Optional native Cloudflare Workers AI binding for zero-key fallback inference.",
    },
    {
      provider_key: "openai_compatible",
      display_name: "OpenAI-Compatible Provider Slot",
      category: "ai_provider",
      auth_mode: "api_key_secret",
      zero_cost_tier: true,
      runtime_configured: Boolean(openaiCompatible?.configured),
      description:
        openaiCompatible?.note ??
        "Provider-independent InferenceProvider slot ready for future free-tier or local adapters.",
    },
    {
      provider_key: "google_drive",
      display_name: "Google Drive (5-Slot Connector)",
      category: "storage",
      auth_mode: "oauth",
      zero_cost_tier: true,
      runtime_configured: secrets.googleOAuthConfigured,
      description: "Supports up to 5 separate Google Drive OAuth account slots with token encryption.",
    },
    {
      provider_key: "cloudflare_r2",
      display_name: "Cloudflare R2 Object Storage (Optional)",
      category: "storage",
      auth_mode: "none",
      zero_cost_tier: true,
      runtime_configured: r2Bound,
      description: "Optional artifact/file storage; D1 metadata & Google Drive operate normally without R2.",
    },
    {
      provider_key: "github",
      display_name: "GitHub Repository & Isolated PRs",
      category: "code_repo",
      auth_mode: "api_key_secret",
      zero_cost_tier: true,
      runtime_configured: github.configured,
      description: github.configured
        ? `Configured for ${github.repo} (base: ${github.baseBranch}). Owner approval required for PR submission.`
        : "Not configured: requires ACI_GH_TOKEN (or legacy GITHUB_TOKEN) secret and GITHUB_REPO variable.",
    },
    {
      provider_key: "income_tracker",
      display_name: "Namibia Zero-Cost Income Opportunity Tracker",
      category: "freelance",
      auth_mode: "none",
      zero_cost_tier: true,
      runtime_configured: true,
      description: "Local D1 tracker with deterministic scam/fee/eligibility checks. Never auto-applies or spends funds.",
    },
    (() => {
      const mw = inspectMicroworkerConfig(ctx.env);
      return {
        provider_key: "microworker",
        display_name: "Microworker.app (Safe GET-Only Connector)",
        category: "freelance" as IntegrationCategory,
        auth_mode: "api_key_secret" as IntegrationAuthMode,
        zero_cost_tier: true,
        runtime_configured: mw.configured,
        description: mw.configured
          ? "Read-only GET connector configured via MICROWORKER_API_KEY secret. Financial actions are disabled; worker task completion happens via microworker.app browser."
          : "Not configured: requires MICROWORKER_API_KEY Cloudflare secret. Read-only GET connector only; worker marketplace tasks require manual browser access.",
      };
    })(),
  ];
}

export async function handleListIntegrations(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const catalog = buildIntegrationCatalog(ctx);
  const saved = await listIntegrationConnections(ctx.env.DB, auth.owner.ownerId);
  const savedByKey = new Map(saved.map((s) => [s.provider_key, s]));

  const integrations = catalog.map((entry) => {
    const row = savedByKey.get(entry.provider_key);
    return {
      ...entry,
      owner_approved: row?.owner_approved ?? false,
      status: entry.runtime_configured
        ? row?.status === "disabled"
          ? "disabled"
          : "configured"
        : row?.status ?? "available",
      notes: row?.notes ?? null,
      updated_at: row?.updated_at ?? null,
    };
  });

  return jsonOk({ integrations });
}

export async function handleSetIntegrationApproval(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const providerKey = ctx.params.providerKey?.trim().toLowerCase() ?? "";
  const entry = buildIntegrationCatalog(ctx).find((c) => c.provider_key === providerKey);
  if (!entry) {
    return jsonError(404, "INTEGRATION_NOT_FOUND", `Unknown integration provider "${providerKey}".`);
  }

  const parsed = await readJsonBody<{ approved?: boolean; disabled?: boolean; notes?: string | null }>(
    ctx.request
  );
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const approved = Boolean(parsed.data.approved);
  const status = parsed.data.disabled
    ? "disabled"
    : entry.runtime_configured
      ? "configured"
      : approved
        ? "available"
        : "awaiting_approval";

  const record = await upsertIntegrationApproval(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    providerKey: entry.provider_key,
    displayName: entry.display_name,
    category: entry.category,
    authMode: entry.auth_mode,
    zeroCostTier: entry.zero_cost_tier,
    ownerApproved: approved,
    status,
    notes: parsed.data.notes ?? null,
  });

  return jsonOk({ integration: { ...entry, ...record } });
}

export async function handleDiscoverResources(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const category = ctx.url.searchParams.get("category") ?? undefined;
  const zeroCostParam = ctx.url.searchParams.get("zero_cost_only");
  const zeroCostOnly = zeroCostParam !== "false";
  const resources = discoverResources({ category, zeroCostOnly });

  return jsonOk({
    resources,
    zero_cost_default: true,
    note: "Directory reflects verified zero-cost/open-source tiers and honest limitations. Always verify live quotas, terms, and Namibia eligibility directly with each provider.",
  });
}
