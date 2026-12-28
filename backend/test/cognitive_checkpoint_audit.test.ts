import assert from "node:assert/strict";
import test from "node:test";
import { toCognitiveCheckpointAuditMetadata } from "../src/ai/cognitive-chat.js";

test("checkpoint audit metadata excludes prompt, response, output payloads and raw errors", () => {
  const privateText = "private prompt and generated response";
  const metadata = toCognitiveCheckpointAuditMetadata({
    goalId: "goal-1",
    status: "completed",
    completedStepIds: ["inference", "quality"],
    outputs: { response: privateText, token: "secret-value" },
    evidence: [{
      stepId: "quality",
      engineId: "response.quality",
      engineVersion: "1.0.0",
      status: "completed",
      startedAt: "2026-12-28T00:00:00.000Z",
      completedAt: "2026-12-28T00:00:01.000Z",
      output: { text: privateText },
      error: privateText,
    }],
  });
  const serialized = JSON.stringify(metadata);
  assert.equal(metadata.status, "completed");
  assert.deepEqual(metadata.completed_step_ids, ["inference", "quality"]);
  assert.ok(!serialized.includes(privateText));
  assert.ok(!serialized.includes("secret-value"));
  assert.ok(!("outputs" in metadata));
  assert.ok(!("error" in metadata.steps[0]!));
});
