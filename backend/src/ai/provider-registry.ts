import {
  getAllowedGeminiModels,
  getConfiguredGeminiModel,
  inspectSecretStatus,
  type Env,
} from "../env.js";
import { GeminiProvider } from "./gemini.js";
import { ProviderError, type InferenceProvider } from "./provider.js";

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
      id: "openai_compatible",
      display_name: "OpenAI-Compatible Endpoint (Plug-in Slot)",
      configured: false,
      zero_cost_compatible: true,
      default_model: null,
      allowed_models: [],
      streaming_supported: false,
      structured_output_supported: false,
      multimodal_supported: false,
      note: "Adapter interface ready via InferenceProvider; no external endpoint configured.",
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
  throw new ProviderError(
    503,
    "AI_NOT_CONFIGURED",
    `AI provider "${normalized}" is not configured on this deployment. Currently available provider adapter: gemini.`
  );
}
