import test from "node:test";
import assert from "node:assert/strict";
import { buildLongFormVideoPlan } from "../src/ai/media-studio.js";

test("long-form timeline supports 90-minute productions without slowing or repeating narration", () => {
  const script = Array.from({ length: 1_600 }, (_, index) => `This is original narration sentence number ${index + 1}.`).join(" ");
  const plan = buildLongFormVideoPlan({
    title: "Ninety Minute Documentary",
    script,
    durationSeconds: 5_400,
    sceneLengthSeconds: 30,
    frameRate: 24,
    voiceMode: "recorded_user_voice",
    speechRateWpm: 145,
  });
  assert.equal(plan.duration_seconds, 5_400);
  assert.equal(plan.duration_label, "1h 30m 0s");
  assert.equal(plan.scene_count, 180);
  assert.equal(plan.scenes[0]?.start_ms, 0);
  assert.equal(plan.scenes.at(-1)?.end_ms, 5_400_000);
  assert.equal(plan.voice_mode, "recorded_user_voice");
  assert.ok(plan.scenes.every((scene) => scene.end_ms > scene.start_ms));
  assert.ok(plan.scenes.some((scene) => scene.narration_word_count > 0));
  assert.ok(plan.subtitle_preview_srt.includes("Narrator:"));
  assert.ok(plan.realism_checks.some((item) => item.includes("time-stretch")));
  assert.equal(plan.rendered_video_included, false);
});

test("long-form plan flags insufficient scripts and rejects unsafe duration or pacing", () => {
  const short = buildLongFormVideoPlan({ title: "Short script", script: "Only a few words.", durationSeconds: 5_400 });
  assert.equal(short.script_coverage, "short_script");
  assert.throws(() => buildLongFormVideoPlan({ title: "Too long", script: "x", durationSeconds: 21_601 }));
  assert.throws(() => buildLongFormVideoPlan({ title: "Too fast", script: "x", speechRateWpm: 300 }));
});


test("long-form timeline balances unpunctuated scripts across scenes", () => {
  const script = Array.from({ length: 16_000 }, (_, index) => `trading concept ${index + 1}`).join(" ");
  const plan = buildLongFormVideoPlan({ title: "Continuous source transcript", script, durationSeconds: 5_400 });
  assert.ok(plan.scenes.filter((scene) => scene.narration_word_count > 0).length > 150);
  assert.ok(plan.scenes.reduce((total, scene) => total + scene.narration_word_count, 0) >= 16_000);
  assert.ok(plan.scenes.every((scene) => scene.end_ms > scene.start_ms));
});
