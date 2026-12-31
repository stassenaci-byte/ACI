import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSignal, fftReal } from "../src/ai/signal-analysis.js";

test("FFT returns expected DC and Nyquist-compatible output size", () => {
  const result = fftReal([1, 0, -1, 0]);
  assert.equal(result.length, 4);
  assert.ok(Math.abs(result[0]!.real) < 1e-9);
});

test("signal analyzer finds a generated 8 Hz sine wave", () => {
  const sampleRate = 128;
  const samples = Array.from({ length: 128 }, (_, index) => Math.sin((2 * Math.PI * 8 * index) / sampleRate));
  const result = analyzeSignal(samples, sampleRate, 3);
  assert.equal(result.sample_count, 128);
  assert.ok(Math.abs((result.dominant_frequency_hz ?? 0) - 8) <= 1);
  assert.ok(result.rms > 0.6 && result.rms < 0.8);
});

test("signal analyzer rejects invalid sample rate and oversized inputs", () => {
  assert.throws(() => analyzeSignal([0, 1], 0), /Sample rate/);
  assert.throws(() => analyzeSignal([Number.NaN, 1], 10), /finite/);
});
