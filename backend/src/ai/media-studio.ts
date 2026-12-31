/**
 * Video, Film, Music & Audio Production Planning Studio for ACI.
 *
 * Pure, deterministic, zero-cost TypeScript planning & theory engine:
 * - Video & film pre-production: scene breakdowns, shotlists, character continuity bible,
 *   and honest asset labeling (never presents a storyboard/plan as a rendered MP4 video).
 * - Subtitle compiler & validator: generates valid SRT and WebVTT with overlap and CPS checks.
 * - Music theory & audio composition planner: scales, chord progressions, BPM timing,
 *   equal-temperament Hz mapping, and synthesizable note events (compatible with WAV generator).
 */
import type { CognitiveEngine } from "./cognitive-core.js";

export interface CharacterSheet {
  id: string;
  name: string;
  role: string;
  visual_traits: string;
  voice_profile: string;
  wardrobe_anchor: string;
}

export interface StoryboardScene {
  scene_number: number;
  title: string;
  location: string;
  time_of_day: string;
  duration_seconds: number;
  camera_framing: string;
  camera_motion: string;
  character_ids: string[];
  action: string;
  dialogue_or_vo: string;
  audio_cue: string;
  subtitle_text: string;
}

export interface VideoProductionPlan {
  asset_type: "video_production_plan";
  rendered_video_included: false;
  title: string;
  logline: string;
  aspect_ratio: string;
  total_duration_seconds: number;
  characters: CharacterSheet[];
  scenes: StoryboardScene[];
  subtitle_preview_srt: string;
  disclaimer: string;
}

export interface SubtitleCue {
  start_ms: number;
  end_ms: number;
  text: string;
  speaker?: string;
}

export interface CompiledSubtitles {
  asset_type: "subtitle_asset";
  format: "srt" | "vtt";
  content: string;
  cue_count: number;
  warnings: string[];
}

function formatTimestamp(ms: number, separator: "," | "."): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return (
    `${String(hours).padStart(2, "0")}:` +
    `${String(minutes).padStart(2, "0")}:` +
    `${String(seconds).padStart(2, "0")}` +
    `${separator}${String(millis).padStart(3, "0")}`
  );
}

/**
 * Compiles and validates SRT or WebVTT subtitle cues (overlap & reading speed checks).
 */
export function compileSubtitles(
  cues: readonly SubtitleCue[],
  format: "srt" | "vtt" = "srt"
): CompiledSubtitles {
  if (!Array.isArray(cues) || cues.length === 0) {
    throw new Error("At least one subtitle cue is required.");
  }
  const sorted = [...cues].sort((a, b) => a.start_ms - b.start_ms);
  const warnings: string[] = [];
  const sep: "," | "." = format === "vtt" ? "." : ",";
  const blocks: string[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const cue = sorted[i]!;
    if (!Number.isFinite(cue.start_ms) || !Number.isFinite(cue.end_ms) || cue.end_ms <= cue.start_ms) {
      throw new Error(`Subtitle cue ${i + 1} has invalid start/end timestamps.`);
    }
    const cleanText = String(cue.text ?? "").trim();
    if (!cleanText) {
      warnings.push(`Cue ${i + 1} has empty text.`);
    }
    const durationSec = (cue.end_ms - cue.start_ms) / 1000;
    const cps = cleanText.length / Math.max(0.1, durationSec);
    if (cps > 21) {
      warnings.push(
        `Cue ${i + 1} reading speed is ${cps.toFixed(1)} chars/sec (recommended <= 21 CPS).`
      );
    }
    if (i > 0 && cue.start_ms < sorted[i - 1]!.end_ms) {
      warnings.push(`Cue ${i + 1} overlaps with cue ${i}.`);
    }
    const lineText = cue.speaker ? `${cue.speaker}: ${cleanText}` : cleanText;
    const range = `${formatTimestamp(cue.start_ms, sep)} --> ${formatTimestamp(cue.end_ms, sep)}`;
    blocks.push(format === "vtt" ? `${range}\n${lineText}` : `${i + 1}\n${range}\n${lineText}`);
  }

  return {
    asset_type: "subtitle_asset",
    format,
    content: format === "vtt" ? `WEBVTT\n\n${blocks.join("\n\n")}\n` : `${blocks.join("\n\n")}\n`,
    cue_count: sorted.length,
    warnings,
  };
}

