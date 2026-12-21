import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSignal, SignalAnalysisError } from "../src/analysis/signal.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

function sine(frequency: number, sampleRate: number, count: number, amplitude = 1): number[] {
  return Array.from({ length: count }, (_, index) =>
    amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  );
}

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "signal-owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(response.status, 201);
  return ((await response.json()) as { session_token: string }).session_token;
}

test("FFT identifies a clean 64 Hz tone and reports accurate amplitude metrics", () => {
  const result = analyzeSignal({ sampleRateHz: 1024, samples: sine(64, 1024, 1024) });
  assert.equal(result.dominantFrequencyHz, 64);
  assert.ok(Math.abs(result.peaks[0]!.amplitude - 1) < 0.01);
  assert.ok(Math.abs(result.rmsAmplitude - Math.SQRT1_2) < 0.001);
  assert.equal(result.sampleCount, 1024);
  assert.equal(result.frequencyResolutionHz, 1);
});

test("FFT zero-pads non-power-of-two input and keeps the spectrum bounded", () => {
  const result = analyzeSignal({ sampleRateHz: 800, samples: sine(50, 800, 1000) });
  assert.equal(result.fftSize, 1024);
  assert.ok(result.spectrum.length <= 2048);
  assert.ok(Math.abs(result.dominantFrequencyHz! - 50) < 1);
});

test("zero signal reports no dominant frequency and no invalid crest factor", () => {
  const result = analyzeSignal({ sampleRateHz: 1000, samples: Array(32).fill(0) });
  assert.equal(result.dominantFrequencyHz, null);
  assert.equal(result.spectralCentroidHz, null);
  assert.equal(result.crestFactor, null);
});

test("signal analysis rejects invalid sample rates, lengths and non-finite samples", () => {
  assert.throws(() => analyzeSignal({ sampleRateHz: 0, samples: Array(8).fill(0) }), SignalAnalysisError);
  assert.throws(() => analyzeSignal({ sampleRateHz: 100, samples: [1, 2, 3] }), SignalAnalysisError);
  assert.throws(() => analyzeSignal({ sampleRateHz: 100, samples: [1, 2, 3, 4, 5, 6, 7, Number.NaN] }), SignalAnalysisError);
});

test("signal analysis endpoint requires owner auth and returns the measured spectrum", async () => {
  const { env } = createTestEnv();
  const token = await bootstrapOwner(env);
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/analysis/signal", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sample_rate_hz: 1024, samples: sine(128, 1024, 1024) }),
    }),
    env
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { analysis: { dominantFrequencyHz: number | null } };
  assert.equal(body.analysis.dominantFrequencyHz, 128);
});
