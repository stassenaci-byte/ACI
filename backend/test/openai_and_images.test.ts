import assert from "node:assert/strict";
import test from "node:test";
import { OpenAiProvider } from "../src/ai/openai.js";
import { resetProviderHealthRegistry } from "../src/ai/model-router.js";
import { assessMicroworkerImageRequirement } from "../src/ai/image-intelligence.js";
import { estimateAiCostUsd, recordAiUsageEvent } from "../src/db/ai-usage.js";
import { isSafeHttpsUrl } from "../src/integrations/image-search.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

const FAKE_OPENAI_KEY = "sk-proj-TestSecretOpenAiKey1234567890abcdef";
const FAKE_GEMINI_KEY = "AIzaTestGeminiKeyForRouting987654";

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

test("OpenAI provider rejects missing key with 503 and disallowed model with 400", async () => {
  const { env: emptyEnv } = createTestEnv({ OPENAI_API_KEY: "" });
  const providerNoKey = new OpenAiProvider(emptyEnv);
  await assert.rejects(
    () =>
      providerNoKey.generate({
        model: "gpt-4o-mini",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      }),
    (err: unknown) => {
      const e = err as { code?: string; httpStatus?: number };
      return e.code === "AI_NOT_CONFIGURED" && e.httpStatus === 503;
    }
  );

  const { env } = createTestEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY, OPENAI_ALLOWED_MODELS: "gpt-4o-mini" });
  const provider = new OpenAiProvider(env);
  await assert.rejects(
    () =>
      provider.generate({
        model: "gpt-9-ultra-imaginary",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      }),
    (err: unknown) => {
      const e = err as { code?: string; httpStatus?: number };
      return e.code === "AI_MODEL_NOT_ALLOWED" && e.httpStatus === 400;
    }
  );
});

test("OpenAI provider sends vision image_url data URL with detail=low and parses usage", async () => {
  let capturedBody: Record<string, unknown> | null = null;
  let capturedAuth = "";

  const mockFetch: typeof fetch = async (_url, init) => {
    capturedAuth = new Headers(init?.headers).get("Authorization") ?? "";
    capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        model: "gpt-4o-mini-2024-07-18",
        choices: [{ message: { content: "{\"summary\":\"A laptop\"}" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const { env } = createTestEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY });
  const provider = new OpenAiProvider(env);
  const res = await provider.generate(
    {
      model: "gpt-4o-mini",
      responseMimeType: "application/json",
      messages: [
        {
          role: "user",
          parts: [
            { type: "text", text: "Describe" },
            {
              type: "inline_binary",
              mimeType: "image/png",
              dataBase64: "iVBORw0KGgo=",
              imageDetail: "low",
            },
          ],
        },
      ],
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(capturedAuth, `Bearer ${FAKE_OPENAI_KEY}`);
  assert.equal(res.provider, "openai");
  assert.equal(res.usage.totalTokens, 138);
  assert.deepEqual(res.parsedJson, { summary: "A laptop" });
  const messages = (capturedBody as { messages?: Array<{ content?: unknown }> } | null)?.messages ?? [];
  const parts = messages[0]?.content as Array<{ type?: string; image_url?: { url?: string; detail?: string } }>;
  const imagePart = parts.find((p) => p.type === "image_url");
  assert.equal(imagePart?.image_url?.detail, "low");
  assert.equal(imagePart?.image_url?.url, "data:image/png;base64,iVBORw0KGgo=");
});

test("OpenAI provider redacts secret keys on 401/429 and maps quota vs rate limit", async () => {
  const { env } = createTestEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY });
  const provider = new OpenAiProvider(env);

  const mock401: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        error: { message: `Incorrect API key provided: ${FAKE_OPENAI_KEY}`, code: "invalid_api_key" },
      }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  await assert.rejects(
    () =>
      provider.generate(
        { model: "gpt-4o-mini", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
        { fetchImpl: mock401 }
      ),
    (err: unknown) => {
      const e = err as Error & { code?: string };
      return (
        e.code === "AI_UNAUTHORIZED" &&
        !e.message.includes(FAKE_OPENAI_KEY) &&
        e.message.includes("[REDACTED_KEY]")
      );
    }
  );

  const mockQuota: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        error: { message: "You exceeded your current quota.", code: "insufficient_quota" },
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  await assert.rejects(
    () =>
      provider.generate(
        { model: "gpt-4o-mini", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
        { fetchImpl: mockQuota }
      ),
    (err: unknown) => (err as { code?: string }).code === "AI_QUOTA_EXHAUSTED"
  );

  const mockRate: typeof fetch = async () =>
    new Response(
      JSON.stringify({ error: { message: "Rate limit reached", code: "rate_limit_exceeded" } }),
      { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "12" } }
    );
  await assert.rejects(
    () =>
      provider.generate(
        { model: "gpt-4o-mini", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
        { fetchImpl: mockRate }
      ),
    (err: unknown) => {
      const e = err as { code?: string; options?: { retryAfterSeconds?: number } };
      return e.code === "AI_RATE_LIMITED" && e.options?.retryAfterSeconds === 12;
    }
  );
});

test("OpenAI provider streams SSE deltas and captures final usage chunk", async () => {
  const sse =
    'data: {"model":"gpt-4o-mini","choices":[{"delta":{"content":"Hello "}}]}\n\n' +
    'data: {"model":"gpt-4o-mini","choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}\n\n' +
    'data: {"model":"gpt-4o-mini","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n' +
    "data: [DONE]\n\n";

  const mockFetch: typeof fetch = async () =>
    new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });

  const { env } = createTestEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY });
  const provider = new OpenAiProvider(env);
  const deltas: string[] = [];
  let doneTotal = 0;
  for await (const evt of provider.stream(
    { model: "gpt-4o-mini", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
    { fetchImpl: mockFetch }
  )) {
    if (evt.type === "delta") deltas.push(evt.text);
    if (evt.type === "done") doneTotal = evt.response.usage.totalTokens;
  }
  assert.equal(deltas.join(""), "Hello world");
  assert.equal(doneTotal, 12);
});

