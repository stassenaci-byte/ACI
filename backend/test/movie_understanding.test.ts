import test from "node:test";
import assert from "node:assert/strict";
import { understandMovie } from "../src/ai/movie-understanding.js";

test("fuses timestamped visual and audio observations into a navigable scene report", () => {
  const report = understandMovie({
    title: "The Sample Film", duration_ms: 120_000,
    frames: [
      { timestamp_ms: 0, scene_id: "a", description: "A woman enters a rain-soaked station.", characters: ["Mara"], actions: ["enters station"], setting: "Train station", confidence: 0.9 },
      { timestamp_ms: 10_000, scene_id: "a", description: "Mara looks at a departure board.", characters: ["Mara"], actions: ["checks departure board"] },
      { timestamp_ms: 40_000, scene_id: "b", description: "A train rushes past as Mara waves.", characters: ["Mara"], actions: ["waves at train"], setting: "Platform" },
      { timestamp_ms: 80_000, scene_id: "c", description: "Mara sits alone in a quiet cafe.", characters: ["Mara"], actions: ["sits alone"], setting: "Cafe" },
      { timestamp_ms: 119_000, scene_id: "c", description: "Mara smiles while reading a letter.", characters: ["Mara"], actions: ["reads letter"] },
    ],
    audio: [{ start_ms: 12_000, end_ms: 16_000, text: "The train is delayed.", speaker: "Station announcer", kind: "dialogue" }],
  });
  assert.equal(report.asset_type, "aci_movie_understanding_report");
  assert.equal(report.scenes.length, 3);
  assert.equal(report.scenes[0]?.dialogue[0], "The train is delayed.");
  assert.equal(report.characters[0]?.name, "Mara");
  assert.equal(report.searchable_moments.length, 5);
  assert.equal(report.outline.opening.includes("rain-soaked station"), true);
  assert.equal(report.coverage.sampled_frames, 5);
  assert.ok(report.limitations.some((item) => item.includes("does not itself decode")));
});

test("rejects unordered/out-of-range frames and missing visual evidence", () => {
  assert.throws(() => understandMovie({ duration_ms: 1000, frames: [
    { timestamp_ms: 800, description: "Later frame" }, { timestamp_ms: 200, description: "Earlier frame" },
  ] }));
  assert.throws(() => understandMovie({ duration_ms: 1000, frames: [
    { timestamp_ms: 0, description: "" }, { timestamp_ms: 900, description: "End frame" },
  ] }));
});

test("splits scenes on detected visual changes and reports weak sampling honestly", () => {
  const report = understandMovie({ duration_ms: 60_000, frames: [
    { timestamp_ms: 0, description: "Interior room" },
    { timestamp_ms: 20_000, description: "Same room, person moves" },
    { timestamp_ms: 30_000, description: "Exterior street", visual_change_score: 0.9 },
    { timestamp_ms: 59_000, description: "Street close-up" },
  ] });
  assert.equal(report.scenes.length, 2);
  assert.equal(report.outline.confidence, "low");
  assert.ok(report.coverage.sampled_span_percent > 90);
});
