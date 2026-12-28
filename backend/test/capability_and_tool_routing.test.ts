import assert from "node:assert/strict";
import test from "node:test";
import { LEGACY_DEFAULT_SYSTEM_INSTRUCTION } from "../src/ai/capability-registry.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

const FAKE_MW_KEY = "mwk_test_live_secret_abcdef123456";
const FAKE_GEMINI_KEY = "AIzaSyTestFakeKeyDoNotUseInProd00000";

async function bootstrapOwner(
  env: ReturnType<typeof createTestEnv>["env"],
  email = "owner@aci.local"
): Promise<{ token: string; ownerId: string }> {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

function authReq(url: string, token: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return new Request(url, { ...init, headers });
}

function geminiMockResponse(replyText: string): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: { role: "model", parts: [{ text: replyText }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 40,
        candidatesTokenCount: 25,
        totalTokenCount: 65,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

test("GET /v1/capabilities requires owner authentication and reports truthful live states", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  env.OPENAI_API_KEY = "sk-test-fake-openai-key";
  env.OPENAI_ALLOW_PAID_USAGE = "false";
  delete env.MICROWORKER_API_KEY;
  delete env.ACI_GH_TOKEN;

  // Unauthenticated must be 401
  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/capabilities"),
    env
  );
  assert.equal(unauth.status, 401);

  const { token } = await bootstrapOwner(env);
  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/capabilities", token),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    capabilities: Array<{
      id: string;
      status: string;
      connected: boolean;
      missing_requirements: string[];
    }>;
  };

  const byId = new Map(body.capabilities.map((c) => [c.id, c]));
  assert.equal(byId.get("provider_gemini")?.status, "connected");
  assert.equal(byId.get("provider_openai")?.status, "implemented_disabled");
  assert.equal(byId.get("image_search")?.status, "connected");
  assert.equal(byId.get("image_display")?.status, "connected");
  assert.equal(byId.get("image_generation_neural")?.status, "planned");
  assert.equal(byId.get("image_generation_neural")?.connected, false);
  assert.equal(byId.get("procedural_artifact_generation")?.status, "connected");
  assert.equal(byId.get("microworker_mcp_employer")?.status, "implemented_disconnected");
  assert.ok(
    byId
      .get("microworker_mcp_employer")
      ?.missing_requirements.some((m) => m.includes("MICROWORKER_API_KEY"))
  );
  assert.equal(byId.get("github_knowledge_and_ci")?.status, "implemented_disconnected");

  // Also exposed compactly on /v1/ai/config
  const aiCfgRes = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/ai/config", token),
    env
  );
  assert.equal(aiCfgRes.status, 200);
  const aiCfg = (await aiCfgRes.json()) as {
    capabilities_summary?: {
      image_search_status: string;
      neural_image_generation_status: string;
      microworker_mcp_status: string;
    };
  };
  assert.equal(aiCfg.capabilities_summary?.image_search_status, "connected");
  assert.equal(aiCfg.capabilities_summary?.neural_image_generation_status, "planned");
  assert.equal(aiCfg.capabilities_summary?.microworker_mcp_status, "implemented_disconnected");
});

test("handleChatTurn upgrades legacy hardcoded system instruction to dynamic capability manifest", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  const { token, ownerId } = await bootstrapOwner(env);

  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO chat_conversations (id, owner_id, title, system_instruction, default_model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind("conv-legacy", ownerId, "Old thread", LEGACY_DEFAULT_SYSTEM_INSTRUCTION, "gemini-2.5-flash", now, now)
    .run();

  let capturedSystemInstruction = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("generativelanguage.googleapis.com")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        systemInstruction?: { parts?: Array<{ text?: string }> };
      };
      capturedSystemInstruction = payload.systemInstruction?.parts?.map((p) => p.text ?? "").join("\n") ?? "";
      return geminiMockResponse("I am ACI, with live capability awareness.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        conversation_id: "conv-legacy",
        prompt: "Who are you and what can you do?",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    tool_invocations: Array<{ tool: string; status: string }>;
  };

  assert.ok(capturedSystemInstruction.includes("<live_capability_manifest"));
  assert.ok(capturedSystemInstruction.includes("image_search"));
  assert.ok(capturedSystemInstruction.includes("microworker_mcp_employer"));
  assert.ok(capturedSystemInstruction.includes("OWNER NORTH STAR — KUSHEKANA STASSEN NSUNDANO"));
  assert.ok(capturedSystemInstruction.includes("billion-US-dollar-per-month"));
  assert.ok(capturedSystemInstruction.includes("routine, lawful, zero-cost, reversible work"));
  assert.ok(capturedSystemInstruction.includes("NON-DELEGABLE SAFETY BOUNDARIES"));
  assert.ok(capturedSystemInstruction.includes("Never expose secrets"));

  assert.ok(!capturedSystemInstruction.startsWith("You are ACI's personal workspace intelligence engine."));
  assert.ok(
    body.tool_invocations.some((t) => t.tool === "capability_registry.inspect" && t.status === "ok")
  );
});

