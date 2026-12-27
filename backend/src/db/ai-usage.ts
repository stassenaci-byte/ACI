import {
  getAllowedOpenAiModels,
  getConfiguredOpenAiModel,
  isOpenAiPaidUsageEnvBlocked,
  type Env,
} from "../env.js";
import { ProviderError } from "../ai/provider.js";

export type VisionDetailLevel = "low" | "high" | "auto";

export interface AiSpendingSettings {
  owner_id: string;
  openai_paid_enabled: boolean;
  openai_env_blocked: boolean;
  daily_request_limit: number;
  daily_token_limit: number;
  daily_cost_limit_usd: number;
  monthly_cost_limit_usd: number;
  vision_default_detail: VisionDetailLevel;
  preferred_provider: string;
  preferred_openai_model: string;
  updated_at: number;
}

export interface AiUsageProviderBreakdown {
  provider: string;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  failed_requests: number;
}

export interface AiUsageSummary {
  day_utc: string;
  month_utc: string;
  settings: AiSpendingSettings;
  today: {
    openai_requests: number;
    openai_tokens: number;
    openai_estimated_cost_usd: number;
    total_requests: number;
    total_tokens: number;
    total_estimated_cost_usd: number;
    by_provider: AiUsageProviderBreakdown[];
  };
  month: {
    openai_requests: number;
    openai_tokens: number;
    openai_estimated_cost_usd: number;
    total_requests: number;
    total_tokens: number;
    total_estimated_cost_usd: number;
    by_provider: AiUsageProviderBreakdown[];
  };
  remaining: {
    openai_daily_requests: number;
    openai_daily_tokens: number;
    openai_daily_cost_usd: number;
    openai_monthly_cost_usd: number;
  };
  note: string;
}

interface ModelPricingPerMillion {
  inputUsd: number;
  outputUsd: number;
}

// Conservative published API pricing (USD per 1M tokens) used strictly for spending guardrails.
// OpenAI API is never assumed free. Unknown OpenAI models fall back to a conservative ceiling rate.
const OPENAI_MODEL_PRICING: Record<string, ModelPricingPerMillion> = {
  "gpt-4.1-nano": { inputUsd: 0.1, outputUsd: 0.4 },
  "gpt-4o-mini": { inputUsd: 0.15, outputUsd: 0.6 },
  "gpt-4.1-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "gpt-4o": { inputUsd: 2.5, outputUsd: 10.0 },
};

const OPENAI_UNKNOWN_MODEL_FALLBACK_PRICING: ModelPricingPerMillion = {
  inputUsd: 2.5,
  outputUsd: 10.0,
};

