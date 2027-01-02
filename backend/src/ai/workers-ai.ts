import type { Env } from "../env.js";
import {
  ProviderError,
  type InferenceProvider,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
} from "./provider.js";

export const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-3.1-8b-instruct";

export interface WorkersAiConfigStatus {
  configured: boolean;
  model: string;
  note: string;
}

export function inspectWorkersAiConfig(env: Env): WorkersAiConfigStatus {
  const model = env.WORKERS_AI_MODEL?.trim() || DEFAULT_WORKERS_AI_MODEL;
  const bound = Boolean(env.AI && typeof env.AI.run === "function");
  return {
    configured: bound,
    model,
    note: bound
      ? `Native Cloudflare Workers AI binding active (model: ${model}). No external API key required.`
      : `Optional native Workers AI binding (env.AI) is not attached yet. Attach [ai] binding = "AI" when owner approves free-tier Workers AI fallback (default model: ${model}).`,
  };
}

function buildWorkersAiMessages(request: InferenceRequest): Array<{ role: string; content: string }> {
  const out: Array<{ role: string; content: string }> = [];
  if (request.systemInstruction?.trim()) {
    out.push({ role: "system", content: request.systemInstruction.trim() });
  }
  for (const msg of request.messages) {
    const textParts: string[] = [];
    for (const part of msg.parts) {
      if (part.type === "inline_binary") {
        throw new ProviderError(
          400,
          "AI_BAD_REQUEST",
          "Cloudflare Workers AI text adapter does not support inline binary multimodal attachments."
        );
      }
      if (part.type === "text" && part.text.trim().length > 0) {
        textParts.push(part.text);
      } else if (part.type === "function_call") {
        textParts.push("[Function call: " + part.name + " " + JSON.stringify(part.args) + "]");
      } else if (part.type === "function_response") {
        textParts.push("[Function result: " + part.name + " " + JSON.stringify(part.response) + "]");
      }
    }
    if (textParts.length > 0) {
      out.push({
        role: msg.role === "model" ? "assistant" : "user",
        content: textParts.join("\n\n"),
      });
    }
  }
  return out;
}

function extractWorkersAiText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (typeof rec.response === "string") return rec.response;
    if (typeof rec.result === "string") return rec.result;
    if (Array.isArray(rec.choices) && rec.choices.length > 0) {
      const first = rec.choices[0] as Record<string, unknown> | undefined;
      const message = first?.message as Record<string, unknown> | undefined;
      if (typeof message?.content === "string") return message.content;
    }
  }
  return "";
}

export class WorkersAiProvider implements InferenceProvider {
  readonly name = "workers_ai";

  constructor(private readonly env: Env) {}

  async generate(request: InferenceRequest): Promise<InferenceResponse> {
    const status = inspectWorkersAiConfig(this.env);
    if (!status.configured || !this.env.AI) {
      throw new ProviderError(
        503,
        "AI_NOT_CONFIGURED",
        "Cloudflare Workers AI binding (env.AI) is not attached on this deployment."
      );
    }

    const messages = buildWorkersAiMessages(request);
    if (messages.length === 0) {
      throw new ProviderError(400, "AI_BAD_REQUEST", "Workers AI request contained no text content.");
    }

    const model =
      request.model?.trim().startsWith("@cf/") ? request.model.trim() : status.model;

    const input: Record<string, unknown> = { messages };
    if (typeof request.temperature === "number" && Number.isFinite(request.temperature)) {
      input.temperature = Math.min(2, Math.max(0, request.temperature));
    }
    if (typeof request.maxOutputTokens === "number" && Number.isFinite(request.maxOutputTokens)) {
      input.max_tokens = Math.min(4096, Math.max(1, Math.round(request.maxOutputTokens)));
    }

    const startedAt = Date.now();
    let raw: unknown;
    try {
      raw = await this.env.AI.run(model, input);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Cloudflare Workers AI execution failed.";
      const lower = msg.toLowerCase();
      if (lower.includes("429") || lower.includes("rate limit")) {
        throw new ProviderError(429, "AI_RATE_LIMITED", msg, { retryable: true });
      }
      if (lower.includes("quota") || lower.includes("neuron")) {
        throw new ProviderError(429, "AI_QUOTA_EXHAUSTED", msg, { retryable: true });
      }
      throw new ProviderError(502, "AI_UPSTREAM_ERROR", msg, { retryable: true });
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const text = extractWorkersAiText(raw).trim();
    if (!text) {
      throw new ProviderError(
        502,
        "AI_UPSTREAM_ERROR",
        "Cloudflare Workers AI returned an empty response.",
        { retryable: true }
      );
    }

    let parsedJson: unknown;
    if (request.responseMimeType === "application/json") {
      try {
        parsedJson = JSON.parse(text);
      } catch {
        const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
        if (match) {
          try {
            parsedJson = JSON.parse(match[0]);
          } catch {
            // leave parsedJson undefined
          }
        }
      }
    }

    const promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    const estPromptTokens = Math.max(1, Math.ceil(promptChars / 4));
    const estCompletionTokens = Math.max(1, Math.ceil(text.length / 4));

    return {
      provider: this.name,
      model,
      text,
      parsedJson,
      finishReason: "STOP",
      usage: {
        promptTokens: estPromptTokens,
        candidatesTokens: estCompletionTokens,
        totalTokens: estPromptTokens + estCompletionTokens,
      },
      latencyMs,
    };
  }

  async *stream(request: InferenceRequest): AsyncGenerator<InferenceStreamEvent> {
    const response = await this.generate(request);
    yield {
      type: "delta",
      text: response.text,
      usage: response.usage,
      finishReason: response.finishReason,
    };
    yield { type: "done", response };
  }
}
