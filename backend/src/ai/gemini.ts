import {
  getAllowedGeminiModels,
  getConfiguredGeminiModel,
  type Env,
} from "../env.js";
import {
  ProviderError,
  type InferenceMessage,
  type InferencePart,
  type InferenceProvider,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
  type InferenceUsage,
} from "./provider.js";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_TIMEOUT_MS = 28_000;

interface GeminiPartPayload {
  text?: string;
  inline_data?: {
    mime_type: string;
    data: string;
  };
  functionCall?: { name: string; args: Record<string, unknown>; thoughtSignature?: string };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiGenerateContentPayload {
  systemInstruction?: {
    parts: Array<{ text: string }>;
  };
  contents: Array<{
    role: "user" | "model";
    parts: GeminiPartPayload[];
  }>;
  tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>;
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
  };
}

interface GeminiCandidateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name?: string; args?: Record<string, unknown>; thoughtSignature?: string } }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toGeminiParts(parts: InferencePart[]): GeminiPartPayload[] {
  return parts.map((p) => {
    if (p.type === "text") return { text: p.text };
    if (p.type === "inline_binary") {
      return { inline_data: { mime_type: p.mimeType, data: p.dataBase64 } };
    }
    if (p.type === "function_call") {
      return { functionCall: { name: p.name, args: p.args, thoughtSignature: p.thoughtSignature } };
    }
    return { functionResponse: { name: p.name, response: p.response } };
  });
}

function buildGeminiPayload(request: InferenceRequest): GeminiGenerateContentPayload {
  const payload: GeminiGenerateContentPayload = {
    contents: request.messages.map((msg: InferenceMessage) => ({
      role: msg.role,
      parts: toGeminiParts(msg.parts),
    })),
  };

  if (request.systemInstruction && request.systemInstruction.trim().length > 0) {
    payload.systemInstruction = {
      parts: [{ text: request.systemInstruction.trim() }],
    };
  }

  if (request.tools && request.tools.length > 0) payload.tools = request.tools;

  const genCfg: NonNullable<GeminiGenerateContentPayload["generationConfig"]> = {};
  if (typeof request.temperature === "number" && Number.isFinite(request.temperature)) {
    genCfg.temperature = Math.min(2, Math.max(0, request.temperature));
  }
  if (typeof request.maxOutputTokens === "number" && Number.isInteger(request.maxOutputTokens)) {
    genCfg.maxOutputTokens = Math.min(8192, Math.max(1, request.maxOutputTokens));
  }
  if (request.responseMimeType === "application/json") {
    genCfg.responseMimeType = "application/json";
    if (request.responseSchema) {
      genCfg.responseSchema = request.responseSchema;
    }
  }
  if (Object.keys(genCfg).length > 0) {
    payload.generationConfig = genCfg;
  }

  return payload;
}

function extractCandidateText(data: GeminiCandidateResponse): {
  text: string;
  finishReason: string | null;
  blockReason: string | null;
  usage: InferenceUsage;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
} {
  const candidate = data.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const text = parts
    .filter((p) => p.thought !== true)
    .map((p) => p.text ?? "")
    .join("");
  const usage: InferenceUsage = {
    promptTokens: Number(data.usageMetadata?.promptTokenCount ?? 0),
    candidatesTokens: Number(data.usageMetadata?.candidatesTokenCount ?? 0),
    totalTokens: Number(data.usageMetadata?.totalTokenCount ?? 0),
  };
  return {
    text,
    finishReason: candidate?.finishReason ?? null,
    blockReason: data.promptFeedback?.blockReason ?? null,
    toolCalls: parts.flatMap((part) =>
      part.functionCall && typeof part.functionCall.name === "string"
        ? [{ name: part.functionCall.name, args: part.functionCall.args ?? {}, thoughtSignature: part.functionCall.thoughtSignature }]
        : []
    ),
    usage,
  };
}

function sanitizeUpstreamMessage(raw: string, apiKey: string): string {
  // Defense-in-depth: never accidentally echo the secret even if upstream reflects headers
  return raw.replaceAll(apiKey, "[REDACTED_KEY]");
}