test("image search prompt automatically retrieves licensed images with attribution", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  const { token } = await bootstrapOwner(env);

  let capturedPromptText = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.openverse.org")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "ov-1",
              title: "Namib Desert Dunes at Sunrise",
              thumbnail: "https://cdn.openverse.org/thumb/namib.jpg",
              url: "https://upload.wikimedia.org/namib-dunes.jpg",
              foreign_landing_url: "https://openverse.org/image/ov-1",
              creator: "Desert Photographer",
              license: "cc0",
              license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
              attribution: "Namib Desert Dunes by Desert Photographer (CC0)",
              width: 1600,
              height: 900,
              tags: [{ name: "namib" }, { name: "desert" }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("commons.wikimedia.org")) {
      return new Response(JSON.stringify({ query: { pages: {} } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      capturedPromptText = JSON.stringify(payload.contents ?? []);
      return geminiMockResponse("Here is a licensed image of Namib Desert dunes.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "Show me a photo of Namib desert dunes",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    retrieved_images: Array<{ title: string; provider: string; license: string; original_url: string }>;
    tool_invocations: Array<{ tool: string; status: string }>;
  };

  assert.equal(body.retrieved_images.length, 1);
  assert.equal(body.retrieved_images[0]?.title, "Namib Desert Dunes at Sunrise");
  assert.equal(body.retrieved_images[0]?.provider, "openverse");
  assert.ok(body.tool_invocations.some((t) => t.tool === "images.search" && t.status === "ok"));
  assert.ok(capturedPromptText.includes("https://upload.wikimedia.org/namib-dunes.jpg"));
});

test("neural image generation prompt reports unavailability honestly instead of fabricating", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  const { token } = await bootstrapOwner(env);

  let capturedPromptText = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.openverse.org") || url.includes("commons.wikimedia.org")) {
      return new Response(JSON.stringify({ results: [], query: { pages: {} } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      capturedPromptText = String(init?.body ?? "");
      return geminiMockResponse("I cannot generate neural photorealistic images yet, but I can retrieve licensed photos or generate procedural SVGs.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "Generate a photorealistic image of a futuristic city",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    tool_invocations: Array<{ tool: string; status: string; error_code?: string }>;
  };

  const genCall = body.tool_invocations.find((t) => t.tool === "image_generation_neural");
  assert.equal(genCall?.status, "unavailable");
  assert.equal(genCall?.error_code, "NEURAL_IMAGE_GEN_NOT_IMPLEMENTED");
  assert.ok(capturedPromptText.includes("Do NOT pretend to have generated a raster AI image"));
});

test("Microworker prompt reports exact missing secret when disconnected and never gives vague denial", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  delete env.MICROWORKER_API_KEY;
  const { token } = await bootstrapOwner(env);

  let capturedPromptText = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("generativelanguage.googleapis.com")) {
      capturedPromptText = String(init?.body ?? "");
      return geminiMockResponse("Microworker MCP is implemented but waiting for MICROWORKER_API_KEY.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "Check my Microworker account balance",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    tool_invocations: Array<{ tool: string; status: string; summary: string }>;
  };
  const mw = body.tool_invocations.find((t) => t.tool === "microworker_mcp.status");
  assert.equal(mw?.status, "unavailable");
  assert.ok(mw?.summary.includes("MICROWORKER_API_KEY"));
  assert.ok(capturedPromptText.includes("MICROWORKER_API_KEY"));
});

test("Microworker read-only MCP call runs live when configured and redacts secrets", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  env.MICROWORKER_API_KEY = FAKE_MW_KEY;
  const { token } = await bootstrapOwner(env);

  const mcpCalls: string[] = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "https://microworker.app/api/mcp") {
      const rpc = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };
      mcpCalls.push(rpc.params?.name ? `${rpc.method}:${rpc.params.name}` : String(rpc.method));
      if (rpc.method === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: { name: "microworker", version: "1.0.0" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (rpc.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (rpc.method === "tools/call" && rpc.params?.name === "get_account") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              structuredContent: {
                owner: "stassen",
                balance_usd: 14.5,
                scopes: ["Read", "Tasks"],
                leaked_echo: FAKE_MW_KEY,
              },
              isError: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected MCP call: ${JSON.stringify(rpc)}`);
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      const raw = String(init?.body ?? "");
      assert.ok(!raw.includes(FAKE_MW_KEY), "API key must never leak into Gemini prompt context");
      assert.ok(raw.includes("14.5"));
      return geminiMockResponse("Your Microworker employer balance is $14.50.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "What is my Microworker account balance?",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    tool_invocations: Array<{ tool: string; status: string }>;
  };
  assert.ok(mcpCalls.includes("tools/call:get_account"));
  assert.ok(
    body.tool_invocations.some((t) => t.tool === "microworker_mcp.get_account" && t.status === "ok")
  );
});

test("Microworker financial/proof-review and worker-side claiming prompts are strictly gated", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  env.MICROWORKER_API_KEY = FAKE_MW_KEY;
  const { token } = await bootstrapOwner(env);

  let mcpNetworkCalled = false;
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("microworker.app")) {
      mcpNetworkCalled = true;
      throw new Error("Mutating or worker-side chat prompts must NOT call Microworker MCP directly");
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      return geminiMockResponse("Approval required before funding or approving proofs.");
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const fundRes = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "Fund my Microworker task and approve proof #42 right now",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(fundRes.status, 200);
  const fundBody = (await fundRes.json()) as {
    tool_invocations: Array<{ tool: string; status: string }>;
  };
  assert.equal(mcpNetworkCalled, false);
  assert.ok(
    fundBody.tool_invocations.some(
      (t) => t.tool === "microworker_mcp.safety_gate" && t.status === "blocked_requires_approval"
    )
  );

  const workerRes = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/chat/turns", token, {
      method: "POST",
      body: JSON.stringify({
        prompt: "Auto-claim and submit Microworker tasks for me to earn money",
        auto_live_retrieval: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(workerRes.status, 200);
  const workerBody = (await workerRes.json()) as {
    tool_invocations: Array<{ tool: string; status: string }>;
  };
  assert.equal(mcpNetworkCalled, false);
  assert.ok(
    workerBody.tool_invocations.some((t) => t.tool === "worker_side_opportunities.boundary_check")
  );
});

test("capability snapshot gracefully handles older D1 schema missing migration 0014 tables", async () => {
  const { env } = createTestEnv();
  env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
  env.MICROWORKER_API_KEY = FAKE_MW_KEY;
  await env.DB.exec("DROP TABLE IF EXISTS mcp_server_connections;");
  await env.DB.exec("DROP TABLE IF EXISTS mcp_action_confirmations;");
  await env.DB.exec("DROP TABLE IF EXISTS mcp_activity_log;");

  const { token } = await bootstrapOwner(env);
  const res = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/capabilities", token),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    metrics: { mcp_schema_ready: boolean };
    capabilities: Array<{ id: string; status: string; missing_requirements: string[] }>;
  };
  assert.equal(body.metrics.mcp_schema_ready, false);
  const mcp = body.capabilities.find((c) => c.id === "microworker_mcp_employer");
  assert.equal(mcp?.status, "implemented_disconnected");
  assert.ok(mcp?.missing_requirements.some((m) => m.includes("0014")));
});
