import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "../src/env.js";
import { GeminiProvider } from "../src/ai/gemini.js";
import type { InferenceRequest } from "../src/ai/provider.js";

function makeEnv(): Env {
  return {
    GEMINI_API_KEY: "gemini-test-key",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
  } as unknown as Env;
}

test("Gemini adapter sends Composio function declarations and preserves function-call round trips", async () => {
  let sentBody: Record<string, unknown> | null = null;
  const provider = new GeminiProvider(makeEnv());
  const request: InferenceRequest = {
    model: "gemini-3.5-flash-lite",
    systemInstruction: "Use tools when useful.",
    tools: [{
      functionDeclarations: [{
        name: "COMPOSIO_SEARCH_TOOLS",
        description: "Search app tools.",
        parametersJsonSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
      }],
    }],
    messages: [
      { role: "user", parts: [{ type: "text", text: "Find a read-only email search tool." }] },
      {
        role: "model",
        parts: [{
          type: "function_call",
          name: "COMPOSIO_SEARCH_TOOLS",
          args: { queries: [{ use_case: "search emails" }] },
          thoughtSignature: "gemini-thought-signature",
        }],
      },
      {
        role: "user",
        parts: [{
          type: "function_response",
          name: "COMPOSIO_SEARCH_TOOLS",
          response: { result_type: "completed", data: { tools: ["GMAIL_FETCH_EMAILS"] } },
        }],
      },
    ],
  };

  const response = await provider.generate(request, {
    fetchImpl: async (_input, init) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Found the read-only email search action." }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8, totalTokenCount: 28 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });

  assert.equal(response.text, "Found the read-only email search action.");
  const payload = sentBody as unknown as {
    tools: Array<{ functionDeclarations: Array<{ name: string; parametersJsonSchema: Record<string, unknown> }> }>;
    contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
  };
  assert.equal(payload.tools[0]?.functionDeclarations[0]?.name, "COMPOSIO_SEARCH_TOOLS");
  assert.equal(payload.tools[0]?.functionDeclarations[0]?.parametersJsonSchema.type, "object");
  assert.deepEqual(payload.contents[1]?.parts[0]?.functionCall, {
    name: "COMPOSIO_SEARCH_TOOLS",
    args: { queries: [{ use_case: "search emails" }] },
  });
  assert.equal(payload.contents[1]?.parts[0]?.thoughtSignature, "gemini-thought-signature");
  assert.deepEqual(payload.contents[2]?.parts[0]?.functionResponse, {
    name: "COMPOSIO_SEARCH_TOOLS",
    response: { result_type: "completed", data: { tools: ["GMAIL_FETCH_EMAILS"] } },
  });
});

test("Gemini adapter returns native function calls for the Composio agent loop", async () => {
  const provider = new GeminiProvider(makeEnv());
  const response = await provider.generate({
    model: "gemini-3.5-flash-lite",
    messages: [{ role: "user", parts: [{ type: "text", text: "Search my connected apps." }] }],
    tools: [{ functionDeclarations: [{ name: "COMPOSIO_SEARCH_TOOLS", parametersJsonSchema: { type: "object" } }] }],
  }, {
    fetchImpl: async () => new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            functionCall: {
              name: "COMPOSIO_SEARCH_TOOLS",
              args: { queries: [{ use_case: "find connected app tools" }] },
              thoughtSignature: "sig-123",
            },
          }],
        },
        finishReason: "STOP",
      }],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 15 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }),
  });

  assert.equal(response.toolCalls?.length, 1);
  assert.equal(response.toolCalls?.[0]?.name, "COMPOSIO_SEARCH_TOOLS");
  assert.equal(response.toolCalls?.[0]?.thoughtSignature, "sig-123");
  assert.deepEqual(response.toolCalls?.[0]?.args, { queries: [{ use_case: "find connected app tools" }] });
});
