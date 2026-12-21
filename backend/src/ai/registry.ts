import { GeminiProvider } from "./gemini.js";
import {
  ProviderError,
  type InferenceProvider,
} from "./provider.js";
import {
  getAllowedGeminiModels,
  type Env,
} from "../env.js";

export interface RegisteredInferenceModel {
  readonly modelId: string;
  readonly providerName: string;
  readonly capabilities: readonly string[];
  readonly provider: InferenceProvider;
}

/**
 * Provider-neutral model registry.
 *
 * Product code resolves a model through this registry instead of constructing
 * a vendor adapter directly. New providers can be registered without changing
 * conversation, mission, or creation business logic.
 */
export class InferenceProviderRegistry {
  private readonly models = new Map<string, RegisteredInferenceModel>();

  register(
    provider: InferenceProvider,
    modelIds: readonly string[],
    capabilities: readonly string[]
  ): void {
    if (!provider.name.trim()) {
      throw new Error("Provider name must not be empty.");
    }
    if (modelIds.length === 0) {
      throw new Error(`Provider "${provider.name}" must register at least one model.`);
    }

    for (const rawModelId of modelIds) {
      const modelId = rawModelId.trim();
      if (!modelId) {
        throw new Error("Model identifiers must not be empty.");
      }
      if (this.models.has(modelId)) {
        throw new Error(`Model "${modelId}" is already registered.`);
      }
      this.models.set(modelId, {
        modelId,
        providerName: provider.name,
        capabilities: [...new Set(capabilities)],
        provider,
      });
    }
  }

  resolve(modelId: string): RegisteredInferenceModel {
    const normalized = modelId.trim();
    const registration = this.models.get(normalized);
    if (!registration) {
      throw new ProviderError(
        400,
        "AI_MODEL_NOT_ALLOWED",
        `Model "${normalized}" is not registered with an enabled ACI provider.`,
        { retryable: false }
      );
    }
    return registration;
  }

  listModels(): Array<{
    model_id: string;
    provider: string;
    capabilities: string[];
  }> {
    return [...this.models.values()]
      .map((entry) => ({
        model_id: entry.modelId,
        provider: entry.providerName,
        capabilities: [...entry.capabilities],
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.model_id.localeCompare(b.model_id));
  }
}

/**
 * Current production-safe registry composition.
 *
 * Gemini remains the only registered chat adapter until additional providers
 * have real adapters, credentials, contract tests and explicit configuration.
 * This deliberately avoids advertising imaginary integrations.
 */
export function createInferenceProviderRegistry(env: Env): InferenceProviderRegistry {
  const registry = new InferenceProviderRegistry();
  registry.register(
    new GeminiProvider(env),
    getAllowedGeminiModels(env),
    ["text_generation", "image_input", "streaming", "structured_output"]
  );
  return registry;
}
