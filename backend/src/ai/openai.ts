import {
  getAllowedOpenAiModels,
  getConfiguredOpenAiModel,
  type Env,
} from "../env.js";
import {
  ProviderError,
  type InferenceMessage,
  type InferenceProvider,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
} from "./provider.js";

const OPENAI_API_ENDPOINT = "https://api.openai.com/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 28_000;
const ALLOWED_VISION_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type OpenAiContentPart =
  | { type: "text"; text: string }
  | {
      type: "image_url";
      image_url: {
        url: string;
        detail: "low" | "high" | "auto";
      };
    };

interface OpenAiChatMessage {
  role: "system" | "user" | "assistant";
  content: string | OpenAiContentPart[];
}

interface OpenAiCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string; code?: string; type?: string };
}

function redactSecret(text: string, apiKey: string): string {
  let out = text;
  if (apiKey.length >= 4) {
    out = out.split(apiKey).join("[REDACTED_KEY]");
  }
  out = out.replace(/sk-[A-Za-z0-9_-]{12,}/g, "[REDACTED_KEY]");
  return out;
}

function toOpenAiMessages(request: InferenceRequest): OpenAiChatMessage[] {
  const out: OpenAiChatMessage[] = [];
  if (request.systemInstruction?.trim()) {
    out.push({ role: "system", content: request.systemInstruction.trim() });
  }

  for (const msg of request.messages as InferenceMessage[]) {
    const hasBinary = msg.parts.some((p) => p.type === "inline_binary");
    if (!hasBinary) {
      const combined = msg.parts
        .map((p) => p.type === "text" ? p.text : p.type === "function_call" ? "[Function call: " + p.name + " " + JSON.stringify(p.args) + "]" : p.type === "function_response" ? "[Function result: " + p.name + " " + JSON.stringify(p.response) + "]" : "")
        .filter((t) => t.length > 0)
        .join("\n\n");
      out.push({
        role: msg.role === "model" ? "assistant" : "user",
        content: combined,
      });
      continue;
    }

    const parts: OpenAiContentPart[] = [];
    for (const part of msg.parts) {
      if (part.type === "text") {
        if (part.text.trim().length > 0) {
          parts.push({ type: "text", text: part.text });
        }
      } else if (part.type === "inline_binary") {
        const mime = part.mimeType.trim().toLowerCase();
        if (!ALLOWED_VISION_MIMES.has(mime)) {
          throw new ProviderError(
            400,
            "AI_BAD_REQUEST",
            `OpenAI vision supports JPEG, PNG, WEBP, and GIF images (got "${mime}").`
          );
        }
        const detail = part.imageDetail ?? "low";
        parts.push({
          type: "image_url",
          image_url: {
            url: `data:${mime};base64,${part.dataBase64}`,
            detail,
          },
        });
      } else if (part.type === "function_call") {
        parts.push({ type: "text", text: "[Function call: " + part.name + " " + JSON.stringify(part.args) + "]" });
      } else if (part.type === "function_response") {
        parts.push({ type: "text", text: "[Function result: " + part.name + " " + JSON.stringify(part.response) + "]" });
      }
    }
    out.push({ role: msg.role === "model" ? "assistant" : "user", content: parts });
  }

  return out;
}

async function mapOpenAiHttpError(res: Response, apiKey: string): Promise<ProviderError> {
  const retryAfterRaw = Number(res.headers.get("retry-after"));
  const retryAfterSeconds =
    Number.isFinite(retryAfterRaw) && retryAfterRaw > 0 ? retryAfterRaw : undefined;

  let message = `OpenAI API returned HTTP ${res.status}.`;
  let errorCode = "";
  try {
    const parsed = (await res.json()) as OpenAiCompletionResponse;
    if (parsed.error?.message) {
      message = redactSecret(parsed.error.message, apiKey).slice(0, 320);
    }
    errorCode = parsed.error?.code ?? parsed.error?.type ?? "";
  } catch {
    // Keep generic HTTP error message
  }

  if (res.status === 401 || res.status === 403) {
    return new ProviderError(
      502,
      "AI_UNAUTHORIZED",
      `OpenAI authentication failed: ${message}`,
      { retryable: false }
    );
  }
  if (res.status === 429) {
    const isQuota =
      errorCode === "insufficient_quota" ||
      message.toLowerCase().includes("quota") ||
      message.toLowerCase().includes("billing");
    return new ProviderError(
      429,
      isQuota ? "AI_QUOTA_EXHAUSTED" : "AI_RATE_LIMITED",
      message,
      { retryable: !isQuota, retryAfterSeconds }
    );
  }
  if (res.status === 400 || res.status === 404) {
    return new ProviderError(400, "AI_BAD_REQUEST", message, { retryable: false });
  }
  return new ProviderError(502, "AI_UPSTREAM_ERROR", message, { retryable: res.status >= 500 });
}

export class OpenAiProvider implements InferenceProvider {
  readonly name = "openai";

  constructor(private readonly env: Env) {}

  private requireKeyAndModel(requestedModel?: string): { apiKey: string; model: string } {
    const apiKey = this.env.OPENAI_API_KEY?.trim() ?? "";
    if (!apiKey) {
      throw new ProviderError(
        503,
        "AI_NOT_CONFIGURED",
        "OpenAI is not configured on this Worker. Set the OPENAI_API_KEY secret via Cloudflare Dashboard or wrangler secret put."
      );
    }

    const allowed = getAllowedOpenAiModels(this.env);
    const model = requestedModel?.trim() || getConfiguredOpenAiModel(this.env);
    if (!allowed.includes(model)) {
      throw new ProviderError(
        400,
        "AI_MODEL_NOT_ALLOWED",
        `OpenAI model "${model}" is not allowed. Allowed models: ${allowed.join(", ")}.`
      );
    }
    return { apiKey, model };
  }

