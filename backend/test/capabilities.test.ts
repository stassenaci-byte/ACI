import assert from "node:assert/strict";
import test from "node:test";
import {
  listCapabilities,
  selectExecutionRoute,
  type ExecutionCandidate,
} from "../src/ai/capabilities.js";

const candidates: ExecutionCandidate[] = [
  {
    id: "paid-premium",
    provider: "provider-a",
    capabilities: ["text"],
    cost: "paid",
    available: true,
    qualityScore: 98,
    latencyScore: 70,
  },
  {
    id: "free-fast",
    provider: "provider-b",
    capabilities: ["text"],
    cost: "free",
    available: true,
    qualityScore: 90,
    latencyScore: 95,
  },
  {
    id: "unhealthy",
    provider: "provider-c",
    capabilities: ["text"],
    cost: "free",
    available: false,
    qualityScore: 100,
    latencyScore: 100,
  },
];

test("capability catalogue distinguishes implemented from planned capabilities", () => {
  const capabilities = listCapabilities();
  assert.ok(capabilities.length >= 15);
  assert.equal(capabilities.find((item) => item.id === "chat_reasoning")?.status, "implemented");
  assert.equal(capabilities.find((item) => item.id === "video_generation")?.status, "planned");
  assert.equal(capabilities.find((item) => item.id === "procedural_video")?.storageIndependent, true);
});

test("free-first routing selects a capable healthy free route", () => {
  const decision = selectExecutionRoute(
    { requiredCapability: "text", preferFree: true, minimumQuality: 85 },
    candidates
  );
  assert.equal(decision.selected.id, "free-fast");
  assert.ok(decision.reasons.some((reason) => reason.includes("Free route")));
  assert.deepEqual(decision.alternatives, ["paid-premium"]);
});

test("routing rejects unavailable, excluded and low-quality candidates", () => {
  assert.throws(
    () => selectExecutionRoute(
      {
        requiredCapability: "text",
        minimumQuality: 99,
        excludedProviders: ["provider-c"],
      },
      candidates
    ),
    /No healthy execution route/
  );
});

test("routing is deterministic when scores tie", () => {
  const tied: ExecutionCandidate[] = [
    {
      id: "z-route",
      provider: "z-provider",
      capabilities: ["audio"],
      cost: "free",
      available: true,
      qualityScore: 80,
      latencyScore: 80,
    },
    {
      id: "a-route",
      provider: "a-provider",
      capabilities: ["audio"],
      cost: "free",
      available: true,
      qualityScore: 80,
      latencyScore: 80,
    },
  ];
  const decision = selectExecutionRoute(
    { requiredCapability: "audio", preferFree: true },
    tied
  );
  assert.equal(decision.selected.id, "a-route");
});

test("routing refuses malformed score values instead of ranking them", () => {
  const malformed = {
    ...candidates[1]!,
    id: "malformed",
    qualityScore: Number.NaN,
  };
  assert.throws(
    () => selectExecutionRoute({ requiredCapability: "text" }, [malformed]),
    /No healthy execution route/
  );
});
