/**
 * ACI Movie Understanding: evidence-grounded audiovisual timeline fusion.
 *
 * This module turns timestamped observations from a video/frame analyser and an
 * audio/transcript analyser into one navigable film report. It deliberately does
 * not manufacture visual descriptions: every visual claim is traceable to a
 * supplied frame observation, and uncertain story interpretation is labelled.
 */
export interface MovieFrameObservation {
  timestamp_ms: number;
  description: string;
  scene_id?: string;
  characters?: string[];
  actions?: string[];
  setting?: string;
  visual_change_score?: number;
  confidence?: number;
}
export interface MovieAudioObservation {
  start_ms: number;
  end_ms: number;
  text: string;
  speaker?: string;
  kind?: "dialogue" | "music" | "sound_effect" | "ambience";
}
export interface MovieUnderstandingInput {
  title?: string;
  duration_ms: number;
  frames: MovieFrameObservation[];
  audio?: MovieAudioObservation[];
  synopsis?: string;
}
export interface MovieScene {
  scene_number: number;
  start_ms: number;
  end_ms: number;
  duration_ms: number;
  visual_summary: string;
  actions: string[];
  characters: string[];
  setting: string;
  dialogue: string[];
  audio_events: Array<{ start_ms: number; end_ms: number; text: string; kind: string; speaker?: string }>;
  evidence_frame_timestamps_ms: number[];
  confidence: number;
}
export interface MovieUnderstandingReport {
  asset_type: "aci_movie_understanding_report";
  title: string;
  duration_ms: number;
  coverage: { sampled_frames: number; scene_count: number; first_frame_ms: number; last_frame_ms: number; sampled_span_percent: number };
  outline: { opening: string; development: string; climax_candidate: string; resolution_candidate: string; synopsis: string; confidence: "low" | "medium" | "high" };
  scenes: MovieScene[];
  characters: Array<{ name: string; appearances: number; first_seen_ms: number; last_seen_ms: number; observed_actions: string[] }>;
  themes_and_interpretations: string[];
  searchable_moments: Array<{ timestamp_ms: number; scene_number: number; description: string; characters: string[] }>;
  evidence_policy: string[];
  limitations: string[];
}
const MAX_FRAMES = 1200;
const MAX_AUDIO = 6000;
const clean = (value: unknown, max = 1000): string => typeof value === "string" ? value.trim().slice(0, max) : "";
const unique = (values: string[]): string[] => [...new Set(values.map((v) => v.trim()).filter(Boolean))];
function validate(input: MovieUnderstandingInput): void {
  if (!Number.isFinite(input.duration_ms) || input.duration_ms < 1 || input.duration_ms > 86_400_000) throw new Error("Movie duration must be between 1 ms and 24 hours.");
  if (!Array.isArray(input.frames) || input.frames.length < 2 || input.frames.length > MAX_FRAMES) throw new Error(`Supply 2–${MAX_FRAMES} timestamped visual frame observations.`);
  if ((input.audio?.length ?? 0) > MAX_AUDIO) throw new Error(`Audio observations exceed the ${MAX_AUDIO} cue limit.`);
  let previous = -1;
  for (const frame of input.frames) {
    if (!Number.isFinite(frame.timestamp_ms) || frame.timestamp_ms < 0 || frame.timestamp_ms > input.duration_ms || frame.timestamp_ms < previous) throw new Error("Frame timestamps must be ordered and inside the movie duration.");
    if (!clean(frame.description, 2000)) throw new Error("Every frame needs an observed visual description.");
    previous = frame.timestamp_ms;
  }
  for (const cue of input.audio ?? []) {
    if (!Number.isFinite(cue.start_ms) || !Number.isFinite(cue.end_ms) || cue.start_ms < 0 || cue.end_ms <= cue.start_ms || cue.end_ms > input.duration_ms) throw new Error("Audio cue timestamps are invalid.");
  }
}
function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 3600)).padStart(2, "0")}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
/** Fuses visual and audio evidence into scenes and a cautious narrative outline. */
export function understandMovie(input: MovieUnderstandingInput): MovieUnderstandingReport {
  validate(input);
  const frames = input.frames;
  const groups: MovieFrameObservation[][] = [];
  for (const frame of frames) {
    const current = groups.at(-1);
    const previous = current?.at(-1);
    const explicitChange = !!previous && !!frame.scene_id && !!previous.scene_id && frame.scene_id !== previous.scene_id;
    const scoredChange = !!previous && typeof frame.visual_change_score === "number" && frame.visual_change_score >= 0.72;
    const longGap = !!previous && frame.timestamp_ms - previous.timestamp_ms > Math.max(45_000, input.duration_ms * 0.12);
    if (!current || explicitChange || scoredChange || longGap) groups.push([frame]);
    else current.push(frame);
  }
  const scenes: MovieScene[] = groups.map((group, index) => {
    const first = group[0]!;
    const last = group.at(-1)!;
    const start = first.timestamp_ms;
    const nextStart = groups[index + 1]?.[0]?.timestamp_ms;
    const end = Math.max(start + 1, Math.min(input.duration_ms, nextStart ?? input.duration_ms));
    const descriptions = unique(group.map((f) => clean(f.description, 2000)));
    const characters = unique(group.flatMap((f) => f.characters ?? []));
    const actions = unique(group.flatMap((f) => f.actions ?? []));
    const settings = unique(group.map((f) => clean(f.setting, 300)));
    const audio = (input.audio ?? []).filter((cue) => cue.start_ms < end && cue.end_ms > start);
    const dialogue = audio.filter((cue) => (cue.kind ?? "dialogue") === "dialogue").map((cue) => clean(cue.text, 1000));
    const confidenceValues = group.map((f) => typeof f.confidence === "number" ? Math.max(0, Math.min(1, f.confidence)) : 0.6);
    return {
      scene_number: index + 1, start_ms: start, end_ms: end, duration_ms: end - start,
      visual_summary: descriptions.join(" | ").slice(0, 5000),
      actions, characters, setting: settings.join(" / ") || "Not identified in supplied frame observations.",
      dialogue: unique(dialogue),
      audio_events: audio.map((cue) => ({ start_ms: cue.start_ms, end_ms: cue.end_ms, text: clean(cue.text, 1000), kind: cue.kind ?? "dialogue", ...(cue.speaker ? { speaker: clean(cue.speaker, 120) } : {}) })),
      evidence_frame_timestamps_ms: group.map((f) => f.timestamp_ms),
      confidence: confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length,
    };
  });
  const characterMap = new Map<string, { appearances: number; first: number; last: number; actions: Set<string> }>();
  for (const scene of scenes) for (const name of scene.characters) {
    const old = characterMap.get(name) ?? { appearances: 0, first: scene.start_ms, last: scene.end_ms, actions: new Set<string>() };
    old.appearances += 1; old.first = Math.min(old.first, scene.start_ms); old.last = Math.max(old.last, scene.end_ms);
    scene.actions.forEach((action) => old.actions.add(action)); characterMap.set(name, old);
  }
  const characters = [...characterMap].map(([name, data]) => ({ name, appearances: data.appearances, first_seen_ms: data.first, last_seen_ms: data.last, observed_actions: [...data.actions] }));
  const midpoint = Math.floor(scenes.length / 2);
  const sceneText = (scene?: MovieScene): string => scene ? `At ${formatTime(scene.start_ms)}: ${scene.visual_summary}` : "Insufficient observations.";
  const allText = scenes.map((scene) => scene.visual_summary).join(" ").toLowerCase();
  const actionCounts = new Map<string, number>();
  scenes.forEach((scene) => scene.actions.forEach((action) => actionCounts.set(action, (actionCounts.get(action) ?? 0) + 1)));
  const repeatedActions = [...actionCounts].filter(([, count]) => count > 1).map(([action]) => action);
  const coverageSpan = Math.max(0, frames.at(-1)!.timestamp_ms - frames[0]!.timestamp_ms);
  const spanPercent = Math.round(Math.min(100, coverageSpan / input.duration_ms * 100));
  const synopsis = clean(input.synopsis, 4000);
  return {
    asset_type: "aci_movie_understanding_report",
    title: clean(input.title, 160) || "Untitled movie",
    duration_ms: input.duration_ms,
    coverage: { sampled_frames: frames.length, scene_count: scenes.length, first_frame_ms: frames[0]!.timestamp_ms, last_frame_ms: frames.at(-1)!.timestamp_ms, sampled_span_percent: spanPercent },
    outline: {
      opening: sceneText(scenes[0]),
      development: scenes.length > 2 ? scenes.slice(1, midpoint + 1).map((s) => sceneText(s)).join("\n") : "Not enough scenes to infer development.",
      climax_candidate: sceneText(scenes.at(-2) ?? scenes.at(-1)),
      resolution_candidate: sceneText(scenes.at(-1)),
      synopsis: synopsis || "No verified full-story synopsis was supplied. Use the scene timeline as the evidence-grounded outline; a narrative summary requires a reasoning pass over all scene observations and dialogue.",
      confidence: spanPercent >= 85 && frames.length >= 30 && (input.audio?.length ?? 0) > 0 ? "high" : spanPercent >= 50 && frames.length >= 10 ? "medium" : "low",
    },
    scenes,
    characters,
    themes_and_interpretations: repeatedActions.length ? [`Recurring observed actions: ${repeatedActions.join("; ")}. These are motifs to investigate, not confirmed themes.`] : [],
    searchable_moments: scenes.flatMap((scene) => scene.evidence_frame_timestamps_ms.map((timestamp) => ({ timestamp_ms: timestamp, scene_number: scene.scene_number, description: scene.visual_summary.slice(0, 600), characters: scene.characters }))),
    evidence_policy: ["Visual claims are derived only from supplied timestamped frame observations.", "Dialogue and audio claims are derived only from supplied audio observations.", "Character names are observation labels; identity resolution requires a separate verified tracking pass.", "Climax, resolution and theme labels are candidates, not facts, unless confirmed by a full narrative reasoning pass."],
    limitations: [
      "This endpoint fuses pre-analysed frame and audio observations; it does not itself decode a movie file or run a vision model.",
      "Frame sampling can miss brief actions, cuts and visual details between sampled timestamps.",
      "A complete story interpretation requires dense enough visual coverage and dialogue/audio evidence; the report exposes its sampling coverage.",
      ...(allText.length === 0 ? ["No usable visual observations were supplied."] : []),
    ],
  };
}
