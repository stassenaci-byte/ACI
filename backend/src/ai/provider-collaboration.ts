import type { Env } from "../env.js";
import { resolveInferenceProvider } from "./provider-registry.js";
import type { InferenceRequest, InferenceResponse } from "./provider.js";
import { ProviderError } from "./provider.js";

export interface CollaborationOptions {
  /** Explicit owner opt-in is required before OpenAI can be called. */
  openAiEnabled: boolean;
  /** Use an already-approved budget gate from the caller before invoking OpenAI. */
  openAiBudgetApproved: boolean;
  /** Gemini and OpenAI work independently on the same bounded task. */
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  maxOutputTokens?: number;
}

export interface CollaborationResult {
  final: InferenceResponse;
  contributions: Array<{
    provider: string;
    model: string;
    latency_ms: number;
    outcome: "completed" | "unavailable" | "failed";
  }>;
  collaboration_used: boolean;
  reason: string;
}

/**
 * Two-provider collaboration is deliberately opt-in. Each model independently
 * solves the task; a selected synthesizer then reconciles the outputs. This
 * keeps the existing single-provider path fast and prevents surprise API spend.
 * The caller must enforce owner authorization and OpenAI budget limits first.
 */
export async function runProviderCollaboration(
  env: Env,
  request: InferenceRequest,
  options: CollaborationOptions
): Promise<CollaborationResult> {
  if (!options.openAiEnabled || !options.openAiBudgetApproved) {
    throw new ProviderError(
      403,
      "AI_PAID_USAGE_DISABLED",
      "Provider collaboration requires explicit OpenAI opt-in and an approved spending-budget check."
    );
  }

  const gemini = resolveInferenceProvider(env, "gemini");
  const openai = resolveInferenceProvider(env, "openai");
  const boundedRequest: InferenceRequest = {
    ...request,
    maxOutputTokens: Math.min(2048, Math.max(128, options.maxOutputTokens ?? 768)),
  };

  const settled = await Promise.allSettled([
    gemini.generate(boundedRequest, { fetchImpl: options.fetchImpl, signal: options.signal }),
    openai.generate(boundedRequest, { fetchImpl: options.fetchImpl, signal: options.signal }),
  ]);

  const contributions: CollaborationResult["contributions"] = [];
  const responses: InferenceResponse[] = [];
  for (let i = 0; i < settled.length; i++) {
    const providerId = i === 0 ? "gemini" : "openai";
    const result = settled[i]!;
    if (result.status === "fulfilled") {
      responses.push(result.value);
      contributions.push({
        provider: result.value.provider,
        model: result.value.model,
        latency_ms: result.value.latencyMs,
        outcome: "completed",
      });
    } else {
      contributions.push({
        provider: providerId,
        model: providerId === "gemini" ? "configured-gemini" : "configured-openai",
        latency_ms: 0,
        outcome: "failed",
      });
    }
  }

  if (responses.length === 0) {
    throw new ProviderError(502, "AI_UPSTREAM_ERROR", "Both collaboration providers failed.");
  }

  if (responses.length === 1) {
    return {
      final: responses[0]!,
      contributions,
      collaboration_used: false,
      reason: "Only one provider completed; returned its result without inventing cross-model agreement.",
    };
  }

  const [geminiResponse, openAiResponse] = responses;
  const synthesizer = resolveInferenceProvider(env, geminiResponse.provider);
  const synthesisRequest: InferenceRequest = {
    ...boundedRequest,
    systemInstruction: [
      "You are ACI's independent synthesis and verification stage.",
      "Compare two independently produced candidate answers.",
      "Identify factual disagreements, unsupported claims, omissions and unsafe assumptions.",
      "Resolve disagreements using the supplied task context; do not claim consensus where evidence is insufficient.",
      "Return one accurate, useful answer. Do not mention hidden provider internals.",
    ].join(" "),
    messages: [
      {
        role: "user",
        parts: [
          { type: "text", text: "Original task and context:" },
          ...boundedRequest.messages.flatMap((m) => m.parts),
          { type: "text", text: "\n\nIndependent candidate from Gemini:\n" + geminiResponse.text },
          { type: "text", text: "\n\nIndependent candidate from OpenAI:\n" + openAiResponse.text },
          { type: "text", text: "\n\nReconcile and verify the candidates. Return the best final answer." },
        ],
      },
    ],
  };
  const final = await synthesizer.generate(synthesisRequest, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });

  return {
    final,
    contributions,
    collaboration_used: true,
    reason: "Gemini and OpenAI produced independent work in parallel; Gemini synthesized and checked the differences.",
  };
}
