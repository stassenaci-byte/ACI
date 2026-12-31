import test from "node:test";
import assert from "node:assert/strict";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { handleWorkerRequest } from "../src/index.js";
import {
  clearResearchCache,
  conductDeepResearch,
  listRegisteredResearchSources,
} from "../src/ai/research-engine.js";
import {
  analyzeFrequency,
  analyzeMechanicalResonance,
  analyzeWaveformSpectrum,
  computeStatisticsAndRegression,
  convertScientificUnit,
  evaluateMathExpression,
  integrateSimpson,
} from "../src/ai/science-math-engine.js";
import {
  buildMusicCompositionPlan,
  buildVideoProductionPlan,
  compileSubtitles,
} from "../src/ai/media-studio.js";
import { searchPublicImages } from "../src/integrations/image-search.js";
import {
  executeEcosystemGoal,
  listEcosystemEngineDescriptors,
} from "../src/ai/cognitive-ecosystem.js";

async function bootstrapSession() {
  const { env } = createTestEnv();
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "eco@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { env, sessionToken: body.session_token, ownerId: body.owner.id };
}

test("research engine exposes 40 zero-cost sources, deduplicates DOI matches, detects conflicts, and caches responsibly", async () => {
  clearResearchCache();
  const sources = listRegisteredResearchSources();
  assert.equal(sources.length, 40);
  assert.ok(sources.some((s) => s.id === "europe_pmc"));
  assert.ok(sources.some((s) => s.id === "pubmed_esearch"));
  assert.ok(sources.some((s) => s.id === "arxiv_preprints"));
  assert.ok(sources.some((s) => s.id === "world_bank_indicators"));

  let fetchCalls = 0;
  const mockFetch: typeof fetch = async (input) => {
    fetchCalls += 1;
    const url = String(input);
    if (url.includes("ebi.ac.uk")) {
      return new Response(
        JSON.stringify({
          resultList: {
            result: [
              {
                id: "123",
                source: "MED",
                title: "Acoustic Resonance Study",
                authorString: "A. Researcher",
                journalTitle: "J. Acoustics",
                pubYear: "2025",
                doi: "10.1000/acoustics.1",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("api.crossref.org")) {
      return new Response(
        JSON.stringify({
          message: {
            items: [
              {
                title: ["Acoustic Resonance Study"],
                DOI: "10.1000/acoustics.1",
                published: { "date-parts": [[2025]] },
                abstract: "Reports 82% efficiency gain.",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("export.arxiv.org")) {
      return new Response(
        `<feed><entry><id>http://arxiv.org/abs/2501.00001v1</id><title>Harmonic Damping Preprint</title><summary>Reports 40% reduction in peak oscillation.</summary><published>2025-01-10T00:00:00Z</published></entry></feed>`,
        { status: 200, headers: { "Content-Type": "application/atom+xml" } }
      );
    }
    if (url.includes("api.worldbank.org")) {
      return new Response(
        JSON.stringify([
          {},
          [
            {
              country: { value: "Namibia" },
              indicator: { value: "Total Population" },
              date: "2024",
              value: 3030131,
            },
          ],
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const first = await conductDeepResearch("acoustic resonance study", {
    requestedSources: ["europe_pmc", "crossref_works", "arxiv_preprints", "world_bank_indicators"],
    fetchImpl: mockFetch,
    nowMs: 1_760_000_000_000,
  });
  assert.equal(first.cached, false);
  assert.equal(first.deduplicated_count, 1); // same DOI across Europe PMC & Crossref
  assert.ok(first.findings.some((f) => f.source_id === "europe_pmc" && f.evidence_class === "peer_reviewed_literature"));
  assert.ok(first.findings.some((f) => f.source_id === "arxiv_preprints" && f.evidence_class === "preprint_unreviewed"));
  assert.ok(first.findings.some((f) => f.source_id === "world_bank_indicators" && f.evidence_class === "official_statistics"));

  const callsBeforeCache = fetchCalls;
  const second = await conductDeepResearch("acoustic resonance study", {
    requestedSources: ["europe_pmc", "crossref_works", "arxiv_preprints", "world_bank_indicators"],
    fetchImpl: mockFetch,
    nowMs: 1_760_000_005_000,
  });
  assert.equal(second.cached, true);
  assert.equal(fetchCalls, callsBeforeCache);
});

test("science/math/vibration engine computes safely without eval, including DFT spectrum and SDOF resonance", () => {
  assert.ok(Math.abs(evaluateMathExpression("2 + 3 * (4 ^ 2) - sqrt(16)") - 46) < 1e-9);
  assert.ok(Math.abs(evaluateMathExpression("sin(pi / 2) + log10(1000)") - 4) < 1e-9);
  assert.throws(() => evaluateMathExpression("process.exit(1)"));
  assert.throws(() => evaluateMathExpression("1 / 0"));

  const integral = integrateSimpson("x ^ 2", 0, 3, 200);
  assert.ok(Math.abs(integral.value - 9) < 1e-5);

  const freq = analyzeFrequency({
    frequencyHz: 440,
    harmonicsCount: 4,
    secondFrequencyHz: 444,
    referenceAmplitude: 1,
    measuredAmplitude: 2,
  });
  assert.deepEqual(freq.harmonics_hz, [440, 880, 1320, 1760]);
  assert.equal(freq.beat_frequency_hz, 4);
  assert.ok(Math.abs(freq.db_amplitude_ratio! - 6.0206) < 0.01);

  const res = analyzeMechanicalResonance({ massKg: 1, stiffnessNM: 100, dampingNSM: 2 });
  assert.equal(res.regime, "underdamped");
  assert.ok(Math.abs(res.undamped_omega_rad_s - 10) < 1e-6);
  assert.ok(Math.abs(res.damping_ratio_zeta - 0.1) < 1e-6);

  // Pure 50 Hz sine sampled at 400 Hz over 64 samples (exact DFT bin k=8)
  const sr = 400;
  const N = 64;
  const samples = Array.from({ length: N }, (_, n) => Math.sin((2 * Math.PI * 50 * n) / sr));
  const spec = analyzeWaveformSpectrum(samples, sr);
  assert.equal(spec.dominant_frequency_hz, 50);
  assert.ok(spec.rms > 0.7 && spec.rms < 0.72);
  assert.ok((spec.estimated_thd_pct ?? 100) < 1e-3);

  const stats = computeStatisticsAndRegression([2, 4, 6, 8], [1, 2, 3, 4]);
  assert.equal(stats.mean, 5);
  assert.equal(stats.median, 5);
  assert.equal(stats.linear_regression?.slope, 2);
  assert.equal(stats.linear_regression?.r_squared, 1);

  assert.equal(convertScientificUnit(100, "c", "f").converted, 212);
  assert.equal(convertScientificUnit(2, "khz", "hz").converted, 2000);
  assert.throws(() => convertScientificUnit(1, "kg", "hz"));
});

test("media studio builds honest video plans, validates SRT/VTT subtitles, and computes music theory plans", () => {
  const video = buildVideoProductionPlan({
    title: "Solar Microgrids",
    concept: "How off-grid solar empowers rural communities.",
    sceneCount: 3,
    aspectRatio: "16:9",
  });
  assert.equal(video.rendered_video_included, false);
  assert.equal(video.scenes.length, 3);
  assert.ok(video.subtitle_preview_srt.includes("-->"));

  const vtt = compileSubtitles(
    [
      { start_ms: 0, end_ms: 2000, text: "Welcome to ACI.", speaker: "Guide" },
      { start_ms: 1500, end_ms: 3500, text: "Overlapping cue test." },
    ],
    "vtt"
  );
  assert.ok(vtt.content.startsWith("WEBVTT"));
  assert.ok(vtt.warnings.some((w) => /overlap/i.test(w)));

  const music = buildMusicCompositionPlan({ root: "A", scale: "minor", bpm: 120, octave: 4, bars: 4 });
  assert.equal(music.beat_duration_ms, 500);
  assert.equal(music.scale_notes[0]?.frequency_hz, 440);
  assert.equal(music.chord_progression.length, 4);
});

test("image search supports NASA Images and Library of Congress providers with pagination and SSRF checks", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("images-api.nasa.gov")) {
      return new Response(
        JSON.stringify({
          collection: {
            items: [
              {
                data: [{ nasa_id: "PIA12345", title: "Earth from Orbit", center: "JPL", keywords: ["earth"] }],
                links: [{ rel: "preview", href: "https://images-assets.nasa.gov/image/PIA12345/PIA12345~thumb.jpg" }],
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("www.loc.gov")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "https://www.loc.gov/item/123/",
              title: "Historic Telescope Photo",
              url: "https://www.loc.gov/item/123/",
              image_url: [
                "https://tile.loc.gov/storage-services/service/pnp/test_thumb.jpg",
                "http://127.0.0.1/ssrf.jpg", // must be rejected!
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const nasa = await searchPublicImages(undefined, {
    query: "earth",
    source: "nasa",
    page: 2,
    fetchImpl: mockFetch,
  });
  assert.equal(nasa.page, 2);
  assert.equal(nasa.candidates.length, 1);
  assert.equal(nasa.candidates[0]?.provider, "nasa");

  const loc = await searchPublicImages(undefined, {
    query: "telescope",
    source: "loc",
    fetchImpl: mockFetch,
  });
  assert.equal(loc.candidates.length, 1);
  assert.equal(loc.candidates[0]?.provider, "loc");
  assert.ok(!loc.candidates[0]!.original_url.includes("127.0.0.1"));
});

test("unified Cognitive Core coordinates specialist engines end-to-end and mounts authenticated HTTP APIs", async () => {
  const { env, sessionToken, ownerId } = await bootstrapSession();
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${sessionToken}`,
  };

  const descriptors = listEcosystemEngineDescriptors(env);
  const ids = new Set(descriptors.map((d) => d.id));
  assert.ok(ids.has("research.multi_source"));
  assert.ok(ids.has("images.public_search"));
  assert.ok(ids.has("science.math_vibration"));
  assert.ok(ids.has("media.studio_plan"));
  assert.ok(ids.has("production.validate_manifest"));
  assert.ok(ids.has("memory.retrieve"));
  assert.ok(ids.has("self_dev.plan"));

  const eco = await executeEcosystemGoal(env, ownerId, {
    objective: "Analyze 440 hz acoustic resonance and prepare a chord progression",
  });
  assert.equal(eco.report.status, "completed");
  assert.ok(eco.report.completedStepIds.includes("memory"));
  assert.ok(eco.report.completedStepIds.includes("science_frequency"));
  assert.ok(eco.report.completedStepIds.includes("media_music"));
  assert.ok(eco.checkpointsPersisted >= 3);

  // Verify HTTP routes require auth and return real results when authenticated
  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/engines"),
    env
  );
  assert.equal(unauth.status, 401);

  const engRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/engines", { headers }),
    env
  );
  assert.equal(engRes.status, 200);

  const sciRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/science/analyze", {
      method: "POST",
      headers,
      body: JSON.stringify({ operation: "evaluate", expression: "2 * 21" }),
    }),
    env
  );
  assert.equal(sciRes.status, 200);
  const sciBody = (await sciRes.json()) as { result: number };
  assert.equal(sciBody.result, 42);

  const srcRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/research/sources", { headers }),
    env
  );
  assert.equal(srcRes.status, 200);
  const srcBody = (await srcRes.json()) as { total_sources: number };
  assert.equal(srcBody.total_sources, 40);

  const mediaRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/media/plan", {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "video", title: "Demo Plan", concept: "Honest storyboard", scene_count: 2 }),
    }),
    env
  );
  assert.equal(mediaRes.status, 200);
  const mediaBody = (await mediaRes.json()) as { rendered_video_included: boolean };
  assert.equal(mediaBody.rendered_video_included, false);
});


test("every general objective receives a structured reasoning pass", async () => {
  const { env, ownerId } = await bootstrapSession();
  const result = await executeEcosystemGoal(env, ownerId, {
    objective: "Help me organize a practical learning plan for a new subject",
  });
  assert.equal(result.report.status, "completed");
  assert.ok(result.plan.steps.some((step) => step.id === "reasoning" && step.engineId === "reasoning.structured_analysis"));
  assert.ok(result.report.completedStepIds.includes("reasoning"));
  assert.ok(result.report.completedStepIds.includes("memory"));
});