export function buildVideoProductionPlan(params: {
  title: string;
  concept: string;
  sceneCount?: number;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "2.39:1";
  characters?: Partial<CharacterSheet>[];
}): VideoProductionPlan {
  const title = params.title.trim().slice(0, 120) || "Untitled Production";
  const concept = params.concept.trim().slice(0, 500) || "Visual storytelling concept.";
  const sceneCount = Math.min(12, Math.max(2, Math.round(params.sceneCount ?? 4)));
  const aspectRatio = params.aspectRatio ?? "16:9";

  const characters: CharacterSheet[] =
    params.characters && params.characters.length > 0
      ? params.characters.slice(0, 6).map((c, idx) => ({
          id: c.id?.trim() || `char_${idx + 1}`,
          name: c.name?.trim() || `Character ${idx + 1}`,
          role: c.role?.trim() || (idx === 0 ? "Protagonist" : "Supporting"),
          visual_traits:
            c.visual_traits?.trim() ||
            "Maintain consistent face, silhouette, lighting key, and proportions across all shots.",
          voice_profile: c.voice_profile?.trim() || "Clear, natural pacing",
          wardrobe_anchor:
            c.wardrobe_anchor?.trim() || "Signature neutral jacket with restrained blue accent",
        }))
      : [
          {
            id: "char_1",
            name: "Lead Narrator",
            role: "Protagonist / Guide",
            visual_traits: "Consistent framing, warm key light, calm confident posture",
            voice_profile: "Warm baritone/alto narration, ~140 WPM",
            wardrobe_anchor: "Dark charcoal coat with subtle cobalt detail",
          },
        ];

  const beats = [
    { label: "Cold Open & Hook", framing: "Wide establishing shot", motion: "Slow push-in", sec: 6 },
    { label: "Context & Stakes", framing: "Medium shot", motion: "Locked tripod with subtle parallax", sec: 10 },
    { label: "Core Reveal / Action", framing: "Close-up detail montage", motion: "Handheld controlled track", sec: 12 },
    { label: "Escalation & Proof", framing: "Over-the-shoulder / split visual", motion: "Smooth gimbal pan", sec: 10 },
    { label: "Synthesis & Call to Action", framing: "Medium close-up", motion: "Gentle pull-back", sec: 8 },
  ];

  const scenes: StoryboardScene[] = [];
  const cues: SubtitleCue[] = [];
  let cursorMs = 0;

  for (let i = 0; i < sceneCount; i += 1) {
    const beat = beats[i % beats.length]!;
    const dialogue = `[Scene ${i + 1} — ${beat.label}] ${concept.slice(0, 140)}`;
    scenes.push({
      scene_number: i + 1,
      title: beat.label,
      location: i === 0 ? "Establishing location" : "Primary story environment",
      time_of_day: i === sceneCount - 1 ? "Golden hour / Dusk" : "Daylight",
      duration_seconds: beat.sec,
      camera_framing: beat.framing,
      camera_motion: beat.motion,
      character_ids: [characters[0]!.id],
      action: `Present beat ${i + 1} (${beat.label}) preserving ${characters[0]!.name} visual anchors (${characters[0]!.wardrobe_anchor}).`,
      dialogue_or_vo: dialogue,
      audio_cue: i === 0 ? "Subtle ambient riser + bed" : "Clean dialogue bed with light percussion",
      subtitle_text: `${beat.label}: ${title}`,
    });
    cues.push({
      start_ms: cursorMs,
      end_ms: cursorMs + beat.sec * 1000,
      text: `${beat.label}: ${title}`,
      speaker: characters[0]!.name,
    });
    cursorMs += beat.sec * 1000;
  }

  return {
    asset_type: "video_production_plan",
    rendered_video_included: false,
    title,
    logline: concept,
    aspect_ratio: aspectRatio,
    total_duration_seconds: Math.round(cursorMs / 1000),
    characters,
    scenes,
    subtitle_preview_srt: compileSubtitles(cues, "srt").content,
    disclaimer:
      "This is a structured pre-production package (storyboard, continuity bible, and SRT subtitles), NOT a rendered MP4 video.",
  };
}


