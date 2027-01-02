import type { Env } from "../env.js";
import {
  ProviderError,
  type InferenceProvider,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
} from "./provider.js";

const DEFAULT_TIMEOUT_MS = 25_000;
const BLOCKED_HOST_PATTERNS: ReadonlyArray<RegExp> = [
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^metadata\.google\.internal$/i,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
];

export interface OpenAiCompatibleConfig {
  configured: boolean;
  baseUrl: string | null;
  model: string | null;
  hasApiKey: boolean;
  validationError: string | null;
}

export function validateOpenAiCompatibleBaseUrl(rawUrl: string): {
  ok: boolean;
  normalized?: string;
  error?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid OPENAI_COMPATIBLE_BASE_URL format." };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";

  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    return {
      ok: false,
      error: "OPENAI_COMPATIBLE_BASE_URL must use HTTPS (or HTTP only for localhost).",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "OPENAI_COMPATIBLE_BASE_URL must not embed credentials in the URL.",
    };
  }

  if (!isLoopback && BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    return {
      ok: false,
      error: "OPENAI_COMPATIBLE_BASE_URL cannot target private or link-local metadata addresses.",
    };
  }

  const normalized = parsed.toString().replace(/\/+$/, "");
  return { ok: true, normalized };
}

export function inspectOpenAiCompatibleConfig(env: Env): OpenAiCompatibleConfig {
  const rawUrl = env.OPENAI_COMPATIBLE_BASE_URL?.trim() ?? "";
  const model = env.OPENAI_COMPATIBLE_MODEL?.trim() ?? "";
  const apiKey = env.OPENAI_COMPATIBLE_API_KEY?.trim() ?? "";

  if (!rawUrl) {
    return {
      configured: false,
      baseUrl: null,
      model: model || null,
      hasApiKey: apiKey.length > 0,
      validationError: null,
    };
  }

  const urlCheck = validateOpenAiCompatibleBaseUrl(rawUrl);
  if (!urlCheck.ok) {
    return {
      configured: false,
      baseUrl: null,
      model: model || null,
      hasApiKey: apiKey.length > 0,
      validationError: urlCheck.error ?? "Invalid endpoint URL.",
    };
  }

  if (!model) {
    return {
      configured: false,
      baseUrl: urlCheck.normalized ?? null,
      model: null,
      hasApiKey: apiKey.length > 0,
      validationError: "OPENAI_COMPATIBLE_MODEL is required when OPENAI_COMPATIBLE_BASE_URL is set.",
    };
  }

  return {
    configured: true,
    baseUrl: urlCheck.normalized ?? null,
    model,
    hasApiKey: apiKey.length > 0,
    validationError: null,
  };
}

function redactSecret(text: string, secret?: string): string {
  const cleaned = secret?.trim();
  if (!cleaned || cleaned.length < 4) return text;
  return text.split(cleaned).join("[REDACTED]");
}

interface OpenAiChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface OpenAiChatCompletionPayload {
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
  error?: { message?: string };
}

export class OpenAiCompatibleProvider implements InferenceProvider {
  readonly name = "openai_compatible";

  constructor(private readonly env: Env) {}

