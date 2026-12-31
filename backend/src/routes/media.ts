import {
  buildLongFormVideoPlan,
  buildMusicCompositionPlan,
  buildVideoProductionPlan,
  compileSubtitles,
  type SubtitleCue,
} from "../ai/media-studio.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import { resolveYouTubeSource } from "../ai/youtube-source.js";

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
    if (mode === "longform") {
      const duration = typeof parsed.data.duration_seconds === "number" ? parsed.data.duration_seconds : 5_400;
      const frameRate = [24, 25, 30, 50, 60].includes(Number(parsed.data.frame_rate)) ? Number(parsed.data.frame_rate) as 24 | 25 | 30 | 50 | 60 : 24;
      const voiceMode = parsed.data.voice_mode === "android_tts" || parsed.data.voice_mode === "studio_voice" ? parsed.data.voice_mode : "recorded_user_voice";
      return jsonOk(buildLongFormVideoPlan({
        title: String(parsed.data.title ?? "ACI Long-form Production"),
        script: String(parsed.data.script ?? parsed.data.concept ?? ""),
        durationSeconds: duration,
        sceneLengthSeconds: typeof parsed.data.scene_length_seconds === "number" ? parsed.data.scene_length_seconds : 30,
        aspectRatio: parsed.data.aspect_ratio === "9:16" || parsed.data.aspect_ratio === "1:1" || parsed.data.aspect_ratio === "2.39:1" ? parsed.data.aspect_ratio : "16:9",
        frameRate,
        voiceMode,
        speechRateWpm: typeof parsed.data.speech_rate_wpm === "number" ? parsed.data.speech_rate_wpm : 145,
      }));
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
    return jsonError(400, "INVALID_MODE", "mode must be 'video', 'longform' or 'music'.");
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


export async function handleYouTubeSource(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<{ url?: string; language?: string }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const url = typeof parsed.data.url === "string" ? parsed.data.url : "";
  if (url.length > 2048) return jsonError(400, "INVALID_YOUTUBE_URL", "YouTube URL is too long.");
  try {
    const source = await resolveYouTubeSource(url, ctx.fetchImpl, parsed.data.language ?? "en");
    return jsonOk(source);
  } catch (err) {
    return jsonError(400, "YOUTUBE_SOURCE_ERROR", err instanceof Error ? err.message : "Unable to resolve YouTube source.");
  }
}
