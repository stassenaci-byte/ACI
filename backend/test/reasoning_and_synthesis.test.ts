import assert from "node:assert/strict";
import test from "node:test";
import {
  computeBayesianUpdate,
  decomposeProblem,
  detectFallaciesAndBiases,
  estimateFermi,
  evaluateDecisionMatrix,
  runPremortemAnalysis,
} from "../src/ai/reasoning-engine.js";
import {
  findConceptPath,
  synthesizeKnowledgeGraph,
} from "../src/ai/knowledge-synthesis-engine.js";
import {
  findRootBisection,
  minimizeGoldenSection,
  solveLinearSystem,
} from "../src/ai/science-math-engine.js";
import { classifyCognitiveObjectiveDomains, decomposeGoalIntoCognitivePlan, listEcosystemEngineDescriptors } from "../src/ai/cognitive-ecosystem.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapSession() {
  const { env } = createTestEnv();
  const res = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "reason@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string };
  return { env, sessionToken: body.session_token };
}

test("Bayesian updater computes exact posterior, odds, Bayes factor, and sensitivity sweep", () => {
  const res = computeBayesianUpdate({ prior: 0.01, sensitivity: 0.99, falsePositiveRate: 0.05 });
  assert.ok(Math.abs(res.posterior - 0.166667) < 0.001, `got ${res.posterior}`);
  assert.ok(Math.abs(res.bayes_factor - 19.8) < 0.01);
  assert.equal(res.sensitivity_sweep.length, 7);
  assert.throws(() => computeBayesianUpdate({ prior: 0, sensitivity: 0.9, falsePositiveRate: 0.1 }));
});

test("Decision matrix ranks options accurately and detects +/-20% sensitivity flips", () => {
  const close = evaluateDecisionMatrix({
    criteria: [
      { name: "cost", weight: 50, higherIsBetter: false },
      { name: "speed", weight: 50, higherIsBetter: true },
    ],
    options: [
      { name: "Option A", scores: { cost: 10, speed: 5 } },
      { name: "Option B", scores: { cost: 20, speed: 10 } },
    ],
  });
  assert.equal(close.ranked.length, 2);
  assert.ok(close.sensitivity_flips.length > 0, "Expected tied/close options to flip on +/-20% swing");
  assert.equal(close.robust, false);

  const dominant = evaluateDecisionMatrix({
    criteria: [
      { name: "cost", weight: 60, higherIsBetter: false },
      { name: "reliability", weight: 40, higherIsBetter: true },
    ],
    options: [
      { name: "Free Verified", scores: { cost: 0, reliability: 98 } },
      { name: "Paid Fragile", scores: { cost: 500, reliability: 60 } },
    ],
  });
  assert.equal(dominant.winner, "Free Verified");
  assert.equal(dominant.robust, true);
  assert.equal(dominant.sensitivity_flips.length, 0);
});

test("Fermi estimator computes geometric mean, order-of-magnitude spread, and dominant driver", () => {
  const res = estimateFermi([
    { name: "daily_queries", low: 100, expected: 500, high: 2000 },
    { name: "tokens_per_query", low: 400, expected: 600, high: 800 },
  ]);
  assert.equal(res.low_bound, 40_000);
  assert.equal(res.expected_value, 300_000);
  assert.equal(res.high_bound, 1_600_000);
  assert.equal(res.dominant_uncertainty_driver, "daily_queries");
  assert.ok(res.uncertainty_span_decades > 1);
});

test("Fallacy detector flags cognitive biases, returns 0 on clean prose, and decomposes/premortems cleanly", () => {
  const biased = detectFallaciesAndBiases(
    "We already spent months on this so we can't quit now, and experts say it is guaranteed to succeed."
  );
  assert.ok(biased.detections.length >= 3);
  assert.ok(biased.risk_score >= 60);

  const clean = detectFallaciesAndBiases(
    "On the 120-sample benchmark, version 2.1 reduced median latency from 48 ms to 31 ms."
  );
  assert.equal(clean.detections.length, 0);
  assert.equal(clean.risk_score, 0);

  const dec = decomposeProblem("Refactor Android Retrofit client for offline resilience");
  assert.equal(dec.goal_type, "engineering");
  assert.equal(dec.execution_checklist.length, 4);

  const pm = runPremortemAnalysis("Deploy new caching layer with zero downtime");
  assert.equal(pm.failure_modes.length, 4);
});

