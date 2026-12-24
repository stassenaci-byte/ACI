import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPromptTaskType,
  isProviderInCooldown,
  recordProviderFailure,
  recordProviderSuccess,
  resetProviderHealthRegistry,
  selectRouteForTask,
} from "../src/ai/model-router.js";
import {
  inspectOpenAiCompatibleConfig,
  OpenAiCompatibleProvider,
  validateOpenAiCompatibleBaseUrl,
} from "../src/ai/openai-compatible.js";
import { listProviderDescriptors, resolveInferenceProvider } from "../src/ai/provider-registry.js";
import { ProviderError } from "../src/ai/provider.js";
import type { Env } from "../src/env.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapAndGetToken(env: Env): Promise<string> {
  const bootstrapRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        display_name: "ACI Owner",
        password: "StrongPassword!12345",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(bootstrapRes.status, 201);
  const body = (await bootstrapRes.json()) as { session_token?: string };
  assert.ok(body.session_token);
  return body.session_token;
}

test("SSRF validation protects OpenAI-compatible base URL configuration", () => {
  assert.equal(validateOpenAiCompatibleBaseUrl("https://api.example.com/v1").ok, true);
  assert.equal(validateOpenAiCompatibleBaseUrl("http://localhost:11434").ok, true);
  assert.equal(validateOpenAiCompatibleBaseUrl("http://127.0.0.1:8080/v1/").normalized, "http://127.0.0.1:8080/v1");

  assert.equal(validateOpenAiCompatibleBaseUrl("http://api.example.com/v1").ok, false);
  assert.equal(validateOpenAiCompatibleBaseUrl("https://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateOpenAiCompatibleBaseUrl("https://10.0.0.5/v1").ok, false);
  assert.equal(validateOpenAiCompatibleBaseUrl("https://user:pass@api.example.com/v1").ok, false);

  const { env: envMissingModel } = createTestEnv({
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "",
  });
  const cfg = inspectOpenAiCompatibleConfig(envMissingModel);
  assert.equal(cfg.configured, false);
  assert.ok(cfg.validationError?.includes("OPENAI_COMPATIBLE_MODEL"));
});

test("OpenAiCompatibleProvider generates text, parses JSON, redacts secrets, and rejects binary multimodal", async () => {
  const secretKey = "sk-test-secret-value-998877";
  const { env } = createTestEnv({
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "llama-free-mini",
    OPENAI_COMPATIBLE_API_KEY: secretKey,
  });

  const provider = resolveInferenceProvider(env, "openai_compatible");
  assert.ok(provider instanceof OpenAiCompatibleProvider);

  const okResp = await provider.generate(
    {
      model: "llama-free-mini",
      systemInstruction: "Respond in JSON.",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      responseMimeType: "application/json",
    },
    {
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "https://llm.example.com/v1/chat/completions");
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers.Authorization, `Bearer ${secretKey}`);
        return new Response(
          JSON.stringify({
            model: "llama-free-mini",
            choices: [{ message: { content: '{"status":"ok"}' }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200 }
        );
      },
    }
  );
  assert.equal(okResp.provider, "openai_compatible");
  assert.deepEqual(okResp.parsedJson, { status: "ok" });
  assert.equal(okResp.usage.totalTokens, 15);

  await assert.rejects(
    () =>
      provider.generate(
        {
          model: "llama-free-mini",
          messages: [
            { role: "user", parts: [{ type: "inline_binary", mimeType: "image/png", dataBase64: "AAAA" }] },
          ],
        },
        { fetchImpl: async () => new Response("", { status: 200 }) }
      ),
    (err: unknown) => err instanceof ProviderError && err.code === "AI_BAD_REQUEST"
  );

  await assert.rejects(
    () =>
      provider.generate(
        {
          model: "llama-free-mini",
          messages: [{ role: "user", parts: [{ type: "text", text: "Fail" }] }],
        },
        {
          fetchImpl: async () =>
            new Response(`Invalid key ${secretKey} rejected`, { status: 401 }),
        }
      ),
    (err: unknown) =>
      err instanceof ProviderError &&
      err.code === "AI_UNAUTHORIZED" &&
      !err.message.includes(secretKey) &&
      err.message.includes("[REDACTED]")
  );
});

test("model router handles task classification, cooldown failover, and honest queueing", () => {
  resetProviderHealthRegistry();

  assert.equal(classifyPromptTaskType("Write a Kotlin unit test for Compose UI"), "coding");
  assert.equal(classifyPromptTaskType("Draft a storyboard and script for a video"), "creative");
  assert.equal(classifyPromptTaskType("Summarize this DOCX report"), "document");
  assert.equal(classifyPromptTaskType("Analyze this architecture trade-off"), "reasoning");
  assert.equal(classifyPromptTaskType("Hi"), "fast_qa");
  assert.equal(classifyPromptTaskType("Describe image", { hasBinaryMedia: true }), "multimodal");

  const { env: envBoth } = createTestEnv({
    GEMINI_API_KEY: "gem-test-key",
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "oss-coder-7b",
  });
  const providers = listProviderDescriptors(envBoth);
  const now = 1_700_000_000_000;

  const normalDecision = selectRouteForTask({
    taskType: "coding",
    availableProviders: providers,
    nowMs: now,
  });
  assert.equal(normalDecision.selected_provider, "gemini");
  assert.equal(normalDecision.should_queue, false);

  // Put Gemini into rate-limit cooldown -> should automatically route coding to openai_compatible
  recordProviderFailure("gemini", "AI_RATE_LIMITED", { retryAfterSeconds: 45, nowMs: now });
  assert.equal(isProviderInCooldown("gemini", now + 5_000).inCooldown, true);

  const failoverDecision = selectRouteForTask({
    taskType: "coding",
    availableProviders: providers,
    nowMs: now + 5_000,
  });
  assert.equal(failoverDecision.selected_provider, "openai_compatible");
  assert.equal(failoverDecision.selected_model, "oss-coder-7b");
  assert.equal(failoverDecision.should_queue, false);
  assert.equal(failoverDecision.cooldown_providers[0]?.provider_id, "gemini");

  // Multimodal during Gemini cooldown cannot fall back to text-only adapter -> should queue honestly
  const mmQueued = selectRouteForTask({
    taskType: "multimodal",
    requiresMultimodal: true,
    availableProviders: providers,
    nowMs: now + 5_000,
  });
  assert.equal(mmQueued.selected_provider, null);
  assert.equal(mmQueued.should_queue, true);
  assert.ok(mmQueued.queued_reason);

  // Put secondary in cooldown too -> queue all tasks honestly
  recordProviderFailure("openai_compatible", "AI_UPSTREAM_ERROR", { nowMs: now + 5_000 });
  const bothDown = selectRouteForTask({
    taskType: "fast_qa",
    availableProviders: providers,
    nowMs: now + 6_000,
  });
  assert.equal(bothDown.should_queue, true);
  assert.equal(bothDown.cooldown_providers.length, 2);

  recordProviderSuccess("gemini");
  assert.equal(isProviderInCooldown("gemini", now + 6_000).inCooldown, false);
  resetProviderHealthRegistry();
});

test("GET /v1/ai/config and POST /v1/ai/route enforce owner auth and return router metadata", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    GEMINI_API_KEY: "gem-test-key",
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "oss-mini",
  });

  const unauth = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/ai/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hello" }),
    }),
    env
  );
  assert.equal(unauth.status, 401);

  const token = await bootstrapAndGetToken(env);
  const cfgRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/ai/config", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(cfgRes.status, 200);
  const cfgJson = (await cfgRes.json()) as {
    provider: string;
    configured: boolean;
    default_model: string;
    providers: Array<{ id: string; configured: boolean }>;
    router: { configured_count: number; default_provider: string };
  };
  assert.equal(cfgJson.provider, "gemini");
  assert.equal(cfgJson.configured, true);
  assert.equal(cfgJson.default_model, "gemini-3.5-flash-lite");
  assert.equal(cfgJson.providers.length, 3);
  assert.equal(cfgJson.router.configured_count, 2);
  assert.equal(cfgJson.router.default_provider, "gemini");

  const routeRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/ai/route", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt: "Fix a SQL query bug in Kotlin" }),
    }),
    env
  );
  assert.equal(routeRes.status, 200);
  const routeJson = (await routeRes.json()) as {
    decision: { task_type: string; selected_provider: string; should_queue: boolean };
  };
  assert.equal(routeJson.decision.task_type, "coding");
  assert.equal(routeJson.decision.selected_provider, "gemini");
  assert.equal(routeJson.decision.should_queue, false);

  const badTask = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/ai/route", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ task_type: "unknown_mode" }),
    }),
    env
  );
  assert.equal(badTask.status, 400);
});
