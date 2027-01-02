import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "../src/env.js";
import { executeCognitiveChatTurn } from "../src/ai/cognitive-chat.js";
import type { ComposioSdkSession } from "../src/integrations/composio-sdk.js";
import type { InferenceRequest } from "../src/ai/provider.js";
import { SqliteD1Database } from "./helpers/sqliteD1.js";

function makeEnv(): Env {
  return {
    DB: new SqliteD1Database(),
    GEMINI_API_KEY: "gemini-test-key",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
    COMPOSIO_API_KEY: "composio-test-key",
  } as unknown as Env;
}

test("Cognitive Chat executes Composio session tools and feeds verified results back to Gemini", async () => {
  const env = makeEnv();
  const executed: Array<{ slug: string; args: Record<string, unknown> }> = [];
  const session: ComposioSdkSession = {
    sessionId: "session-owner-1",
    config: { connected_accounts: {} },
    async update(config) {
      this.config = { connected_accounts: config.connectedAccounts };
      return this.config;
    },
    async tools() { return []; },
    async authorize() { return { id: "ca-1", redirectUrl: "https://connect.composio.dev/link/1" }; },
    async execute(slug, args = {}) {
      executed.push({ slug, args });
      return {
        resultType: "completed",
        data: { matching_tools: [{ slug: "GMAIL_FETCH_EMAILS", risk_level: "read_only" }] },
        logId: "composio-log-1",
      };
    },
  };

  const sentBodies: Array<Record<string, unknown>> = [];
  let callIndex = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    callIndex += 1;
    if (callIndex === 1) {
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: "COMPOSIO_SEARCH_TOOLS",
                args: { queries: [{ use_case: "find read-only email search" }] },
              },
              thoughtSignature: "signed-thought",
            }],
          },
          finishReason: "STOP",
        }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4, totalTokenCount: 24 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      candidates: [{
        content: { parts: [{ text: "I found the read-only Gmail email retrieval tool." }] },
        finishReason: "STOP",
      }],
      usageMetadata: { promptTokenCount: 28, candidatesTokenCount: 12, totalTokenCount: 40 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const request: InferenceRequest = {
    model: "gemini-3.5-flash-lite",
    systemInstruction: "Use Composio tools when needed.",
    messages: [{ role: "user", parts: [{ type: "text", text: "Find a read-only email retrieval tool." }] }],
    tools: [{
      functionDeclarations: [{
        name: "COMPOSIO_SEARCH_TOOLS",
        description: "Search Composio.",
        parametersJsonSchema: { type: "object", properties: { queries: { type: "array" } } },
      }],
    }],
  };

  const result = await executeCognitiveChatTurn(env, request, {
    ownerId: "owner-1",
    promptText: "Find a read-only email retrieval tool.",
    taskType: "reasoning",
    allowPaidProviders: false,
    preferredProviderId: "gemini",
    requireFunctionCalling: true,
    composioSession: session,
    fetchImpl,
  });

  assert.equal(result.response.text, "I found the read-only Gmail email retrieval tool.");
  assert.equal(callIndex, 2);
  assert.deepEqual(executed, [{
    slug: "COMPOSIO_SEARCH_TOOLS",
    args: { queries: [{ use_case: "find read-only email search" }] },
  }]);

  const secondContents = sentBodies[1]?.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
  assert.equal(secondContents[1]?.role, "model");
  assert.equal(secondContents[1]?.parts[0]?.thoughtSignature, "signed-thought");
  assert.equal(secondContents[2]?.role, "user");
  assert.equal((secondContents[2]?.parts[0]?.functionResponse as { name?: string })?.name, "COMPOSIO_SEARCH_TOOLS");
});