test("Health, AI config, and integrations never leak OPENAI_API_KEY and mark paid tier honestly", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    OPENAI_API_KEY: FAKE_OPENAI_KEY,
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
  });
  const { token } = await bootstrapOwner(env);

  const healthRes = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/health"), env);
  const healthText = await healthRes.text();
  assert.equal(healthRes.status, 200);
  assert.ok(!healthText.includes(FAKE_OPENAI_KEY));
  const healthJson = JSON.parse(healthText) as { checks: { secrets: { openai_configured: boolean } } };
  assert.equal(healthJson.checks.secrets.openai_configured, true);

  const cfgRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/config", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const cfgText = await cfgRes.text();
  assert.equal(cfgRes.status, 200);
  assert.ok(!cfgText.includes(FAKE_OPENAI_KEY));
  const cfgJson = JSON.parse(cfgText) as { openai: { configured: boolean; paid_enabled: boolean } };
  assert.equal(cfgJson.openai.configured, true);
  assert.equal(cfgJson.openai.paid_enabled, false);

  const intRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/integrations", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const intJson = (await intRes.json()) as {
    integrations: Array<{ provider_key: string; zero_cost_tier: boolean; runtime_configured: boolean }>;
  };
  const openaiEntry = intJson.integrations.find((i) => i.provider_key === "openai");
  assert.ok(openaiEntry);
  assert.equal(openaiEntry.zero_cost_tier, false);
  assert.equal(openaiEntry.runtime_configured, true);
});

test("OpenAI paid usage is disabled by default (402), env-lock returns 403, and spending limits return 429", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    OPENAI_API_KEY: FAKE_OPENAI_KEY,
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
  });
  const { token, ownerId } = await bootstrapOwner(env);

  let openAiCalls = 0;
  const mockFetch: typeof fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.openai.com")) {
      openAiCalls += 1;
      return new Response(
        JSON.stringify({
          model: "gpt-4o-mini",
          choices: [{ message: { content: "OpenAI ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Gemini still works" }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  // Default: explicit OpenAI call blocked with 402 without hitting OpenAI upstream
  const blockedRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Say hello",
        preferred_provider: "openai",
        auto_live_retrieval: false,
        auto_retrieve_memory: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(blockedRes.status, 402);
  assert.equal(openAiCalls, 0);

  // Gemini continues working normally
  const geminiRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Say hello",
        auto_live_retrieval: false,
        auto_retrieve_memory: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(geminiRes.status, 200);
  const geminiJson = (await geminiRes.json()) as { provider: string; reply: string };
  assert.equal(geminiJson.provider, "gemini");
  assert.equal(geminiJson.reply, "Gemini still works");

  // Explicitly enable paid usage with strict daily_request_limit = 1
  const patchRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/settings", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        openai_paid_enabled: true,
        daily_request_limit: 1,
        daily_token_limit: 5000,
        daily_cost_limit_usd: 0.5,
        monthly_cost_limit_usd: 2.0,
        preferred_openai_model: "gpt-4o-mini",
      }),
    }),
    env
  );
  assert.equal(patchRes.status, 200);

  // First call succeeds and records usage
  const firstOk = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Say hello from OpenAI",
        preferred_provider: "openai",
        auto_live_retrieval: false,
        auto_retrieve_memory: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(firstOk.status, 200);
  assert.equal(openAiCalls, 1);

  // Second call is blocked with 429 AI_SPENDING_LIMIT_REACHED
  const limitRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "One too many",
        preferred_provider: "openai",
        auto_live_retrieval: false,
        auto_retrieve_memory: false,
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(limitRes.status, 429);
  assert.equal(openAiCalls, 1);

  // Check usage summary reports accurate counts
  const usageRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/usage", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(usageRes.status, 200);
  const usageJson = (await usageRes.json()) as {
    today: { openai_requests: number; openai_tokens: number };
    remaining: { openai_daily_requests: number };
  };
  assert.equal(usageJson.today.openai_requests, 1);
  assert.equal(usageJson.today.openai_tokens, 30);
  assert.equal(usageJson.remaining.openai_daily_requests, 0);

  // Verify cost estimator for paid OpenAI vs zero-cost Gemini
  assert.ok(estimateAiCostUsd("openai", "gpt-4o-mini", 1000, 1000) > 0);
  assert.equal(estimateAiCostUsd("gemini", "gemini-3.5-flash-lite", 1000, 1000), 0);

  // Env lock blocks enabling paid usage remotely
  env.OPENAI_ALLOW_PAID_USAGE = "false";
  const envLockedRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/settings", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ openai_paid_enabled: true }),
    }),
    env
  );
  assert.equal(envLockedRes.status, 403);

  // Monthly cost cap helper check
  await recordAiUsageEvent(env.DB, {
    ownerId,
    provider: "openai",
    model: "gpt-4o",
    operation: "vision",
    promptTokens: 100_000,
    completionTokens: 10_000,
    totalTokens: 110_000,
    status: "ok",
    latencyMs: 250,
  });
});