async function mapGeminiHttpError(res: Response, apiKey: string): Promise<ProviderError> {
  const retryAfterRaw = Number(res.headers.get("retry-after"));
  const retryAfterSeconds =
    Number.isFinite(retryAfterRaw) && retryAfterRaw > 0 ? retryAfterRaw : undefined;

  let message = `Gemini upstream returned HTTP ${res.status}.`;
  let upstreamStatus = "";
  try {
    const json = (await res.json()) as {
      error?: { status?: string; message?: string };
    };
    if (json.error?.message) {
      message = sanitizeUpstreamMessage(json.error.message, apiKey);
    }
    upstreamStatus = json.error?.status ?? "";
  } catch {
    // Ignore parse failure and keep default HTTP message
  }

  if (res.status === 401 || res.status === 403) {
    return new ProviderError(
      502,
      "AI_UNAUTHORIZED",
      `Gemini authentication or permission failed: ${message}`,
      { retryable: false }
    );
  }
  if (res.status === 429) {
    const isQuota =
      upstreamStatus === "RESOURCE_EXHAUSTED" &&
      message.toLowerCase().includes("quota");
    return new ProviderError(
      429,
      isQuota ? "AI_QUOTA_EXHAUSTED" : "AI_RATE_LIMITED",
      message,
      { retryable: !isQuota, retryAfterSeconds }
    );
  }
  if (res.status === 400) {
    return new ProviderError(400, "AI_BAD_REQUEST", message, { retryable: false });
  }
  return new ProviderError(
    res.status >= 500 ? 502 : res.status,
    "AI_UPSTREAM_ERROR",
    message,
    {
      retryable: res.status >= 500,
      retryAfterSeconds,
    }
  );
}

function createCombinedAbortSignal(timeoutMs: number, callerSignal?: AbortSignal): {
  signal: AbortSignal;
  wasTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Request timed out"));
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    },
  };
}

export class GeminiProvider implements InferenceProvider {
  readonly name = "gemini";

  private readonly apiKey: string;
  private readonly defaultModel: string;
  private readonly allowedModels: string[];
  private readonly retryDelayMs: number;

  constructor(
    env: Env,
    options?: {
      retryDelayMs?: number;
    }
  ) {
    this.apiKey = env.GEMINI_API_KEY?.trim() ?? "";
    this.defaultModel = getConfiguredGeminiModel(env);
    this.allowedModels = getAllowedGeminiModels(env);
    this.retryDelayMs = options?.retryDelayMs ?? 200;
  }

  private assertConfiguredAndModel(model: string): string {
    if (!this.apiKey) {
      throw new ProviderError(
        503,
        "AI_NOT_CONFIGURED",
        "GEMINI_API_KEY Worker secret is not configured. Configure it via wrangler secret put GEMINI_API_KEY."
      );
    }
    const targetModel = model.trim() || this.defaultModel;
    if (!this.allowedModels.includes(targetModel)) {
      throw new ProviderError(
        400,
        "AI_MODEL_NOT_ALLOWED",
        `Model "${targetModel}" is not enabled on this ACI deployment. Allowed models: ${this.allowedModels.join(
          ", "
        )}.`
      );
    }
    return targetModel;
  }

