import {
  assessMicroworkerImageRequirement,
  buildVisionAnalysisPrompt,
  parseVisionAnalysisResponse,
} from "../ai/image-intelligence.js";
import { executeRoutedInference, RoutedOutageError } from "../ai/routed-inference.js";
import { ProviderError } from "../ai/provider.js";
import {
  estimateAiCostUsd,
  getAiSpendingSettings,
  type VisionDetailLevel,
} from "../db/ai-usage.js";
import { getAllowedGeminiModels, getAllowedOpenAiModels, getConfiguredGeminiModel } from "../env.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import {
  fetchSafeImageAsBase64,
  searchPublicImages,
  type ImageLicenseFilter,
  type ImageSourceFilter,
} from "../integrations/image-search.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_BASE64_LENGTH = Math.ceil((4 * 1024 * 1024 * 4) / 3) + 128;

export async function handleSearchImages(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const q = ctx.url.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2 || q.length > 160) {
    return jsonError(400, "INVALID_QUERY", "Query parameter 'q' must be 2 to 160 characters.");
  }

  const rawLimit = Number.parseInt(ctx.url.searchParams.get("limit") ?? "8", 10);
  const limit = Number.isInteger(rawLimit) ? Math.min(12, Math.max(1, rawLimit)) : 8;

  const rawLicense = (ctx.url.searchParams.get("license") ?? "all").trim().toLowerCase();
  const license: ImageLicenseFilter =
    rawLicense === "commercial" || rawLicense === "public_domain" ? rawLicense : "all";

  const rawSource = (ctx.url.searchParams.get("source") ?? "all").trim().toLowerCase();
  const source: ImageSourceFilter =
    rawSource === "openverse" || rawSource === "wikimedia" ? rawSource : "all";

  const bypassCache = ctx.url.searchParams.get("no_cache") === "true";

  const result = await searchPublicImages(ctx.env.DB, {
    query: q,
    limit,
    license,
    source,
    bypassCache,
    fetchImpl: ctx.fetchImpl,
  });

  return jsonOk(result);
}

export async function handleAssessImageRequirement(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    instructions?: string;
    image_hint?: string | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const assessment = assessMicroworkerImageRequirement({
    title: parsed.data.title?.trim() ?? "",
    instructions: parsed.data.instructions?.trim() ?? "",
    imageHint: parsed.data.image_hint ?? null,
  });

  return jsonOk({ assessment });
}

interface AnalyzeImageBody extends Record<string, unknown> {
  image_base64?: string | null;
  mime_type?: string | null;
  image_url?: string | null;
  prompt?: string | null;
  provider?: string | null;
  model?: string | null;
  detail?: string | null;
}