test("Image search parses Openverse, filters licenses, strips unsafe URLs, caches in D1, and falls back to Wikimedia", async () => {
  const { env } = createTestEnv();
  const { token } = await bootstrapOwner(env);

  // Unauthenticated rejected
  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/search?q=coffee"),
    env
  );
  assert.equal(unauth.status, 401);

  assert.equal(isSafeHttpsUrl("http://example.com/a.jpg"), null);
  assert.equal(isSafeHttpsUrl("https://127.0.0.1/a.jpg"), null);
  assert.equal(isSafeHttpsUrl("https://169.254.169.254/latest/meta-data"), null);
  assert.ok(isSafeHttpsUrl("https://images.example.org/photo.jpg"));

  let openverseCalls = 0;
  let wikimediaCalls = 0;

  const mockFetch: typeof fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.openverse.org")) {
      openverseCalls += 1;
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "1",
              title: "Fresh Coffee Cup",
              url: "https://cdn.example.org/coffee.jpg",
              thumbnail: "https://api.openverse.org/v1/images/1/thumb/",
              foreign_landing_url: "https://example.org/page/1",
              creator: "Alice",
              license: "cc0",
              license_version: "1.0",
              width: 1200,
              height: 800,
              source: "wikimedia",
              tags: [{ name: "coffee" }],
            },
            {
              id: "2",
              title: "Unsafe HTTP image",
              url: "http://insecure.example.org/bad.jpg",
              license: "cc0",
            },
            {
              id: "3",
              title: "Non-commercial Coffee",
              url: "https://cdn.example.org/nc.jpg",
              license: "by-nc",
              license_version: "4.0",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.includes("commons.wikimedia.org")) {
      wikimediaCalls += 1;
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "99": {
                pageid: 99,
                title: "File:Espresso_cup.jpg",
                imageinfo: [
                  {
                    url: "https://upload.wikimedia.org/wikipedia/commons/e/es.jpg",
                    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/es.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Espresso_cup.jpg",
                    width: 1024,
                    height: 768,
                    extmetadata: {
                      LicenseShortName: { value: "CC BY-SA 4.0" },
                      Artist: { value: "<a href='https://x.org'>Bob</a>" },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // First call: live Openverse + Wikimedia fallback because Openverse had only 1 valid candidate
  const first = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/search?q=coffee&license=commercial", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(first.status, 200);
  const firstJson = (await first.json()) as {
    cached: boolean;
    candidates: Array<{ title: string; original_url: string; attribution: string }>;
  };
  assert.equal(firstJson.cached, false);
  assert.equal(openverseCalls, 1);
  assert.equal(wikimediaCalls, 1);
  assert.equal(firstJson.candidates.length, 2);
  assert.ok(firstJson.candidates.every((c) => c.original_url.startsWith("https://")));
  assert.ok(!firstJson.candidates.some((c) => c.title.includes("Non-commercial")));
  assert.ok((firstJson.candidates[0]?.attribution ?? "").length > 0);

  // Second call hits D1 cache (no extra network calls)
  const second = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/search?q=coffee&license=commercial", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    mockFetch
  );
  assert.equal(second.status, 200);
  const secondJson = (await second.json()) as { cached: boolean; candidates: unknown[] };
  assert.equal(secondJson.cached, true);
  assert.equal(openverseCalls, 1);
  assert.equal(wikimediaCalls, 1);
});

test("Microworker image requirement assessment flags original capture vs acceptable existing images", async () => {
  const kyc = assessMicroworkerImageRequirement({
    title: "KYC Verification",
    instructions: "Take a selfie holding your ID card",
  });
  assert.equal(kyc.existing_image_policy, "original_capture_required");
  assert.equal(kyc.suggested_search_query, null);
  assert.equal(kyc.requires_image_generation, false);

  const proof = assessMicroworkerImageRequirement({
    title: "App Signup Bonus",
    instructions: "Upload a screenshot of your account dashboard as proof of signup",
  });
  assert.equal(proof.existing_image_policy, "original_capture_required");

  const product = assessMicroworkerImageRequirement({
    title: "Find product image",
    instructions: "Find a high-resolution stock photo or banner image of solar panels on a roof",
  });
  assert.equal(product.existing_image_policy, "acceptable");
  assert.ok(product.suggested_search_query && product.suggested_search_query.includes("solar"));

  const textOnly = assessMicroworkerImageRequirement({
    title: "Write a 2-sentence review",
    instructions: "Summarize the website homepage in two clear sentences.",
  });
  assert.equal(textOnly.existing_image_policy, "not_required");

  const { env } = createTestEnv();
  const { token } = await bootstrapOwner(env);
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/assess-requirement", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Collect banner images",
        instructions: "Find 3 reference images of modern kitchen cabinets.",
      }),
    }),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { assessment: { existing_image_policy: string } };
  assert.equal(body.assessment.existing_image_policy, "acceptable");
});

