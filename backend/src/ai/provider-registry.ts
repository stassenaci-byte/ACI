import {
  getAllowedGeminiModels,
  getConfiguredGeminiModel,
  inspectOpenAiConfig,
  inspectSecretStatus,
  type Env,
} from "../env.js";
import { GeminiProvider } from "./gemini.js";
import { OpenAiProvider } from "./openai.js";
import {
  inspectOpenAiCompatibleConfig,
  OpenAiCompatibleProvider,
} from "./openai-compatible.js";
import { ProviderError, type InferenceProvider } from "./provider.js";
import { inspectWorkersAiConfig, WorkersAiProvider } from "./workers-ai.js";

export interface ProviderDescriptor {
  id: string;
  display_name: string;
  configured: boolean;
  zero_cost_compatible: boolean;
  default_model: string | null;
  allowed_models: string[];
  streaming_supported: boolean;
  structured_output_supported: boolean;
  multimodal_supported: boolean;
  note: string;
}

export function listProviderDescriptors(env: Env): ProviderDescriptor[] {
  const secrets = inspectSecretStatus(env);
  const openAi = inspectOpenAiConfig(env);
  const oai = inspectOpenAiCompatibleConfig(env);
  const workersAi = inspectWorkersAiConfig(env);

  return [
    {
      id: "gemini",
      display_name: "Google Gemini",
      configured: secrets.geminiConfigured,
      zero_cost_compatible: true,
      default_model: getConfiguredGeminiModel(env),
      allowed_models: getAllowedGeminiModels(env),
      streaming_supported: true,
      structured_output_supported: true,
      multimodal_supported: true,
      note: secrets.geminiConfigured
        ? "Configured via GEMINI_API_KEY Worker secret."
        : "Not configured: set GEMINI_API_KEY via wrangler secret put GEMINI_API_KEY.",
    },
    {
      id: "openai",
      display_name: "OpenAI API",
      configured: openAi.configured,
      zero_cost_compatible: false,
      default_model: openAi.defaultModel,
      allowed_models: openAi.allowedModels,
      streaming_supported: true,
      structured_output_supported: true,
      multimodal_supported: true,
      note: openAi.note,
    },
    {
      id: "workers_ai",
      display_name: "Cloudflare Workers AI",
      configured: workersAi.configured,
      zero_cost_compatible: true,
      default_model: workersAi.model,
      allowed_models: [workersAi.model],
      streaming_supported: false,
      structured_output_supported: true,
      multimodal_supported: false,
      note: workersAi.note,
    },
    {
      id: "openai_compatible",
      display_name: "OpenAI-Compatible Endpoint",
      configured: oai.configured,
      zero_cost_compatible: true,
      default_model: oai.model,
      allowed_models: oai.model ? [oai.model] : [],
      streaming_supported: false,
      structured_output_supported: true,
      multimodal_supported: false,
      note: oai.configured
        ? `Configured for endpoint ${oai.baseUrl} (model: ${oai.model}).`
        : oai.validationError
          ? `Configuration error: ${oai.validationError}`
          : "Ready for optional OPENAI_COMPATIBLE_BASE_URL + OPENAI_COMPATIBLE_MODEL (e.g., local Ollama/LM Studio or free-tier compatible API).",
    },
  ];
}

export function resolveInferenceProvider(
  env: Env,
  preferredProviderId = "gemini"
): InferenceProvider {
  const normalized = preferredProviderId.trim().toLowerCase() || "gemini";
  if (normalized === "gemini") {
    return new GeminiProvider(env);
  }
  if (normalized === "openai") {
    return new OpenAiProvider(env);
  }
  if (normalized === "workers_ai") {
    return new WorkersAiProvider(env);
  }
  if (normalized === "openai_compatible") {
    return new OpenAiCompatibleProvider(env);
  }
  throw new ProviderError(
    503,
    "AI_NOT_CONFIGURED",
    `AI provider "${normalized}" is not configured on this deployment. Available provider adapters: gemini, openai, workers_ai, openai_compatible.`
  );
}