export async function handleAnalyzeImage(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<AnalyzeImageBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const body = parsed.data;
  const aiSettings = await getAiSpendingSettings(ctx.env.DB, auth.owner.ownerId, ctx.env);

  const rawProvider = (body.provider ?? "auto").trim().toLowerCase();
  const preferredProvider =
    rawProvider === "openai" || rawProvider === "gemini" ? rawProvider : null;

  const rawDetail = (body.detail ?? aiSettings.vision_default_detail).trim().toLowerCase();
  const detail: VisionDetailLevel =
    rawDetail === "high" || rawDetail === "auto" ? rawDetail : "low";

  const requestedModel = body.model?.trim() || null;
  if (requestedModel) {
    if (preferredProvider === "openai" && !getAllowedOpenAiModels(ctx.env).includes(requestedModel)) {
      return jsonError(
        400,
        "AI_MODEL_NOT_ALLOWED",
        `OpenAI model "${requestedModel}" is not allowed.`
      );
    }
    if (preferredProvider === "gemini" && !getAllowedGeminiModels(ctx.env).includes(requestedModel)) {
      return jsonError(
        400,
        "AI_MODEL_NOT_ALLOWED",
        `Gemini model "${requestedModel}" is not allowed.`
      );
    }
  }

  let base64Data = "";
  let mimeType = "";
  let sourceKind: "uploaded_base64" | "remote_url" = "uploaded_base64";
  let sourceUrl: string | null = null;

  if (typeof body.image_base64 === "string" && body.image_base64.trim().length > 0) {
    const rawMime = (body.mime_type ?? "image/jpeg").trim().toLowerCase();
    if (!VALID_IMAGE_MIME_TYPES.has(rawMime)) {
      return jsonError(
        400,
        "INVALID_IMAGE_TYPE",
        "Unsupported image mime_type. Use image/jpeg, image/png, image/webp, or image/gif."
      );
    }
    const stripped = body.image_base64.trim().replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
    if (stripped.length > MAX_BASE64_LENGTH) {
      return jsonError(413, "IMAGE_TOO_LARGE", "Image payload exceeds the 4 MB safety limit.");
    }
    base64Data = stripped;
    mimeType = rawMime;
  } else if (typeof body.image_url === "string" && body.image_url.trim().length > 0) {
    sourceKind = "remote_url";
    try {
      const downloaded = await fetchSafeImageAsBase64(body.image_url.trim(), ctx.fetchImpl);
      if (!VALID_IMAGE_MIME_TYPES.has(downloaded.mimeType)) {
        return jsonError(
          400,
          "INVALID_IMAGE_TYPE",
          `Fetched image type "${downloaded.mimeType}" is not supported for vision analysis.`
        );
      }
      base64Data = downloaded.base64;
      mimeType = downloaded.mimeType;
      sourceUrl = downloaded.safeUrl;
    } catch (err) {
      return jsonError(
        400,
        "IMAGE_FETCH_FAILED",
        err instanceof Error ? err.message : "Failed to fetch image safely."
      );
    }
  } else {
    return jsonError(
      400,
      "MISSING_IMAGE",
      "Provide either image_base64 or a safe public HTTPS image_url."
    );
  }

  const visionPrompt = buildVisionAnalysisPrompt(body.prompt);
  const modelForRequest =
    requestedModel ??
    (preferredProvider === "openai"
      ? aiSettings.preferred_openai_model
      : getConfiguredGeminiModel(ctx.env));

  try {
    const routed = await executeRoutedInference(
      ctx.env,
      {
        model: modelForRequest,
        systemInstruction:
          "You are ACI's careful visual inspection engine. Extract only clearly visible facts, text, and objects. Return strict JSON.",
        messages: [
          {
            role: "user",
            parts: [
              {
                type: "inline_binary",
                mimeType,
                dataBase64: base64Data,
                imageDetail: detail,
              },
              { type: "text", text: visionPrompt },
            ],
          },
        ],
        temperature: 0.1,
        maxOutputTokens: 1024,
        responseMimeType: "application/json",
      },
      {
        ownerId: auth.owner.ownerId,
        promptText: body.prompt?.trim() || "Analyze image contents and extract visible text",
        taskType: "multimodal",
        requiresMultimodal: true,
        requiresJson: true,
        allowPaidProviders: aiSettings.openai_paid_enabled,
        preferredProviderId: preferredProvider,
        imageDetail: detail,
        operation: "image_analyze",
        queueOnOutage: false,
        fetchImpl: ctx.fetchImpl,
        signal: ctx.request.signal,
      }
    );

    const analysis = parseVisionAnalysisResponse(
      routed.response.text,
      routed.response.parsedJson
    );
    const estimatedCostUsd = estimateAiCostUsd(
      routed.response.provider,
      routed.response.model,
      routed.response.usage.promptTokens,
      routed.response.usage.candidatesTokens
    );

    return jsonOk({
      source_kind: sourceKind,
      source_url: sourceUrl,
      provider: routed.response.provider,
      model: routed.response.model,
      image_detail: detail,
      analysis,
      usage: {
        prompt_tokens: routed.response.usage.promptTokens,
        candidates_tokens: routed.response.usage.candidatesTokens,
        total_tokens: routed.response.usage.totalTokens,
      },
      estimated_cost_usd: estimatedCostUsd,
      latency_ms: routed.response.latencyMs,
      routing_decision: routed.routing,
    });
  } catch (err) {
    if (err instanceof RoutedOutageError) {
      return jsonError(err.httpStatus, err.code, err.message);
    }
    if (err instanceof ProviderError) {
      const headers: Record<string, string> | undefined =
        err.options?.retryAfterSeconds !== undefined
          ? { "Retry-After": String(err.options.retryAfterSeconds) }
          : undefined;
      return jsonError(err.httpStatus, err.code, err.message, headers);
    }
    throw err;
  }
}