test("Image analyze enforces SSRF block, falls back to Gemini when OpenAI disabled, and uses OpenAI Vision when opted in", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    OPENAI_API_KEY: FAKE_OPENAI_KEY,
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
  });
  const { token } = await bootstrapOwner(env);

  // SSRF blocked
  const ssrfRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ image_url: "https://127.0.0.1/private.png" }),
    }),
    env
  );
  assert.equal(ssrfRes.status, 400);

  const mockFetch: typeof fetch = async (url) => {
    const u = String(url);
    if (u.includes("cdn.example.org")) {
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }
    if (u.includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: "Screenshot of a signup button",
                      visible_text: ["Sign Up"],
                      objects: ["button"],
                      products_or_brands: [],
                      instruction_explanation: "Click Sign Up to register",
                      suitability_notes: "Clear screenshot",
                      risk_flags: [],
                    }),
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 40, totalTokenCount: 120 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        model: "gpt-4o-mini",
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "Solar panel array on roof",
                visible_text: [],
                objects: ["solar panel", "roof"],
                products_or_brands: [],
                instruction_explanation: "No explicit instructions visible.",
                suitability_notes: "High resolution, no watermark",
                risk_flags: [],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 90, completion_tokens: 35, total_tokens: 125 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  // Auto provider uses Gemini Vision when OpenAI paid usage is disabled
  const autoRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        image_url: "https://cdn.example.org/screen.png",
        provider: "auto",
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(autoRes.status, 200);
  const autoJson = (await autoRes.json()) as {
    provider: string;
    image_detail: string;
    estimated_cost_usd: number;
    analysis: { visible_text: string[] };
  };
  assert.equal(autoJson.provider, "gemini");
  assert.equal(autoJson.image_detail, "low");
  assert.equal(autoJson.estimated_cost_usd, 0);
  assert.deepEqual(autoJson.analysis.visible_text, ["Sign Up"]);

  // Explicit OpenAI Vision blocked until opted in
  const blockedOpenAi = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: "iVBORw0KGgo=",
        mime_type: "image/png",
        provider: "openai",
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(blockedOpenAi.status, 402);

  // Opt in and retry OpenAI Vision
  await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/settings", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ openai_paid_enabled: true }),
    }),
    env
  );

  const openAiRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/images/analyze", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: "iVBORw0KGgo=",
        mime_type: "image/png",
        provider: "openai",
        detail: "low",
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(openAiRes.status, 200);
  const openAiJson = (await openAiRes.json()) as {
    provider: string;
    estimated_cost_usd: number;
    analysis: { summary: string };
  };
  assert.equal(openAiJson.provider, "openai");
  assert.ok(openAiJson.estimated_cost_usd > 0);
  assert.equal(openAiJson.analysis.summary, "Solar panel array on roof");
});