export interface LongFormVideoScene extends StoryboardScene {
  start_ms: number;
  end_ms: number;
  narration_word_count: number;
  estimated_narration_ms: number;
  visual_hold_ms: number;
  continuity_anchor: string;
  transition: "match_cut" | "motivated_cut" | "dissolve" | "hard_cut";
}

export interface LongFormVideoPlan {
  asset_type: "aci_long_form_edit_timeline";
  rendered_video_included: false;
  title: string;
  duration_seconds: number;
  duration_label: string;
  aspect_ratio: string;
  frame_rate: number;
  scene_count: number;
  voice_mode: "recorded_user_voice" | "android_tts" | "studio_voice";
  speech_rate_wpm: number;
  script_word_count: number;
  estimated_speech_seconds: number;
  estimated_visual_hold_seconds: number;
  script_coverage: "sufficient" | "short_script" | "overlong_script";
  scenes: LongFormVideoScene[];
  subtitle_preview_srt: string;
  realism_checks: string[];
  sync_policy: string;
  disclaimer: string;
}

/**
 * Builds a time-accurate, long-form editorial timeline. It never pads a short script
 * by repeating it: script coverage and estimated visual holds are reported explicitly.
 */
export function buildLongFormVideoPlan(params: {
  title: string;
  script: string;
  durationSeconds?: number;
  sceneLengthSeconds?: number;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "2.39:1";
  frameRate?: 24 | 25 | 30 | 50 | 60;
  voiceMode?: "recorded_user_voice" | "android_tts" | "studio_voice";
  speechRateWpm?: number;
}): LongFormVideoPlan {
  const duration = Math.round(params.durationSeconds ?? 5_400);
  if (!Number.isFinite(duration) || duration < 60 || duration > 21_600) {
    throw new Error("Long-form duration must be between 60 seconds and 6 hours.");
  }
  const sceneLength = Math.round(params.sceneLengthSeconds ?? 30);
  if (sceneLength < 8 || sceneLength > 90) throw new Error("Scene length must be between 8 and 90 seconds.");
  const wpm = Math.round(params.speechRateWpm ?? 145);
  if (wpm < 90 || wpm > 220) throw new Error("Narration pace must be between 90 and 220 words per minute.");
  const title = params.title.trim().slice(0, 120) || "ACI Long-form Production";
  const script = params.script.trim().slice(0, 2_000_000);
  const words = script.match(/[\p{L}\p{N}’'-]+/gu) ?? [];
  const sceneCount = Math.ceil(duration / sceneLength);
  if (sceneCount > 2_700) throw new Error("Timeline would exceed the 2,700-scene safety limit.");
  const sentences = script.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = Array.from({ length: sceneCount }, () => "");
  if (sentences.length === 1 && words.length > sceneCount * 10) {
    const tokens = script.split(/\s+/);
    const perScene = Math.ceil(tokens.length / sceneCount);
    for (let index = 0; index < sceneCount; index += 1) {
      chunks[index] = tokens.slice(index * perScene, (index + 1) * perScene).join(" ");
    }
  } else {
    let consumedWords = 0;
    sentences.forEach((sentence) => {
      const sentenceWords = sentence.match(/[\p{L}\p{N}’'-]+/gu)?.length ?? 0;
      const target = Math.min(sceneCount - 1, Math.floor((consumedWords / Math.max(1, words.length)) * sceneCount));
      chunks[target] = (chunks[target] ? chunks[target] + " " : "") + sentence;
      consumedWords += sentenceWords;
    });
  }
  const scenePatterns = [
    { framing: "Wide establishing shot", motion: "Measured dolly or stabilized push-in", transition: "motivated_cut" as const },
    { framing: "Medium presenter or context shot", motion: "Locked frame with subtle motivated parallax", transition: "match_cut" as const },
    { framing: "Macro detail / chart close-up", motion: "Slow controlled lateral track", transition: "hard_cut" as const },
    { framing: "Over-shoulder evidence view", motion: "Gentle rack-focus simulation", transition: "dissolve" as const },
    { framing: "Wide reset / visual breathing room", motion: "Slow pull-back with restrained motion", transition: "motivated_cut" as const },
  ];
  const scenes: LongFormVideoScene[] = [];
  const cues: SubtitleCue[] = [];
  let cursorMs = 0;
  let spokenMsTotal = 0;
  let visualHoldMsTotal = 0;
  for (let index = 0; index < sceneCount; index += 1) {
    const pattern = scenePatterns[index % scenePatterns.length]!;
    const sceneSeconds = Math.min(sceneLength, duration - index * sceneLength);
    const text = chunks[index]!.trim();
    const sceneWords = text.match(/[\\p{L}\\p{N}’'-]+/gu)?.length ?? 0;
    const estimatedNarrationMs = Math.round((sceneWords / wpm) * 60_000);
    const boundedNarrationMs = Math.min(sceneSeconds * 1000, estimatedNarrationMs);
    const visualHoldMs = Math.max(0, sceneSeconds * 1000 - boundedNarrationMs);
    spokenMsTotal += boundedNarrationMs;
    visualHoldMsTotal += visualHoldMs;
    const startMs = cursorMs;
    const endMs = cursorMs + sceneSeconds * 1000;
    const anchor = "Keep title-safe typography, color grade, screen direction, voice identity, ambience and character wardrobe consistent.";
    scenes.push({
      scene_number: index + 1,
      title: `Sequence ${String(index + 1).padStart(3, "0")}`,
      location: "Production environment defined by the scene brief",
      time_of_day: "Match lighting continuity with adjacent shots",
      duration_seconds: sceneSeconds,
      camera_framing: pattern.framing,
      camera_motion: pattern.motion,
      character_ids: ["lead_narrator"],
      action: text || "Use a purposeful visual demonstration, chart, licensed B-roll or establishing shot; do not duplicate a previous shot.",
      dialogue_or_vo: text,
      audio_cue: index === 0 ? "Establish clean dialogue, room tone and restrained score" : "Preserve room tone and continuous narration; duck music under speech",
      subtitle_text: text,
      start_ms: startMs,
      end_ms: endMs,
      narration_word_count: sceneWords,
      estimated_narration_ms: boundedNarrationMs,
      visual_hold_ms: visualHoldMs,
      continuity_anchor: anchor,
      transition: pattern.transition,
    });
    if (text && boundedNarrationMs > 0) {
      cues.push({ start_ms: startMs, end_ms: startMs + boundedNarrationMs, text, speaker: "Narrator" });
    }
    cursorMs = endMs;
  }
  const estimatedSpeechSeconds = Math.round(spokenMsTotal / 1000);
  const targetSpeechSeconds = (words.length / wpm) * 60;
  const coverage = targetSpeechSeconds > duration * 1.05 ? "overlong_script" : targetSpeechSeconds < duration * 0.75 ? "short_script" : "sufficient";
  return {
    asset_type: "aci_long_form_edit_timeline",
    rendered_video_included: false,
    title,
    duration_seconds: duration,
    duration_label: `${Math.floor(duration / 3600)}h ${Math.floor((duration % 3600) / 60)}m ${duration % 60}s`,
    aspect_ratio: params.aspectRatio ?? "16:9",
    frame_rate: params.frameRate ?? 24,
    scene_count: scenes.length,
    voice_mode: params.voiceMode ?? "recorded_user_voice",
    speech_rate_wpm: wpm,
    script_word_count: words.length,
    estimated_speech_seconds: estimatedSpeechSeconds,
    estimated_visual_hold_seconds: Math.round(visualHoldMsTotal / 1000),
    script_coverage: coverage,
    scenes,
    subtitle_preview_srt: cues.length ? compileSubtitles(cues, "srt").content : "",
    realism_checks: [
      "Do not time-stretch dialogue to force lip-sync; use recorded speech timing and cut visuals to the waveform.",
      "Align subtitles to measured spoken phrase boundaries, not uniform guessed intervals.",
      "Use consistent character, wardrobe, lighting, lens and screen-direction continuity.",
      "Use motivated cuts, restrained camera motion, natural pauses and room tone; avoid repeated generic slow pans.",
      "Keep score below dialogue and preserve transient detail; do not slow narration to fill runtime.",
      "Flag any scene without source footage, generated frames or licensed B-roll as an unresolved visual asset.",
    ],
    sync_policy: "Estimated timing is a pre-edit guide. Final synchronization must be measured from the chosen recorded voice track or synthesized audio waveform; preserve natural cadence and never stretch speech.",
    disclaimer: "This is an editorial timeline and subtitle draft, not a rendered MP4. A real export still requires the video renderer and the selected narration track.",
  };
}

// --- Music Theory & Composition Engine ---

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

const SCALES: Readonly<Record<string, readonly number[]>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonic_major: [0, 2, 4, 7, 9],
  pentatonic_minor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

function midiToFreqHz(midi: number): number {
  return Number((440 * Math.pow(2, (midi - 69) / 12)).toFixed(3));
}

function parseRootPitchClass(rootRaw: string): { name: string; pc: number } {
  const normalized = rootRaw.trim().toUpperCase().replace("DB", "C#").replace("EB", "D#").replace("GB", "F#").replace("AB", "G#").replace("BB", "A#");
  const idx = NOTE_NAMES.indexOf(normalized as (typeof NOTE_NAMES)[number]);
  if (idx < 0) throw new Error(`Unsupported root note "${rootRaw}". Use C, C#, D, ..., B.`);
  return { name: NOTE_NAMES[idx]!, pc: idx };
}

export interface MusicCompositionPlan {
  asset_type: "music_composition_plan";
  root: string;
  scale: string;
  bpm: number;
  beat_duration_ms: number;
  bar_duration_ms: number;
  scale_notes: Array<{ note: string; midi: number; frequency_hz: number }>;
  chord_progression: Array<{
    degree: string;
    symbol: string;
    notes: string[];
    frequencies_hz: number[];
    duration_beats: number;
  }>;
  disclaimer: string;
}

export function buildMusicCompositionPlan(params: {
  root?: string;
  scale?: string;
  bpm?: number;
  octave?: number;
  bars?: number;
}): MusicCompositionPlan {
  const root = parseRootPitchClass(params.root ?? "C");
  const scaleKey = (params.scale ?? "minor").trim().toLowerCase();
  const intervals = SCALES[scaleKey];
  if (!intervals) {
    throw new Error(`Unsupported scale "${scaleKey}". Supported: ${Object.keys(SCALES).join(", ")}.`);
  }
  const bpm = Math.min(240, Math.max(40, Math.round(params.bpm ?? 110)));
  const octave = Math.min(6, Math.max(2, Math.round(params.octave ?? 4)));
  const rootMidi = (octave + 1) * 12 + root.pc;

  const scaleNotes = intervals.map((semi) => {
    const midi = rootMidi + semi;
    return {
      note: `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`,
      midi,
      frequency_hz: midiToFreqHz(midi),
    };
  });

  // Build classic diatonic progression (i-VI-III-VII for minor-ish, I-V-vi-IV for major-ish)
  const isMinorFeel = intervals.includes(3);
  const degreeIndices = isMinorFeel ? [0, 5, 2, 6] : [0, 4, 5, 3];
  const degreeLabels = isMinorFeel ? ["i", "VI", "III", "VII"] : ["I", "V", "vi", "IV"];
  const bars = Math.min(8, Math.max(1, Math.round(params.bars ?? 4)));

  const progression = [];
  for (let i = 0; i < bars; i += 1) {
    const degIdx = degreeIndices[i % degreeIndices.length]! % intervals.length;
    const triadNotes: string[] = [];
    const triadFreqs: number[] = [];
    for (const step of [0, 2, 4]) {
      const target = degIdx + step;
      const octaveShift = Math.floor(target / intervals.length) * 12;
      const midi = rootMidi + intervals[target % intervals.length]! + octaveShift;
      triadNotes.push(`${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`);
      triadFreqs.push(midiToFreqHz(midi));
    }
    const baseName = NOTE_NAMES[(root.pc + intervals[degIdx]!) % 12]!;
    const thirdInterval = (intervals[(degIdx + 2) % intervals.length]! - intervals[degIdx]! + 12) % 12;
    const quality = thirdInterval === 3 ? "m" : "";
    progression.push({
      degree: degreeLabels[i % degreeLabels.length]!,
      symbol: `${baseName}${quality}`,
      notes: triadNotes,
      frequencies_hz: triadFreqs,
      duration_beats: 4,
    });
  }

  const beatMs = Number((60_000 / bpm).toFixed(2));
  return {
    asset_type: "music_composition_plan",
    root: root.name,
    scale: scaleKey,
    bpm,
    beat_duration_ms: beatMs,
    bar_duration_ms: Number((beatMs * 4).toFixed(2)),
    scale_notes: scaleNotes,
    chord_progression: progression,
    disclaimer:
      "Symbolic music theory plan with exact equal-temperament frequencies (A4=440 Hz). Pair with /v1/creations WAV synthesis for audio output.",
  };
}

export function createMediaStudioCognitiveEngine(): CognitiveEngine<
  VideoProductionPlan | MusicCompositionPlan | CompiledSubtitles
> {
  return {
    descriptor: {
      id: "media.studio_plan",
      version: "1.0.0",
      capabilities: [
        "video_storyboard_planning",
        "character_continuity_bible",
        "subtitle_srt_vtt_compile",
        "music_theory_composition",
      ],
      status: "ready",
    },
    async execute(input) {
      const mode = String(input.mode ?? "video").toLowerCase();
      if (mode === "subtitles") {
        const cues = Array.isArray(input.cues) ? (input.cues as SubtitleCue[]) : [];
        return compileSubtitles(cues, input.format === "vtt" ? "vtt" : "srt");
      }
      if (mode === "music") {
        return buildMusicCompositionPlan({
          root: typeof input.root === "string" ? input.root : undefined,
          scale: typeof input.scale === "string" ? input.scale : undefined,
          bpm: typeof input.bpm === "number" ? input.bpm : undefined,
          octave: typeof input.octave === "number" ? input.octave : undefined,
          bars: typeof input.bars === "number" ? input.bars : undefined,
        });
      }
      return buildVideoProductionPlan({
        title: String(input.title ?? "Untitled Production"),
        concept: String(input.concept ?? "Visual story concept."),
        sceneCount: typeof input.sceneCount === "number" ? input.sceneCount : undefined,
        aspectRatio:
          input.aspectRatio === "9:16" ||
          input.aspectRatio === "1:1" ||
          input.aspectRatio === "2.39:1"
            ? input.aspectRatio
            : "16:9",
      });
    },
  };
}
