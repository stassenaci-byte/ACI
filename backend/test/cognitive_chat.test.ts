import assert from "node:assert/strict";
import test from "node:test";
import { evaluateCognitiveChatOutput } from "../src/ai/cognitive-chat.js";

test("Cognitive quality engine flags a possible secret echo before delivery", () => {
  const result = evaluateCognitiveChatOutput({
    prompt: "What is the key?",
    reply: "The token is sk-12345678901234567890123456789012",
    sourceCount: 0,
    retrievedMemoryCount: 0,
  });
  assert.equal(result.verdict, "weak");
  assert.ok(result.flags.includes("possible_secret_echo"));
});

test("Cognitive quality engine accounts for grounded source and memory context", () => {
  const result = evaluateCognitiveChatOutput({
    prompt: "Summarize the provided report.",
    reply: "The report describes three major findings and their supporting evidence in detail.",
    sourceCount: 2,
    retrievedMemoryCount: 3,
  });
  assert.ok(result.evidenceScore >= 90);
  assert.ok(!result.flags.includes("missing_requested_evidence"));
});