  async generate(
    request: InferenceRequest,
    options?: {
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
    }
  ): Promise<InferenceResponse> {
    const model = this.assertConfiguredAndModel(request.model);
    const fetchImpl = options?.fetchImpl ?? fetch;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const payload = buildGeminiPayload(request);
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;

    const startedAt = Date.now();
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const abortControl = createCombinedAbortSignal(timeoutMs, options?.signal);
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify(payload),
          signal: abortControl.signal,
        });
      } catch (err) {
        abortControl.cleanup();
        if (abortControl.wasTimedOut() || (err instanceof Error && err.name === "AbortError")) {
          throw new ProviderError(
            504,
            "AI_TIMEOUT",
            `Gemini inference exceeded timeout of ${timeoutMs}ms or was aborted.`,
            { retryable: false }
          );
        }
        if (attempt < maxAttempts) {
          await sleep(this.retryDelayMs * attempt);
          continue;
        }
        throw new ProviderError(
          502,
          "AI_UPSTREAM_ERROR",
          err instanceof Error ? sanitizeUpstreamMessage(err.message, this.apiKey) : "Gemini request failed.",
          { retryable: true }
        );
      } finally {
        abortControl.cleanup();
      }

      if (res.ok) {
        const data = (await res.json()) as GeminiCandidateResponse;
        const extracted = extractCandidateText(data);

        if (!extracted.text && extracted.blockReason) {
          throw new ProviderError(
            422,
            "AI_CONTENT_BLOCKED",
            `Gemini declined to answer (${extracted.blockReason}).`
          );
        }

        let parsedJson: unknown = undefined;
        if (request.responseMimeType === "application/json" && extracted.text.trim().length > 0) {
          try {
            parsedJson = JSON.parse(extracted.text);
          } catch {
            throw new ProviderError(
              502,
              "AI_UPSTREAM_ERROR",
              "Gemini returned non-JSON output despite JSON schema mode."
            );
          }
        }

        return {
          provider: this.name,
          model,
          text: extracted.text,
          parsedJson,
          finishReason: extracted.finishReason,
          toolCalls: extracted.toolCalls,
          usage: extracted.usage,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      }

      const mappedErr = await mapGeminiHttpError(res, this.apiKey);
      if (attempt < maxAttempts && mappedErr.options?.retryable) {
        const delayMs = mappedErr.options.retryAfterSeconds
          ? Math.min(mappedErr.options.retryAfterSeconds * 1000, 2000)
          : this.retryDelayMs * attempt;
        await sleep(delayMs);
        continue;
      }
      throw mappedErr;
    }

    throw new ProviderError(502, "AI_UPSTREAM_ERROR", "Gemini exhausted retry attempts.");
  }

  async *stream(
    request: InferenceRequest,
    options?: {
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
    }
  ): AsyncGenerator<InferenceStreamEvent> {
    const model = this.assertConfiguredAndModel(request.model);
    const fetchImpl = options?.fetchImpl ?? fetch;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const payload = buildGeminiPayload(request);
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const startedAt = Date.now();
    const abortControl = createCombinedAbortSignal(timeoutMs, options?.signal);

    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify(payload),
        signal: abortControl.signal,
      });
    } catch (err) {
      abortControl.cleanup();
      if (abortControl.wasTimedOut() || (err instanceof Error && err.name === "AbortError")) {
        throw new ProviderError(
          504,
          "AI_TIMEOUT",
          `Gemini stream exceeded timeout of ${timeoutMs}ms or was aborted.`
        );
      }
      throw new ProviderError(
        502,
        "AI_UPSTREAM_ERROR",
        err instanceof Error ? sanitizeUpstreamMessage(err.message, this.apiKey) : "Gemini stream failed."
      );
    }

    if (!res.ok) {
      abortControl.cleanup();
      throw await mapGeminiHttpError(res, this.apiKey);
    }
    if (!res.body) {
      abortControl.cleanup();
      throw new ProviderError(502, "AI_UPSTREAM_ERROR", "Gemini streaming response had no body.");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    let finishReason: string | null = null;
    let lastUsage: InferenceUsage = {
      promptTokens: 0,
      candidatesTokens: 0,
      totalTokens: 0,
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex: number;
        while ((newlineIndex = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
          buffer = buffer.slice(newlineIndex + 1);
          if (!line.startsWith("data:")) continue;
          const rawJson = line.slice(5).trim();
          if (!rawJson || rawJson === "[DONE]") continue;

          let parsed: GeminiCandidateResponse;
          try {
            parsed = JSON.parse(rawJson) as GeminiCandidateResponse;
          } catch {
            continue;
          }
          const chunk = extractCandidateText(parsed);
          if (chunk.usage.totalTokens > 0 || chunk.usage.promptTokens > 0) {
            lastUsage = chunk.usage;
          }
          if (chunk.finishReason) {
            finishReason = chunk.finishReason;
          }
          if (chunk.text.length > 0) {
            fullText += chunk.text;
            yield {
              type: "delta",
              text: chunk.text,
              usage: lastUsage,
              finishReason,
            };
          }
        }
      }
    } catch (err) {
      if (abortControl.wasTimedOut() || (err instanceof Error && err.name === "AbortError")) {
        throw new ProviderError(
          504,
          "AI_TIMEOUT",
          `Gemini stream exceeded timeout of ${timeoutMs}ms or was aborted.`
        );
      }
      throw new ProviderError(
        502,
        "AI_UPSTREAM_ERROR",
        err instanceof Error ? sanitizeUpstreamMessage(err.message, this.apiKey) : "Gemini stream aborted."
      );
    } finally {
      abortControl.cleanup();
      reader.releaseLock();
    }

    let parsedJson: unknown = undefined;
    if (request.responseMimeType === "application/json" && fullText.trim().length > 0) {
      try {
        parsedJson = JSON.parse(fullText);
      } catch {
        // Leave undefined if partial JSON
      }
    }

    yield {
      type: "done",
      response: {
        provider: this.name,
        model,
        text: fullText,
        parsedJson,
        finishReason,
        usage: lastUsage,
        latencyMs: Math.max(1, Date.now() - startedAt),
      },
    };
  }
}
