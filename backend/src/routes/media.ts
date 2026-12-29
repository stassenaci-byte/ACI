import {
  buildMusicCompositionPlan,
  buildVideoProductionPlan,
  compileSubtitles,
  type SubtitleCue,
} from "../ai/media-studio.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleMediaPlan(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const mode = String(parsed.data.mode ?? "video").trim().toLowerCase();
  try {
    if (mode === "music") {
      return jsonOk(
        buildMusicCompositionPlan({
          root: typeof parsed.data.root === "string" ? parsed.data.root : undefined,
          scale: typeof parsed.data.scale === "string" ? parsed.data.scale : undefined,
          bpm: typeof parsed.data.bpm === "number" ? parsed.data.bpm : undefined,
          octave: typeof parsed.data.octave === "number" ? parsed.data.octave : undefined,
          bars: typeof parsed.data.bars === "number" ? parsed.data.bars : undefined,
        })
      );
    }
    if (mode === "video") {
      return jsonOk(
        buildVideoProductionPlan({
          title: String(parsed.data.title ?? "Untitled Production"),
          concept: String(parsed.data.concept ?? "Visual storytelling concept."),
          sceneCount:
            typeof parsed.data.scene_count === "number" ? parsed.data.scene_count : undefined,
          aspectRatio:
            parsed.data.aspect_ratio === "9:16" ||
            parsed.data.aspect_ratio === "1:1" ||
            parsed.data.aspect_ratio === "2.39:1"
              ? parsed.data.aspect_ratio
              : "16:9",
        })
      );
    }
    return jsonError(400, "INVALID_MODE", "mode must be 'video' or 'music'.");
  } catch (err) {
    return jsonError(400, "MEDIA_PLAN_ERROR", err instanceof Error ? err.message : "Failed to generate plan.");
  }
}

export async function handleCompileSubtitles(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{ cues?: SubtitleCue[]; format?: "srt" | "vtt" }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  try {
    return jsonOk(
      compileSubtitles(
        Array.isArray(parsed.data.cues) ? parsed.data.cues : [],
        parsed.data.format === "vtt" ? "vtt" : "srt"
      )
    );
  } catch (err) {
    return jsonError(400, "SUBTITLE_ERROR", err instanceof Error ? err.message : "Failed to compile subtitles.");
  }
}