test("Knowledge graph extracts entities, corroborates across sources, computes entropy, and finds multi-hop paths", () => {
  const graph = synthesizeKnowledgeGraph(
    [
      {
        id: "d1",
        title: "RFC 9110 HTTP Semantics",
        summary: "HTTP uses QUIC transport over UDP.",
        source_id: "rfc_editor",
        evidence_class: "verified_primary",
        reliability_score: 96,
      },
      {
        id: "d2",
        title: "QUIC and TLS 1.3 Security Review",
        summary: "QUIC mandates TLS encryption for handshake safety.",
        source_id: "semantic_scholar",
        evidence_class: "peer_reviewed_literature",
        reliability_score: 90,
      },
    ],
    { conceptPairs: [{ from: "RFC9110", to: "TLS" }] }
  );
  assert.equal(graph.unique_source_count, 2);
  assert.ok(graph.corroborated_entity_count >= 1, "QUIC should be corroborated by both sources");
  assert.ok(graph.evidence_consensus_score >= 65);
  assert.ok(graph.uncertainty_entropy > 0 && graph.uncertainty_entropy <= 1);
  assert.equal(graph.paths.length, 1);
  assert.equal(graph.paths[0]!.found, true);
  assert.ok(graph.paths[0]!.hops >= 2, `expected multi-hop path, got ${JSON.stringify(graph.paths[0])}`);

  const direct = findConceptPath(graph.edges, "nonexistent_a", "nonexistent_b");
  assert.equal(direct.found, false);
});

test("Numerical solvers solve linear systems, find roots, and minimize functions accurately", () => {
  const lin = solveLinearSystem(
    [
      [2, 1, -1],
      [-3, -1, 2],
      [-2, 1, 2],
    ],
    [8, -11, -3]
  );
  assert.deepEqual(lin.solution, [2, 3, -1]);
  assert.ok(lin.max_residual < 1e-8);
  assert.throws(() => solveLinearSystem([[1, 2], [2, 4]], [3, 6]));

  const root = findRootBisection("x^2 - 2", 1, 2);
  assert.equal(root.converged, true);
  assert.ok(Math.abs(root.root - Math.SQRT2) < 1e-7);

  const min = minimizeGoldenSection("(x - 3)^2 + 5", -2, 10);
  assert.ok(Math.abs(min.x_min - 3) < 1e-5);
  assert.ok(Math.abs(min.f_min - 5) < 1e-5);
});

test("self-employment goals route through research, reasoning, specialists and optional creation in the Cognitive Core", () => {
  const plan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-self-employment",
    objective: "Research self-employment opportunities and build a mobile app to sell services",
    now: 1_798_700_000_000,
  });
  const routes = plan.steps.map((step) => step.engineId);
  assert.deepEqual(routes, [
    "memory.retrieve",
    "reasoning.structured_analysis",
    "research.multi_source",
    "engineering.specialists",
    "creation.project_scaffold",
  ]);
  assert.ok(plan.goal.constraints.includes("free_first"));
  assert.ok(plan.goal.constraints.includes("owner_approval_for_mutations"));
});

