import { understandMovie, type MovieUnderstandingInput } from "../ai/movie-understanding.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { handleAnalyzeImage } from "./images.js";

/**
 * Accepts timestamped frame/audio observations from a trusted local or remote
 * analyser and returns the unified movie report. Raw video bytes are never
 * persisted by this endpoint.
 */
export async function handleUnderstandMovie(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  try {
    return jsonOk(understandMovie(parsed.data as unknown as MovieUnderstandingInput));
  } catch (error) {
    return jsonError(400, "MOVIE_UNDERSTANDING_ERROR", error instanceof Error ? error.message : "Unable to analyse movie observations.");
  }
}

interface MovieFrameImageInput {
  timestamp_ms: number;
  image_base64: string;
  mime_type?: string;
  scene_id?: string;
}

/**
 * Runs ACI's existing vision model against a bounded set of extracted movie
 * frames. Work is deliberately capped at three concurrent model calls so a
 * long movie cannot create an unbounded provider burst.
 */
export async function handleAnalyzeMovieFrames(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<{ duration_ms?: number; frames?: MovieFrameImageInput[] }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const duration = parsed.data.duration_ms;
  const frames = parsed.data.frames;
  if (!Number.isFinite(duration) || (duration ?? 0) < 1 || !Array.isArray(frames) || frames.length < 2 || frames.length > 24) {
    return jsonError(400, "INVALID_MOVIE_FRAMES", "Provide a valid duration and 2–24 extracted movie frames.");
  }
  let previous = -1;
  let totalImagePayload = 0;
  for (const frame of frames) {
    if (!frame || typeof frame !== "object" || !Number.isFinite(frame.timestamp_ms) || frame.timestamp_ms < previous || frame.timestamp_ms < 0 || frame.timestamp_ms > duration! ||
        typeof frame.image_base64 !== "string" || frame.image_base64.length < 16 || frame.image_base64.length > 2_000_000) {
      return jsonError(400, "INVALID_MOVIE_FRAME", "Frame timestamps must be ordered and each frame must contain image data.");
    }
    totalImagePayload += frame.image_base64.length;
    if (totalImagePayload > 12_000_000) return jsonError(413, "MOVIE_FRAME_BATCH_TOO_LARGE", "Combined frame payload exceeds the 12 MB limit.");
    previous = frame.timestamp_ms;
  }
  const observations: Array<Record<string, unknown>> = [];
  for (let offset = 0; offset < frames.length; offset += 3) {
    if (ctx.request.signal.aborted) return jsonError(499, "MOVIE_ANALYSIS_CANCELLED", "Movie frame analysis was cancelled.");
    const wave = frames.slice(offset, offset + 3);
    let results: Array<Record<string, unknown>>;
    try {
      results = await Promise.all(wave.map(async (frame) => {
      const headers = new Headers(ctx.request.headers);
      headers.set("Content-Type", "application/json");
      headers.delete("Content-Length");
      const request = new Request(ctx.request.url, {
        method: "POST", headers, signal: ctx.request.signal,
        body: JSON.stringify({
          image_base64: frame.image_base64,
          mime_type: frame.mime_type ?? "image/jpeg",
          detail: "low",
          prompt: "Analyse this as one frame from a movie. Describe only visible evidence: people and appearance, setting, objects, actions, expressions, composition, camera framing, lighting, and any visible text. Do not infer plot events outside this frame. Return concise structured observations."
        })
      });
      const response = await handleAnalyzeImage({ ...ctx, request });
      const body = await response.json() as { analysis?: { summary?: string; objects?: string[]; visible_text?: string[]; risk_flags?: string[] }; message?: string };
      if (!response.ok || !body.analysis) throw new Error(body.message ?? `Vision analysis failed for frame at ${frame.timestamp_ms} ms.`);
      const analysis = body.analysis;
      return {
        timestamp_ms: frame.timestamp_ms,
        ...(frame.scene_id ? { scene_id: frame.scene_id } : {}),
        description: [analysis.summary, ...(analysis.objects ?? []).map((item) => `Visible object: ${item}`), ...(analysis.visible_text ?? []).map((item) => `Visible text: ${item}`)].join(" "),
        actions: [],
        characters: [],
        confidence: 0.65
      };
      }));
    } catch (error) {
      return jsonError(502, "MOVIE_FRAME_VISION_FAILED", error instanceof Error ? error.message.slice(0, 300) : "One or more movie frames could not be analysed.");
    }
    observations.push(...results);
  }
  return jsonOk({
    asset_type: "aci_movie_frame_observations",
    duration_ms: duration,
    frames: observations,
    analysed_frame_count: observations.length,
    max_parallel_vision_calls: 3,
    next_step: "Pass these frame observations plus timestamped audio/transcript cues to POST /v1/media/movie/understand."
  });
}