  async generate(
    request: InferenceRequest,
    options?: { fetchImpl?: typeof fetch; signal?: AbortSignal }
  ): Promise<InferenceResponse> {
    const config = inspectOpenAiCompatibleConfig(this.env);
    if (!config.configured || !config.baseUrl || !config.model) {
      throw new ProviderError(
        503,
        "AI_NOT_CONFIGURED",
        config.validationError ??
          "OpenAI-compatible provider is not configured (set OPENAI_COMPATIBLE_BASE_URL and OPENAI_COMPATIBLE_MODEL)."
      );
    }

    const fetchFn = options?.fetchImpl ?? fetch;
    const messages: OpenAiChatMessage[] = [];
    if (request.systemInstruction?.trim()) {
      messages.push({ role: "system", content: request.systemInstruction.trim() });
    }

    for (const msg of request.messages) {
      const textParts: string[] = [];
      for (const part of msg.parts) {
        if (part.type === "text") {
          textParts.push(part.text);
        } else if (part.type === "inline_binary") {
          throw new ProviderError(
            400,
            "AI_BAD_REQUEST",
            "Inline binary multimodal parts are not supported by the OpenAI-compatible text adapter."
          );
        } else if (part.type === "function_call") {
          textParts.push("[Function call: " + part.name + " " + JSON.stringify(part.args) + "]");
        } else {
          textParts.push("[Function result: " + part.name + " " + JSON.stringify(part.response) + "]");
        }
      }
      messages.push({
        role: msg.role === "model" ? "assistant" : "user",
        content: textParts.join("\n\n"),
      });
    }

    const effectiveModel = request.model?.trim() || config.model;
    const endpoint = config.baseUrl.endsWith("/v1")
      ? `${config.baseUrl}/chat/completions`
      : `${config.baseUrl}/v1/chat/completions`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const apiKey = this.env.OPENAI_COMPATIBLE_API_KEY?.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: effectiveModel,
      messages,
      stream: false,
    };
    if (typeof request.temperature === "number") body.temperature = request.temperature;
    if (typeof request.maxOutputTokens === "number") body.max_tokens = request.maxOutputTokens;
    if (request.responseMimeType === "application/json") {
      body.response_format = { type: "json_object" };
    }

    const controller = new AbortController();
    const timeoutMs = Math.min(60_000, Math.max(2_000, request.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (options?.signal) {
      options.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const startedAt = Date.now();
    try {
      const resp = await fetchFn(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const rawText = await resp.text();

      if (!resp.ok) {
        const redactedMsg = redactSecret(rawText.slice(0, 300), apiKey);
        if (resp.status === 401 || resp.status === 403) {
          throw new ProviderError(401, "AI_UNAUTHORIZED", `OpenAI-compatible endpoint rejected credentials: ${redactedMsg}`);
        }
        if (resp.status === 429) {
          const retryAfter = Number.parseInt(resp.headers.get("Retry-After") ?? "", 10);
          throw new ProviderError(
            429,
            "AI_RATE_LIMITED",
            "OpenAI-compatible endpoint rate limit reached.",
            { retryable: true, retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined }
          );
        }
        throw new ProviderError(
          resp.status >= 500 ? 502 : 400,
          resp.status >= 500 ? "AI_UPSTREAM_ERROR" : "AI_BAD_REQUEST",
          `OpenAI-compatible endpoint returned HTTP ${resp.status}: ${redactedMsg}`,
          { retryable: resp.status >= 500 }
        );
      }

      let payload: OpenAiChatCompletionPayload;
      try {
        payload = JSON.parse(rawText) as OpenAiChatCompletionPayload;
      } catch {
        throw new ProviderError(502, "AI_UPSTREAM_ERROR", "OpenAI-compatible endpoint returned invalid JSON.");
      }

      const content = payload.choices?.[0]?.message?.content?.trim() ?? "";
      let parsedJson: unknown;
      if (request.responseMimeType === "application/json" && content) {
        try {
          parsedJson = JSON.parse(content);
        } catch {
          parsedJson = undefined;
        }
      }

      const promptTokens = Number(payload.usage?.prompt_tokens ?? 0);
      const candidatesTokens = Number(payload.usage?.completion_tokens ?? 0);
      const totalTokens = Number(payload.usage?.total_tokens ?? promptTokens + candidatesTokens);

      return {
        provider: this.name,
        model: payload.model?.trim() || effectiveModel,
        text: content,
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
        throw new ProviderError(504, "AI_TIMEOUT", "OpenAI-compatible endpoint timed out.", {
          retryable: true,
        });
      }
      const msg = redactSecret(err instanceof Error ? err.message : "Network error", apiKey);
      throw new ProviderError(502, "AI_UPSTREAM_ERROR", `OpenAI-compatible request failed: ${msg}`, {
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
    // Non-SSE fallback stream emits complete response as a single delta + done event honestly
    const response = await this.generate(request, options);
    if (response.text) {
      yield { type: "delta", text: response.text };
    }
    yield { type: "done", response };
  }
}