export function estimateAiCostUsd(
  provider: string,
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const safeIn = Math.max(0, Number.isFinite(promptTokens) ? promptTokens : 0);
  const safeOut = Math.max(0, Number.isFinite(completionTokens) ? completionTokens : 0);
  const normalizedProvider = provider.trim().toLowerCase();

  if (normalizedProvider !== "openai") {
    return 0;
  }

  const normalizedModel = model.trim().toLowerCase();
  const pricing =
    OPENAI_MODEL_PRICING[normalizedModel] ??
    Object.entries(OPENAI_MODEL_PRICING).find(([k]) => normalizedModel.startsWith(k))?.[1] ??
    OPENAI_UNKNOWN_MODEL_FALLBACK_PRICING;

  const cost = (safeIn / 1_000_000) * pricing.inputUsd + (safeOut / 1_000_000) * pricing.outputUsd;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function parsePositiveInt(raw: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(max, parsed);
}

function parsePositiveFloat(raw: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseFloat(raw ?? "");
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(max, Math.round(parsed * 100) / 100);
}

function getUtcBoundaries(nowMs: number): {
  dayUtc: string;
  monthUtc: string;
  dayStartMs: number;
  monthStartMs: number;
} {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const date = d.getUTCDate();
  const dayStartMs = Date.UTC(year, month, date, 0, 0, 0, 0);
  const monthStartMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  const mm = String(month + 1).padStart(2, "0");
  const dd = String(date).padStart(2, "0");
  return {
    dayUtc: `${year}-${mm}-${dd}`,
    monthUtc: `${year}-${mm}`,
    dayStartMs,
    monthStartMs,
  };
}

function defaultSettings(ownerId: string, env: Env, nowMs = Date.now()): AiSpendingSettings {
  return {
    owner_id: ownerId,
    // Paid OpenAI usage is OFF by default — never silently enabled.
    openai_paid_enabled: false,
    openai_env_blocked: isOpenAiPaidUsageEnvBlocked(env),
    daily_request_limit: parsePositiveInt(env.OPENAI_DAILY_REQUEST_LIMIT, 25, 10_000),
    daily_token_limit: parsePositiveInt(env.OPENAI_DAILY_TOKEN_LIMIT, 50_000, 5_000_000),
    daily_cost_limit_usd: parsePositiveFloat(env.OPENAI_DAILY_COST_LIMIT_USD, 0.5, 100.0),
    monthly_cost_limit_usd: parsePositiveFloat(env.OPENAI_MONTHLY_COST_LIMIT_USD, 5.0, 1000.0),
    vision_default_detail: "low",
    preferred_provider: "gemini",
    preferred_openai_model: getConfiguredOpenAiModel(env),
    updated_at: nowMs,
  };
}

interface SettingsRow {
  owner_id: string;
  openai_paid_enabled: number;
  daily_request_limit: number;
  daily_token_limit: number;
  daily_cost_limit_usd: number;
  monthly_cost_limit_usd: number;
  vision_default_detail: string;
  preferred_provider: string;
  preferred_openai_model: string;
  updated_at: number;
}

export async function getAiSpendingSettings(
  db: D1Database,
  ownerId: string,
  env: Env
): Promise<AiSpendingSettings> {
  const defaults = defaultSettings(ownerId, env);
  const row = await db
    .prepare(
      `SELECT owner_id, openai_paid_enabled, daily_request_limit, daily_token_limit,
              daily_cost_limit_usd, monthly_cost_limit_usd, vision_default_detail,
              preferred_provider, preferred_openai_model, updated_at
       FROM ai_spending_settings
       WHERE owner_id = ?
       LIMIT 1`
    )
    .bind(ownerId)
    .first<SettingsRow>();

  if (!row) return defaults;

  const allowedOpenAiModels = getAllowedOpenAiModels(env);
  const model = allowedOpenAiModels.includes(row.preferred_openai_model)
    ? row.preferred_openai_model
    : defaults.preferred_openai_model;
  const detail: VisionDetailLevel =
    row.vision_default_detail === "high" || row.vision_default_detail === "auto"
      ? row.vision_default_detail
      : "low";

  return {
    owner_id: row.owner_id,
    openai_paid_enabled: row.openai_paid_enabled === 1 && !defaults.openai_env_blocked,
    openai_env_blocked: defaults.openai_env_blocked,
    daily_request_limit: Math.max(1, Number(row.daily_request_limit) || defaults.daily_request_limit),
    daily_token_limit: Math.max(100, Number(row.daily_token_limit) || defaults.daily_token_limit),
    daily_cost_limit_usd: Math.max(0, Number(row.daily_cost_limit_usd ?? defaults.daily_cost_limit_usd)),
    monthly_cost_limit_usd: Math.max(0, Number(row.monthly_cost_limit_usd ?? defaults.monthly_cost_limit_usd)),
    vision_default_detail: detail,
    preferred_provider: row.preferred_provider || "gemini",
    preferred_openai_model: model,
    updated_at: Number(row.updated_at) || defaults.updated_at,
  };
}

export async function updateAiSpendingSettings(
  db: D1Database,
  ownerId: string,
  env: Env,
  patch: {
    openai_paid_enabled?: boolean;
    daily_request_limit?: number;
    daily_token_limit?: number;
    daily_cost_limit_usd?: number;
    monthly_cost_limit_usd?: number;
    vision_default_detail?: VisionDetailLevel;
    preferred_provider?: string;
    preferred_openai_model?: string;
  },
  nowMs = Date.now()
): Promise<AiSpendingSettings> {
  const current = await getAiSpendingSettings(db, ownerId, env);
  const envBlocked = isOpenAiPaidUsageEnvBlocked(env);
  const allowedModels = getAllowedOpenAiModels(env);

  if (patch.openai_paid_enabled === true && envBlocked) {
    throw new ProviderError(
      403,
      "AI_PAID_USAGE_DISABLED",
      "OPENAI_ALLOW_PAID_USAGE=false is enforced in the Worker environment; paid OpenAI usage cannot be enabled remotely."
    );
  }

  const nextModel = patch.preferred_openai_model?.trim();
  if (nextModel && !allowedModels.includes(nextModel)) {
    throw new ProviderError(
      400,
      "AI_MODEL_NOT_ALLOWED",
      `OpenAI model "${nextModel}" is not allowed. Allowed: ${allowedModels.join(", ")}.`
    );
  }

  const nextProvider = patch.preferred_provider?.trim().toLowerCase();
  const validProviders = new Set(["gemini", "openai", "workers_ai", "openai_compatible"]);
  if (nextProvider && !validProviders.has(nextProvider)) {
    throw new ProviderError(400, "AI_BAD_REQUEST", `Unsupported preferred provider "${nextProvider}".`);
  }

  const updated: AiSpendingSettings = {
    owner_id: ownerId,
    openai_paid_enabled:
      typeof patch.openai_paid_enabled === "boolean"
        ? patch.openai_paid_enabled && !envBlocked
        : current.openai_paid_enabled,
    openai_env_blocked: envBlocked,
    daily_request_limit:
      typeof patch.daily_request_limit === "number" && Number.isInteger(patch.daily_request_limit)
        ? Math.min(10_000, Math.max(1, patch.daily_request_limit))
        : current.daily_request_limit,
    daily_token_limit:
      typeof patch.daily_token_limit === "number" && Number.isInteger(patch.daily_token_limit)
        ? Math.min(5_000_000, Math.max(100, patch.daily_token_limit))
        : current.daily_token_limit,
    daily_cost_limit_usd:
      typeof patch.daily_cost_limit_usd === "number" && Number.isFinite(patch.daily_cost_limit_usd)
        ? Math.min(100.0, Math.max(0, Math.round(patch.daily_cost_limit_usd * 100) / 100))
        : current.daily_cost_limit_usd,
    monthly_cost_limit_usd:
      typeof patch.monthly_cost_limit_usd === "number" && Number.isFinite(patch.monthly_cost_limit_usd)
        ? Math.min(1000.0, Math.max(0, Math.round(patch.monthly_cost_limit_usd * 100) / 100))
        : current.monthly_cost_limit_usd,
    vision_default_detail:
      patch.vision_default_detail === "high" ||
      patch.vision_default_detail === "low" ||
      patch.vision_default_detail === "auto"
        ? patch.vision_default_detail
        : current.vision_default_detail,
    preferred_provider: nextProvider || current.preferred_provider,
    preferred_openai_model: nextModel || current.preferred_openai_model,
    updated_at: nowMs,
  };

  await db
    .prepare(
      `INSERT INTO ai_spending_settings (
         owner_id, openai_paid_enabled, daily_request_limit, daily_token_limit,
         daily_cost_limit_usd, monthly_cost_limit_usd, vision_default_detail,
         preferred_provider, preferred_openai_model, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET
         openai_paid_enabled = excluded.openai_paid_enabled,
         daily_request_limit = excluded.daily_request_limit,
         daily_token_limit = excluded.daily_token_limit,
         daily_cost_limit_usd = excluded.daily_cost_limit_usd,
         monthly_cost_limit_usd = excluded.monthly_cost_limit_usd,
         vision_default_detail = excluded.vision_default_detail,
         preferred_provider = excluded.preferred_provider,
         preferred_openai_model = excluded.preferred_openai_model,
         updated_at = excluded.updated_at`
    )
    .bind(
      updated.owner_id,
      updated.openai_paid_enabled ? 1 : 0,
      updated.daily_request_limit,
      updated.daily_token_limit,
      updated.daily_cost_limit_usd,
      updated.monthly_cost_limit_usd,
      updated.vision_default_detail,
      updated.preferred_provider,
      updated.preferred_openai_model,
      updated.updated_at
    )
    .run();

  return updated;
}

export async function recordAiUsageEvent(
  db: D1Database,
  input: {
    ownerId: string;
    provider: string;
    model: string;
    operation: "chat" | "vision" | "image_analyze";
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    imageDetail?: VisionDetailLevel | null;
    status: "ok" | "error";
    errorCode?: string | null;
    latencyMs: number;
    nowMs?: number;
  }
): Promise<{ estimatedCostUsd: number }> {
  const estimatedCostUsd = estimateAiCostUsd(
    input.provider,
    input.model,
    input.promptTokens,
    input.completionTokens
  );
  await db
    .prepare(
      `INSERT INTO ai_usage_log (
         id, owner_id, provider, model, operation,
         prompt_tokens, completion_tokens, total_tokens,
         estimated_cost_usd, image_detail, status, error_code,
         latency_ms, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      input.ownerId,
      input.provider,
      input.model,
      input.operation,
      Math.max(0, Math.round(input.promptTokens)),
      Math.max(0, Math.round(input.completionTokens)),
      Math.max(0, Math.round(input.totalTokens)),
      estimatedCostUsd,
      input.imageDetail ?? null,
      input.status,
      input.errorCode ?? null,
      Math.max(0, Math.round(input.latencyMs)),
      input.nowMs ?? Date.now()
    )
    .run();

  return { estimatedCostUsd };
}

interface RollupRow {
  provider: string;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  failed_requests: number;
}

async function queryPeriodBreakdown(
  db: D1Database,
  ownerId: string,
  sinceMs: number
): Promise<AiUsageProviderBreakdown[]> {
  const res = await db
    .prepare(
      `SELECT provider,
              COUNT(*) AS requests,
              COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
              COALESCE(SUM(total_tokens), 0) AS total_tokens,
              COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd,
              COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS failed_requests
       FROM ai_usage_log
       WHERE owner_id = ? AND created_at >= ?
       GROUP BY provider`
    )
    .bind(ownerId, sinceMs)
    .all<RollupRow>();

  return (res.results ?? []).map((r) => ({
    provider: r.provider,
    requests: Number(r.requests ?? 0),
    prompt_tokens: Number(r.prompt_tokens ?? 0),
    completion_tokens: Number(r.completion_tokens ?? 0),
    total_tokens: Number(r.total_tokens ?? 0),
    estimated_cost_usd: Math.round(Number(r.estimated_cost_usd ?? 0) * 1_000_000) / 1_000_000,
    failed_requests: Number(r.failed_requests ?? 0),
  }));
}

export async function getAiUsageSummary(
  db: D1Database,
  ownerId: string,
  env: Env,
  nowMs = Date.now()
): Promise<AiUsageSummary> {
  const { dayUtc, monthUtc, dayStartMs, monthStartMs } = getUtcBoundaries(nowMs);
  const [settings, todayRows, monthRows] = await Promise.all([
    getAiSpendingSettings(db, ownerId, env),
    queryPeriodBreakdown(db, ownerId, dayStartMs),
    queryPeriodBreakdown(db, ownerId, monthStartMs),
  ]);

  const sum = (rows: AiUsageProviderBreakdown[], predicate?: (r: AiUsageProviderBreakdown) => boolean) => {
    const filtered = predicate ? rows.filter(predicate) : rows;
    return filtered.reduce(
      (acc, r) => ({
        requests: acc.requests + r.requests,
        tokens: acc.tokens + r.total_tokens,
        cost: Math.round((acc.cost + r.estimated_cost_usd) * 1_000_000) / 1_000_000,
      }),
      { requests: 0, tokens: 0, cost: 0 }
    );
  };

  const todayAll = sum(todayRows);
  const todayOpenAi = sum(todayRows, (r) => r.provider === "openai");
  const monthAll = sum(monthRows);
  const monthOpenAi = sum(monthRows, (r) => r.provider === "openai");

  return {
    day_utc: dayUtc,
    month_utc: monthUtc,
    settings,
    today: {
      openai_requests: todayOpenAi.requests,
      openai_tokens: todayOpenAi.tokens,
      openai_estimated_cost_usd: todayOpenAi.cost,
      total_requests: todayAll.requests,
      total_tokens: todayAll.tokens,
      total_estimated_cost_usd: todayAll.cost,
      by_provider: todayRows,
    },
    month: {
      openai_requests: monthOpenAi.requests,
      openai_tokens: monthOpenAi.tokens,
      openai_estimated_cost_usd: monthOpenAi.cost,
      total_requests: monthAll.requests,
      total_tokens: monthAll.tokens,
      total_estimated_cost_usd: monthAll.cost,
      by_provider: monthRows,
    },
    remaining: {
      openai_daily_requests: Math.max(0, settings.daily_request_limit - todayOpenAi.requests),
      openai_daily_tokens: Math.max(0, settings.daily_token_limit - todayOpenAi.tokens),
      openai_daily_cost_usd:
        Math.round(Math.max(0, settings.daily_cost_limit_usd - todayOpenAi.cost) * 1_000_000) / 1_000_000,
      openai_monthly_cost_usd:
        Math.round(Math.max(0, settings.monthly_cost_limit_usd - monthOpenAi.cost) * 1_000_000) / 1_000_000,
    },
    note: "OpenAI costs are conservative server-side estimates from published token rates; verify actual billing in your OpenAI dashboard.",
  };
}

export async function assertOpenAiBudgetAllowed(
  db: D1Database,
  ownerId: string,
  env: Env,
  nowMs = Date.now()
): Promise<AiUsageSummary> {
  const summary = await getAiUsageSummary(db, ownerId, env, nowMs);
  if (summary.settings.openai_env_blocked) {
    throw new ProviderError(
      403,
      "AI_PAID_USAGE_DISABLED",
      "Paid OpenAI usage is blocked by OPENAI_ALLOW_PAID_USAGE=false on this Worker."
    );
  }
  if (!summary.settings.openai_paid_enabled) {
    throw new ProviderError(
      402,
      "AI_PAID_USAGE_DISABLED",
      "Paid OpenAI API usage is disabled by default. Enable it explicitly in Integrations → OpenAI Spending Safeguards before calling OpenAI."
    );
  }
  if (summary.today.openai_requests >= summary.settings.daily_request_limit) {
    throw new ProviderError(
      429,
      "AI_SPENDING_LIMIT_REACHED",
      `OpenAI daily request limit reached (${summary.today.openai_requests}/${summary.settings.daily_request_limit}).`
    );
  }
  if (summary.today.openai_tokens >= summary.settings.daily_token_limit) {
    throw new ProviderError(
      429,
      "AI_SPENDING_LIMIT_REACHED",
      `OpenAI daily token limit reached (${summary.today.openai_tokens}/${summary.settings.daily_token_limit}).`
    );
  }
  if (
    summary.settings.daily_cost_limit_usd > 0 &&
    summary.today.openai_estimated_cost_usd >= summary.settings.daily_cost_limit_usd
  ) {
    throw new ProviderError(
      429,
      "AI_SPENDING_LIMIT_REACHED",
      `OpenAI daily estimated spend limit reached ($${summary.today.openai_estimated_cost_usd.toFixed(4)}/$${summary.settings.daily_cost_limit_usd.toFixed(2)}).`
    );
  }
  if (
    summary.settings.monthly_cost_limit_usd > 0 &&
    summary.month.openai_estimated_cost_usd >= summary.settings.monthly_cost_limit_usd
  ) {
    throw new ProviderError(
      429,
      "AI_SPENDING_LIMIT_REACHED",
      `OpenAI monthly estimated spend limit reached ($${summary.month.openai_estimated_cost_usd.toFixed(4)}/$${summary.settings.monthly_cost_limit_usd.toFixed(2)}).`
    );
  }
  return summary;
}
