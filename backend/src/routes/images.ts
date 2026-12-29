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
    rawSource === "openverse" || rawSource === "wikimedia" || rawSource === "nasa" || rawSource === "loc" ? rawSource : "all";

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

export async function handleSearchImagesStream(ctx: RouteContext): Promise<Response> {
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
    rawSource === "openverse" || rawSource === "wikimedia" || rawSource === "nasa" || rawSource === "loc"
      ? rawSource
      : "all";

  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (cancelled) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cancelled = true;
        }
      };
      void (async () => {
        try {
          const result = await searchPublicImages(ctx.env.DB, {
            query: q,
            limit,
            license,
            source,
            bypassCache: ctx.url.searchParams.get("no_cache") === "true",
            fetchImpl: ctx.fetchImpl,
            onProviderResult: (providerResult) => send("provider", providerResult),
          });
          send("complete", result);
        } catch (error) {
          send("error", {
            message: error instanceof Error ? error.message : "Image search failed.",
          });
        } finally {
          if (!cancelled) {
            try { controller.close(); } catch { /* client disconnected */ }
          }
        }
      })();
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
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

  // Reusable 24h vision analysis cache to minimize free/paid quota usage
  const cacheFingerprintInput = [
    auth.owner.ownerId,
    sourceUrl ?? `${mimeType}:${base64Data.slice(0, 512)}:${base64Data.length}`,
    preferredProvider ?? "auto",
    requestedModel ?? "default",
    detail,
    (body.prompt ?? "").trim().toLowerCase(),
  ].join("|");
  const digestBuf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(cacheFingerprintInput)
  );
  const visionCacheKey = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const cacheNow = Date.now();
  try {
    const cachedRow = await ctx.env.DB
      .prepare(
        `SELECT provider, model, image_detail, result_json
         FROM vision_analysis_cache
         WHERE cache_key = ? AND owner_id = ? AND expires_at > ?
         LIMIT 1`
      )
      .bind(visionCacheKey, auth.owner.ownerId, cacheNow)
      .first<{ provider: string; model: string; image_detail: string; result_json: string }>();
    if (cachedRow) {
      return jsonOk({
        source_kind: sourceKind,
        source_url: sourceUrl,
        provider: cachedRow.provider,
        model: cachedRow.model,
        image_detail: cachedRow.image_detail,
        analysis: JSON.parse(cachedRow.result_json),
        cached: true,
        usage: { prompt_tokens: 0, candidates_tokens: 0, total_tokens: 0 },
        estimated_cost_usd: 0,
        latency_ms: 0,
        routing_decision: { reason: "vision_cache_hit" },
      });
    }
  } catch {
    // Graceful fallback if migration 0013 is not applied yet
  }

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

    try {
      const storeNow = Date.now();
      await ctx.env.DB
        .prepare(
          `INSERT INTO vision_analysis_cache (
             cache_key, owner_id, provider, model, image_detail, result_json, created_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             provider = excluded.provider,
             model = excluded.model,
             image_detail = excluded.image_detail,
             result_json = excluded.result_json,
             created_at = excluded.created_at,
             expires_at = excluded.expires_at`
        )
        .bind(
          visionCacheKey,
          auth.owner.ownerId,
          routed.response.provider,
          routed.response.model,
          detail,
          JSON.stringify(analysis),
          storeNow,
          storeNow + 24 * 60 * 60 * 1000
        )
        .run();
    } catch {
      // Cache write failure must never block vision result
    }

    return jsonOk({
      source_kind: sourceKind,
      source_url: sourceUrl,
      provider: routed.response.provider,
      model: routed.response.model,
      image_detail: detail,
      analysis,
      cached: false,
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