  private buildBody(request: InferenceRequest, model: string, stream: boolean): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model,
      messages: toOpenAiMessages(request),
      stream,
    };
    if (stream) {
      body.stream_options = { include_usage: true };
    }
    if (typeof request.temperature === "number" && Number.isFinite(request.temperature)) {
      body.temperature = Math.min(2, Math.max(0, request.temperature));
    }
    if (typeof request.maxOutputTokens === "number" && Number.isInteger(request.maxOutputTokens)) {
      body.max_completion_tokens = Math.min(4096, Math.max(16, request.maxOutputTokens));
    }
    if (request.responseMimeType === "application/json") {
      body.response_format = { type: "json_object" };
    }
    return body;
  }

  async generate(
    request: InferenceRequest,
    options?: { fetchImpl?: typeof fetch; signal?: AbortSignal }
  ): Promise<InferenceResponse> {
    const { apiKey, model } = this.requireKeyAndModel(request.model);
    const fetchFn = options?.fetchImpl ?? fetch;
    const body = this.buildBody(request, model, false);

    const controller = new AbortController();
    const timeoutMs = Math.min(60_000, Math.max(2_000, request.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (options?.signal) {
      options.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const startedAt = Date.now();
    try {
      const res = await fetchFn(OPENAI_API_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (!res.ok) {
        throw await mapOpenAiHttpError(res, apiKey);
      }

      const rawText = await res.text();
      let payload: OpenAiCompletionResponse;
      try {
        payload = JSON.parse(rawText) as OpenAiCompletionResponse;
      } catch {
        throw new ProviderError(502, "AI_UPSTREAM_ERROR", "OpenAI returned malformed JSON.");
      }

      const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
      let parsedJson: unknown;
      if (request.responseMimeType === "application/json" && text) {
        try {
          parsedJson = JSON.parse(text);
        } catch {
          parsedJson = undefined;
        }
      }

      const promptTokens = Number(payload.usage?.prompt_tokens ?? 0);
      const candidatesTokens = Number(payload.usage?.completion_tokens ?? 0);
      const totalTokens = Number(payload.usage?.total_tokens ?? promptTokens + candidatesTokens);

      return {
        provider: this.name,
        model: payload.model?.trim() || model,
        text,
        parsedJson,
        finishReason: payload.choices?.[0]?.finish_reason ?? null,
        usage: {
          promptTokens,
          candidatesTokens,
          totalTokens,
        },
        latencyMs,
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ProviderError(504, "AI_TIMEOUT", "OpenAI API request timed out.", {
          retryable: true,
        });
      }
      const msg = redactSecret(err instanceof Error ? err.message : "Network error", apiKey);
      throw new ProviderError(502, "AI_UPSTREAM_ERROR", `OpenAI request failed: ${msg}`, {
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async *stream(
    request: InferenceRequest,
    options?: { fetchImpl?: typeof fetch; signal?: AbortSignal }
  ): AsyncGenerator<InferenceStreamEvent> {
    const { apiKey, model } = this.requireKeyAndModel(request.model);
    const fetchFn = options?.fetchImpl ?? fetch;
    const body = this.buildBody(request, model, true);

    const controller = new AbortController();
    const timeoutMs = Math.min(60_000, Math.max(2_000, request.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (options?.signal) {
      options.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const startedAt = Date.now();
    try {
      const res = await fetchFn(OPENAI_API_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw await mapOpenAiHttpError(res, apiKey);
      }
      if (!res.body) {
        throw new ProviderError(502, "AI_UPSTREAM_ERROR", "OpenAI stream response body was empty.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";
      let finishReason: string | null = null;
      let resolvedModel = model;
      let promptTokens = 0;
      let candidatesTokens = 0;
      let totalTokens = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") continue;
          try {
            const chunk = JSON.parse(dataStr) as {
              model?: string;
              choices?: Array<{
                delta?: { content?: string | null };
                finish_reason?: string | null;
              }>;
              usage?: {
                prompt_tokens?: number;
                completion_tokens?: number;
                total_tokens?: number;
              };
            };
            if (chunk.model) resolvedModel = chunk.model;
            const deltaText = chunk.choices?.[0]?.delta?.content ?? "";
            if (deltaText) {
              fullText += deltaText;
              yield { type: "delta", text: deltaText };
            }
            if (chunk.choices?.[0]?.finish_reason) {
              finishReason = chunk.choices[0].finish_reason;
            }
            if (chunk.usage) {
              promptTokens = Number(chunk.usage.prompt_tokens ?? promptTokens);
              candidatesTokens = Number(chunk.usage.completion_tokens ?? candidatesTokens);
              totalTokens = Number(chunk.usage.total_tokens ?? promptTokens + candidatesTokens);
            }
          } catch {
            // Skip malformed SSE frames
          }
        }
      }

      yield {
        type: "done",
        response: {
          provider: this.name,
          model: resolvedModel,
          text: fullText,
          finishReason,
          usage: {
            promptTokens,
            candidatesTokens,
            totalTokens,
          },
          latencyMs: Math.max(0, Date.now() - startedAt),
        },
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ProviderError(504, "AI_TIMEOUT", "OpenAI stream timed out.", { retryable: true });
      }
      const msg = redactSecret(err instanceof Error ? err.message : "Network error", apiKey);
      throw new ProviderError(502, "AI_UPSTREAM_ERROR", `OpenAI stream failed: ${msg}`, {
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
