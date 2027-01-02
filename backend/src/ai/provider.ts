export type InferenceRole = "user" | "model";

export type InferencePart =
  | { type: "text"; text: string }
  | {
      type: "inline_binary";
      mimeType: string;
      dataBase64: string;
      imageDetail?: "low" | "high" | "auto";
    }
  | { type: "function_call"; name: string; args: Record<string, unknown>; thoughtSignature?: string }
  | { type: "function_response"; name: string; response: Record<string, unknown> };

export interface InferenceMessage {
  role: InferenceRole;
  parts: InferencePart[];
}

export interface InferenceUsage {
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
}

export interface InferenceRequest {
  model: string;
  systemInstruction?: string;
  messages: InferenceMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "text/plain" | "application/json";
  responseSchema?: Record<string, unknown>;
  tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>;
  timeoutMs?: number;
}

export interface InferenceResponse {
  provider: string;
  model: string;
  text: string;
  parsedJson?: unknown;
  finishReason: string | null;
  toolCalls?: Array<{ name: string; args: Record<string, unknown>; thoughtSignature?: string }>;
  usage: InferenceUsage;
  latencyMs: number;
}

export type InferenceStreamEvent =
  | {
      type: "delta";
      text: string;
      usage?: InferenceUsage;
      finishReason?: string | null;
    }
  | {
      type: "done";
      response: InferenceResponse;
    };

export type ProviderErrorCode =
  | "AI_NOT_CONFIGURED"
  | "AI_MODEL_NOT_ALLOWED"
  | "AI_UNAUTHORIZED"
  | "AI_RATE_LIMITED"
  | "AI_QUOTA_EXHAUSTED"
  | "AI_TIMEOUT"
  | "AI_BAD_REQUEST"
  | "AI_CONTENT_BLOCKED"
  | "AI_PAID_USAGE_DISABLED"
  | "AI_SPENDING_LIMIT_REACHED"
  | "AI_UPSTREAM_ERROR";

export class ProviderError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly options?: {
      retryable?: boolean;
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface InferenceProvider {
  readonly name: string;
  generate(
    request: InferenceRequest,
    options?: {
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
    }
  ): Promise<InferenceResponse>;

  stream(
    request: InferenceRequest,
    options?: {
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
    }
  ): AsyncGenerator<InferenceStreamEvent>;
}