test("HTTP routes /v1/reasoning/analyze, /v1/research/synthesize, and ecosystem registry enforce auth and work end-to-end", async () => {
  const { env, sessionToken } = await bootstrapSession();
  const ids = listEcosystemEngineDescriptors(env).map((d) => d.id);
  assert.ok(ids.includes("reasoning.structured_analysis"));
  assert.ok(ids.includes("knowledge.graph_synthesis"));

  // Unauthenticated must be rejected
  const unauth = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/reasoning/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "bayes", prior: 0.2, sensitivity: 0.9, false_positive_rate: 0.1 }),
    }),
    env
  );
  assert.equal(unauth.status, 401);

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${sessionToken}`,
  };

  const bayesRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/reasoning/analyze", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ operation: "bayes", prior: 0.1, sensitivity: 0.9, false_positive_rate: 0.08 }),
    }),
    env
  );
  assert.equal(bayesRes.status, 200);
  const bayesBody = (await bayesRes.json()) as { posterior: number };
  assert.ok(bayesBody.posterior > 0.5 && bayesBody.posterior < 0.6);

  const synthRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/research/synthesize", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        documents: [
          { id: "1", title: "CVE-2024-9999 TLS Flaw", summary: "Affects OpenSSL 3.0.1.", source_id: "nvd_cves", evidence_class: "verified_primary", reliability_score: 97 },
          { id: "2", title: "OpenSSL Security Patch", summary: "CVE-2024-9999 patched in 3.0.2.", source_id: "osv_vulnerabilities", evidence_class: "verified_primary", reliability_score: 95 },
        ],
      }),
    }),
    env
  );
  assert.equal(synthRes.status, 200);
  const synthBody = (await synthRes.json()) as { corroborated_entity_count: number; evidence_consensus_score: number };
  assert.ok(synthBody.corroborated_entity_count >= 1);
  assert.ok(synthBody.evidence_consensus_score >= 70);
});


test("multi-domain objective routing discovers research, visual, mathematics, media, and ordinary engineering engines", () => {
  const mixedDomains = classifyCognitiveObjectiveDomains(
    "Research the latest evidence and build an Android app that displays relevant images"
  );
  assert.ok(mixedDomains.includes("research"));
  assert.ok(mixedDomains.includes("engineering"));
  assert.ok(mixedDomains.includes("creation"));
  assert.ok(mixedDomains.includes("visual"));

  const codingPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-engineering",
    objective: "Build an Android app for tracking daily tasks",
  });
  const codingEngines = codingPlan.steps.map((step) => step.engineId);
  assert.ok(codingEngines.includes("engineering.specialists"));
  assert.ok(codingEngines.includes("creation.project_scaffold"));
  assert.ok(codingPlan.steps.find((step) => step.id === "specialists")?.dependsOn?.includes("reasoning"));

  const troubleshootingPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-troubleshooting",
    objective: "Fix the app crash when opening the settings screen",
  });
  assert.ok(troubleshootingPlan.steps.some((step) => step.engineId === "engineering.specialists"));

  const researchPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-research",
    objective: "Investigate the latest evidence about solar energy efficiency",
  });
  assert.ok(researchPlan.steps.some((step) => step.engineId === "research.multi_source"));

  const imagePlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-visual",
    objective: "Find photographs of the Namib desert",
  });
  assert.ok(imagePlan.steps.some((step) => step.engineId === "images.public_search"));

  const mathPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-math",
    objective: "Calculate 12 * 14",
  });
  assert.ok(mathPlan.steps.some((step) => step.engineId === "science.math_vibration"));

  const videoPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-video",
    objective: "Create a short video storyboard about ocean conservation",
  });
  assert.ok(videoPlan.steps.some((step) => step.engineId === "media.studio_plan"));

  const musicPlan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-music",
    objective: "Compose an original melody in a minor scale",
  });
  assert.ok(musicPlan.steps.some((step) => step.engineId === "media.studio_plan"));
});


test("multi-domain specialist steps explicitly depend on the memory-grounded reasoning pass", () => {
  const plan = decomposeGoalIntoCognitivePlan({
    ownerId: "owner-dependency-graph",
    objective: "Research solar evidence, build an Android app with images, calculate 12 * 14, and create a video storyboard",
    now: 1_798_700_000_000,
  });
  const byId = new Map(plan.steps.map((step) => [step.id, step]));
  assert.deepEqual(byId.get("reasoning")?.dependsOn, ["memory"]);
  for (const step of plan.steps.filter((candidate) => !["memory", "reasoning"].includes(candidate.id))) {
    assert.ok(step.dependsOn?.includes("reasoning"), `${step.id} must consume the reasoning checkpoint`);
  }
  const specialists = byId.get("specialists");
  if (specialists && byId.has("research")) assert.ok(specialists.dependsOn?.includes("research"));
  const scaffold = byId.get("project_scaffold");
  if (scaffold) assert.ok(scaffold.dependsOn?.includes("specialists"));
});
