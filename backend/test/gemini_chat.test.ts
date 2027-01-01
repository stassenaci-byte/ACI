import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  return ((await res.json()) as { session_token: string }).session_token;
}

async function linkSlot(
  env: ReturnType<typeof createTestEnv>["env"],
  sessionToken: string,
  slotIndex: number,
  accessMode: "readonly" | "readwrite"
) {
  const scope =
    accessMode === "readwrite"
      ? "https://www.googleapis.com/auth/drive openid"
      : "https://www.googleapis.com/auth/drive.readonly openid";
  const start = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/slots/${slotIndex}/oauth/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ access_mode: accessMode }),
    }),
    env
  );
  const state = new URL(((await start.json()) as { authorization_url: string }).authorization_url)
    .searchParams.get("state")!;

  const callbackRes = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_gemini_${slotIndex}&state=${encodeURIComponent(state)}`
    ),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: `ya29.slot-${slotIndex}`,
            refresh_token: `1//ref-${slotIndex}`,
            expires_in: 3600,
            scope,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ id: `sub-${slotIndex}`, email: `slot${slotIndex}@gmail.com` }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(callbackRes.status, 200);
}

test("AI config and Gemini fail closed without exposing GEMINI_API_KEY, enforce model allowlist, and persist multi-turn history", async () => {
  // 1. Missing GEMINI_API_KEY -> /v1/ai/config reports configured=false and /v1/chat/turns fails 503
  const { env: noKeyEnv } = createTestEnv();
  const noKeyToken = await bootstrapOwner(noKeyEnv);

  const noKeyCfg = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/config", {
      headers: { Authorization: `Bearer ${noKeyToken}` },
    }),
    noKeyEnv
  );
  assert.equal(noKeyCfg.status, 200);
  const noKeyCfgJson = (await noKeyCfg.json()) as { configured: boolean; default_model: string };
  assert.equal(noKeyCfgJson.configured, false);

  const noKeyChat = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${noKeyToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Hello" }),
    }),
    noKeyEnv
  );
  assert.equal(noKeyChat.status, 503);
  assert.equal(((await noKeyChat.json()) as { code: string }).code, "AI_NOT_CONFIGURED");

  // 2. Configured GEMINI_API_KEY + model allowlist + multi-turn D1 history
  const secretKey = "AIzaSy-secret-gemini-key-never-leak";
  const { env } = createTestEnv({
    GEMINI_API_KEY: secretKey,
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite,gemini-3.5-flash-lite-custom",
  });
  const token = await bootstrapOwner(env);

  // Disallowed model rejected
  const disallowed = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Hi", model: "gemini-1.0-pro" }),
    }),
    env
  );
  assert.equal(disallowed.status, 400);
  assert.equal(((await disallowed.json()) as { code: string }).code, "AI_MODEL_NOT_ALLOWED");

  // Turn 1
  const requestsToGemini: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  const turn1Res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Summarize ACI auth architecture",
        system_instruction: "Answer with bullet points.",
        temperature: 0.2,
      }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requestsToGemini.push({ url, headers, body });
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: "- Single-owner PBKDF2 + D1 sessions" }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 12, totalTokenCount: 37 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(turn1Res.status, 200);
  const turn1Text = await turn1Res.text();
  assert.ok(!turn1Text.includes(secretKey), "Response must never leak GEMINI_API_KEY");
  const turn1Json = JSON.parse(turn1Text) as {
    conversation_id: string;
    model: string;
    reply: string;
    usage: { total_tokens: number };
  };
  assert.equal(turn1Json.model, "gemini-3.5-flash-lite");
  assert.equal(turn1Json.usage.total_tokens, 37);

  // Verify Gemini API key was passed only via x-goog-api-key header, not URL query string
  assert.equal(requestsToGemini.length, 1);
  assert.ok(requestsToGemini[0]!.url.includes("/models/gemini-3.5-flash-lite:generateContent"));
  assert.ok(!requestsToGemini[0]!.url.includes(secretKey));
  assert.equal(requestsToGemini[0]!.headers.get("x-goog-api-key"), secretKey);

  // Turn 2 sends prior history to Gemini using explicit allowlisted model override
  const turn2Res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: turn1Json.conversation_id,
        prompt: "What about Drive tokens?",
        model: "gemini-3.5-flash-lite-custom",
      }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = JSON.parse(String(init?.body ?? "{}")) as { contents: Array<{ role: string }> };
      assert.ok(url.includes("gemini-3.5-flash-lite-custom:generateContent"));
      assert.equal(body.contents.length, 3); // prior user + prior model + current user
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Encrypted with AES-256-GCM in D1." }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 15, totalTokenCount: 55 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(turn2Res.status, 200);

  // Verify D1 conversation turns retrieval
  const historyRes = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/chat/conversations/${turn1Json.conversation_id}/turns`,
      { headers: { Authorization: `Bearer ${token}` } }
    ),
    env
  );
  assert.equal(historyRes.status, 200);
  const historyJson = (await historyRes.json()) as { turns: Array<{ role: string }> };
  assert.equal(historyJson.turns.length, 4);
});

test("factual chat questions trigger bounded live retrieval and disclose when sources are unavailable", async () => {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  });
  const token = await bootstrapOwner(env);
  const requestedUrls: string[] = [];
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Explain binary search recursion" }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Binary search halves a sorted search interval at each step." }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 12, totalTokenCount: 32 },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("mock upstream unavailable", { status: 503 });
    }
  );

  assert.equal(res.status, 200);
  const body = await res.json() as {
    knowledge_attribution?: {
      live_retrieval_attempted?: boolean;
      live_retrieval_trigger?: string;
      live_source_count?: number;
      live_retrieval_disclosure?: string | null;
    };
    warnings?: string[];
  };
  assert.ok(requestedUrls.some((url) => url.includes("en.wikipedia.org")));
  assert.ok(requestedUrls.some((url) => url.includes("www.wikidata.org")));
  assert.equal(body.knowledge_attribution?.live_retrieval_attempted, true);
  assert.equal(body.knowledge_attribution?.live_retrieval_trigger, "explicit_factual_or_research");
  assert.equal(body.knowledge_attribution?.live_source_count, 0);
  assert.ok(body.warnings?.some((warning) => warning.includes("Live retrieval unavailable/empty")));
});

test("explicit factual retrieval opt-out is accurately attributed and makes no source requests", async () => {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  });
  const token = await bootstrapOwner(env);
  const requestedUrls: string[] = [];
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "What is binary search?", auto_live_retrieval: false }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (!url.includes("generativelanguage.googleapis.com")) {
        throw new Error(`Unexpected live retrieval request: ${url}`);
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Binary search finds an item in sorted data by repeatedly halving the search interval." }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 16, candidatesTokenCount: 16, totalTokenCount: 32 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  );

  assert.equal(res.status, 200);
  const body = await res.json() as {
    knowledge_attribution?: {
      live_retrieval_attempted?: boolean;
      live_retrieval_trigger?: string;
      live_source_count?: number;
    };
  };
  assert.equal(requestedUrls.length, 1);
  assert.equal(body.knowledge_attribution?.live_retrieval_attempted, false);
  assert.equal(body.knowledge_attribution?.live_retrieval_trigger, "disabled_by_request");
  assert.equal(body.knowledge_attribution?.live_source_count, 0);
});

test("Gemini supports structured JSON output, SSE streaming, Drive grounding citations, creations, and saving back to Drive", async () => {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  });
  const token = await bootstrapOwner(env);
  await linkSlot(env, token, 1, "readonly");
  await linkSlot(env, token, 2, "readwrite");

  // 1. Structured JSON mode
  const jsonModeRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Return status object",
        response_mode: "json",
        response_schema: { type: "OBJECT", properties: { summary: { type: "STRING" } } },
      }),
    }),
    env,
    async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        generationConfig: { responseMimeType: string; responseSchema?: unknown };
      };
      assert.equal(body.generationConfig.responseMimeType, "application/json");
      assert.ok(body.generationConfig.responseSchema);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"summary":"ready"}' }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(jsonModeRes.status, 200);
  const jsonModeData = (await jsonModeRes.json()) as {
    structured_output: { summary: string };
  };
  assert.equal(jsonModeData.structured_output.summary, "ready");

  // 2. SSE streaming mode
  const streamRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Stream response", stream: true }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.includes(":streamGenerateContent?alt=sse"));
      const ssePayload =
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hello " }] } }] })}\n\n` +
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: "World" }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
        })}\n\n`;
      return new Response(ssePayload, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
  );
  assert.equal(streamRes.status, 200);
  assert.match(streamRes.headers.get("Content-Type") ?? "", /text\/event-stream/);
  const streamBody = await streamRes.text();
  assert.ok(streamBody.includes("event: meta"));
  assert.ok(streamBody.includes('event: delta\ndata: {"text":"Hello "}'));
  assert.ok(streamBody.includes('event: delta\ndata: {"text":"World"}'));
  assert.ok(streamBody.includes("event: done"));

  // 3. Drive Grounding (read-only slot 1 markdown + binary limitation) + save_as_creation + save_to_drive (writable slot 2)
  const groundedRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Synthesize attached files",
        drive_context: { slot_index: 1, file_ids: ["note-1", "blob-1"] },
        save_as_creation: { title: "Synthesis Report", category: "document" },
        save_to_drive: { slot_index: 2, file_name: "synthesis.md", mime_type: "text/markdown" },
      }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/files/note-1") && url.includes("alt=media")) {
        return new Response("Milestone 1 complete.", { status: 200 });
      }
      if (url.includes("/files/note-1")) {
        return new Response(
          JSON.stringify({ id: "note-1", name: "roadmap.md", mimeType: "text/markdown", size: "21" }),
          { status: 200 }
        );
      }
      if (url.includes("/files/blob-1") && url.includes("alt=media")) {
        return new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 });
      }
      if (url.includes("/files/blob-1")) {
        return new Response(
          JSON.stringify({ id: "blob-1", name: "archive.bin", mimeType: "application/octet-stream", size: "4" }),
          { status: 200 }
        );
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        const geminiBody = JSON.stringify(init?.body ?? "");
        assert.ok(geminiBody.includes("Milestone 1 complete."));
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "# Report\nMilestone 1 complete." }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 20, totalTokenCount: 80 },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/upload/drive/v3/files")) {
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer ya29.slot-2");
        return new Response(
          JSON.stringify({
            id: "saved-drv-1",
            name: "synthesis.md",
            mimeType: "text/markdown",
            webViewLink: "https://drive.google.com/file/d/saved-drv-1/view",
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected grounded URL: ${url}`);
    }
  );
  assert.equal(groundedRes.status, 200);
  const groundedJson = (await groundedRes.json()) as {
    sources: Array<{ file_name: string; grounding_mode: string }>;
    warnings: string[];
    saved_creation: { id: string; title: string; category: string } | null;
    saved_drive_file: { slot_index: number; file_id: string; name: string } | null;
  };
  assert.equal(groundedJson.sources.length, 2);
  assert.ok(groundedJson.warnings.some((w) => w.includes("archive.bin")));
  assert.equal(groundedJson.saved_creation?.title, "Synthesis Report");
  assert.equal(groundedJson.saved_drive_file?.slot_index, 2);
  assert.equal(groundedJson.saved_drive_file?.file_id, "saved-drv-1");

  // 4. Gemini quota exhaustion error mapping (429 AI_QUOTA_EXHAUSTED)
  const quotaRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Trigger quota" }),
    }),
    env,
    async () =>
      new Response(
        JSON.stringify({
          error: {
            status: "RESOURCE_EXHAUSTED",
            message: "Quota exceeded for quota metric 'Generate Content'",
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "30" } }
      )
  );
  assert.equal(quotaRes.status, 429);
  assert.equal(quotaRes.headers.get("Retry-After"), "30");
  assert.equal(((await quotaRes.json()) as { code: string }).code, "AI_QUOTA_EXHAUSTED");

  // 5. Transient 429 rate-limit maps to AI_RATE_LIMITED & retry, while save_to_drive on readonly slot fails 403
  const rateLimitRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Trigger rate limit" }),
    }),
    env,
    async () =>
      new Response(JSON.stringify({ error: { message: "Too many requests" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "5" },
      })
  );
  assert.equal(rateLimitRes.status, 429);
  assert.equal(rateLimitRes.headers.get("Retry-After"), "5");
  assert.equal(((await rateLimitRes.json()) as { code: string }).code, "AI_RATE_LIMITED");

  const saveRoRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Reply",
        save_to_drive: { slot_index: 1, file_name: "blocked.md" },
      }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Answer" }] }, finishReason: "STOP" }],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected call: ${url}`);
    }
  );
  assert.equal(saveRoRes.status, 403);
  assert.equal(((await saveRoRes.json()) as { code: string }).code, "INSUFFICIENT_DRIVE_SCOPE");
});

test("gemini-3.5-flash-lite defaults reject retired model, preserve legacy D1 conversations, filter thought parts, and redact keys", async () => {
  const secretKey = "AIzaSy-secret-35-key-never-expose";
  const { env, db } = createTestEnv({
    GEMINI_API_KEY: secretKey,
  });
  const token = await bootstrapOwner(env);

  // 1. Default /v1/ai/config and /v1/health select gemini-3.5-flash-lite with no retired models
  const cfgRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/config", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(cfgRes.status, 200);
  const cfgJson = (await cfgRes.json()) as { default_model: string; allowed_models: string[] };
  assert.equal(cfgJson.default_model, "gemini-3.5-flash-lite");
  assert.deepEqual(cfgJson.allowed_models, ["gemini-3.5-flash-lite"]);

  const healthRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(healthRes.status, 200);
  const healthText = await healthRes.text();
  assert.ok(!healthText.includes(secretKey));
  const healthJson = JSON.parse(healthText) as { checks: { ai: { model: string; configured: boolean } } };
  assert.equal(healthJson.checks.ai.configured, true);
  assert.equal(healthJson.checks.ai.model, "gemini-3.5-flash-lite");

  // 2. Retired gemini-2.5-flash is rejected when not allowlisted
  const retiredRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Hi", model: "gemini-2.5-flash" }),
    }),
    env
  );
  assert.equal(retiredRes.status, 400);
  assert.equal(((await retiredRes.json()) as { code: string }).code, "AI_MODEL_NOT_ALLOWED");

  // 3. Seed an existing D1 conversation originally created with gemini-2.5-flash
  const ownerRow = await db.prepare("SELECT id FROM aci_owners LIMIT 1").first<{ id: string }>();
  assert.ok(ownerRow?.id);
  const legacyConvId = "conv-legacy-25-flash";
  const now = Date.now() - 10_000;
  await db
    .prepare(
      `INSERT INTO chat_conversations (id, owner_id, title, system_instruction, default_model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(legacyConvId, ownerRow.id, "Legacy Thread", "Be concise.", "gemini-2.5-flash", now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO chat_turns (id, conversation_id, owner_id, role, content, provider, model, prompt_tokens, candidates_tokens, total_tokens, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind("turn-old-u", legacyConvId, ownerRow.id, "user", "Previous question", null, null, null, null, null, now)
    .run();
  await db
    .prepare(
      `INSERT INTO chat_turns (id, conversation_id, owner_id, role, content, provider, model, prompt_tokens, candidates_tokens, total_tokens, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind("turn-old-m", legacyConvId, ownerRow.id, "model", "Previous answer", "gemini", "gemini-2.5-flash", 10, 8, 18, now + 1)
    .run();

  // Continuing without passing model uses gemini-3.5-flash-lite, ignores thought parts in JSON mode, and stores totalTokenCount including thoughtsTokenCount
  const legacyContinueRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: legacyConvId,
        prompt: "Continue in JSON",
        response_mode: "json",
        response_schema: { type: "OBJECT", properties: { status: { type: "STRING" } } },
      }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      assert.ok(url.includes("/models/gemini-3.5-flash-lite:generateContent"));
      assert.ok(!url.includes("gemini-2.5-flash"));
      assert.ok(!url.includes(secretKey));
      assert.equal(headers.get("x-goog-api-key"), secretKey);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "internal reasoning should be filtered", thought: true },
                  { text: '{"status":"migrated"}' },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 20,
            candidatesTokenCount: 6,
            thoughtsTokenCount: 12,
            totalTokenCount: 38,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(legacyContinueRes.status, 200);
  const legacyJsonText = await legacyContinueRes.text();
  assert.ok(!legacyJsonText.includes(secretKey));
  assert.ok(!legacyJsonText.includes("internal reasoning should be filtered"));
  const legacyJson = JSON.parse(legacyJsonText) as {
    model: string;
    reply: string;
    structured_output: { status: string };
    usage: { prompt_tokens: number; candidates_tokens: number; total_tokens: number };
  };
  assert.equal(legacyJson.model, "gemini-3.5-flash-lite");
  assert.equal(legacyJson.reply, '{"status":"migrated"}');
  assert.equal(legacyJson.structured_output.status, "migrated");
  assert.deepEqual(legacyJson.usage, { prompt_tokens: 20, candidates_tokens: 6, total_tokens: 38 });

  // Verify D1 conversation updated default_model and preserved history
  const convRow = await db
    .prepare("SELECT default_model FROM chat_conversations WHERE id = ?")
    .bind(legacyConvId)
    .first<{ default_model: string }>();
  assert.equal(convRow?.default_model, "gemini-3.5-flash-lite");

  const turnsRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/chat/conversations/${legacyConvId}/turns`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(turnsRes.status, 200);
  const turnsJson = (await turnsRes.json()) as {
    turns: Array<{ model: string | null; usage: { total_tokens: number } | null }>;
  };
  assert.equal(turnsJson.turns.length, 4);
  assert.equal(turnsJson.turns[1]?.model, "gemini-2.5-flash");
  assert.equal(turnsJson.turns[3]?.model, "gemini-3.5-flash-lite");
  assert.equal(turnsJson.turns[3]?.usage?.total_tokens, 38);

  // 4. Streaming uses gemini-3.5-flash-lite:streamGenerateContent?alt=sse and filters thought chunks
  const streamRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Stream check", stream: true }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.includes("/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse"));
      assert.ok(!url.includes(secretKey));
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), secretKey);
      const ssePayload =
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hidden thought", thought: true }] } }] })}\n\n` +
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Visible answer" }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, thoughtsTokenCount: 5, totalTokenCount: 17 },
        })}\n\n`;
      return new Response(ssePayload, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
  );
  assert.equal(streamRes.status, 200);
  const streamText = await streamRes.text();
  assert.ok(!streamText.includes("Hidden thought"));
  assert.ok(!streamText.includes(secretKey));
  assert.ok(streamText.includes("Visible answer"));
  assert.ok(streamText.includes('"model":"gemini-3.5-flash-lite"'));
  assert.ok(streamText.includes('"total_tokens":17'));

  // 5. Upstream error message echoing API key is redacted
  const errRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Trigger upstream error" }),
    }),
    env,
    async () =>
      new Response(
        JSON.stringify({ error: { message: `Bad request with key ${secretKey}` } }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(errRes.status, 400);
  const errText = await errRes.text();
  assert.ok(!errText.includes(secretKey));
  assert.ok(errText.includes("[REDACTED_KEY]"));
});

test("legacy conversation with null default_model recovers cleanly and rejected retired model never overwrites default_model", async () => {
  const { env, db } = createTestEnv({
    GEMINI_API_KEY: "AIzaSy-regression-test-key-000000",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
  });
  const token = await bootstrapOwner(env);
  const ownerRow = await db.prepare("SELECT id FROM aci_owners LIMIT 1").first<{ id: string }>();
  assert.ok(ownerRow?.id);

  // Seed a legacy conversation where default_model is NULL
  const nullConvId = "conv-legacy-null-model";
  const now = Date.now() - 5_000;
  await db
    .prepare(
      `INSERT INTO chat_conversations (id, owner_id, title, system_instruction, default_model, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    )
    .bind(nullConvId, ownerRow.id, "Null Model Thread", "Be helpful.", now, now)
    .run();

  // Sending a disallowed retired model returns 400 and must NOT overwrite default_model
  const badRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: nullConvId,
        prompt: "Try retired model",
        model: "gemini-2.5-flash",
      }),
    }),
    env
  );
  assert.equal(badRes.status, 400);
  assert.equal(((await badRes.json()) as { code: string }).code, "AI_MODEL_NOT_ALLOWED");

  const afterBad = await db
    .prepare("SELECT default_model FROM chat_conversations WHERE id = ?")
    .bind(nullConvId)
    .first<{ default_model: string | null }>();
  assert.equal(afterBad?.default_model, null);

  // Continuing with body.model omitted selects gemini-3.5-flash-lite and repairs default_model
  const okRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: nullConvId,
        prompt: "Continue normally",
      }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.includes("/models/gemini-3.5-flash-lite:generateContent"));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Recovered cleanly." }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(okRes.status, 200);
  assert.equal(((await okRes.json()) as { model: string }).model, "gemini-3.5-flash-lite");

  const afterOk = await db
    .prepare("SELECT default_model FROM chat_conversations WHERE id = ?")
    .bind(nullConvId)
    .first<{ default_model: string | null }>();
  assert.equal(afterOk?.default_model, "gemini-3.5-flash-lite");

  // Sending a rejected retired model against the healthy conversation preserves gemini-3.5-flash-lite
  const badRes2 = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: nullConvId,
        prompt: "Try retired model again",
        model: "gemini-2.5-flash",
      }),
    }),
    env
  );
  assert.equal(badRes2.status, 400);
  const afterBad2 = await db
    .prepare("SELECT default_model FROM chat_conversations WHERE id = ?")
    .bind(nullConvId)
    .first<{ default_model: string | null }>();
  assert.equal(afterBad2?.default_model, "gemini-3.5-flash-lite");
});

test("same-millisecond legacy conversation turns always return user before model deterministically", async () => {
  const { env, db } = createTestEnv({
    GEMINI_API_KEY: "AIzaSy-tiebreak-test-key-000000",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
  });
  const token = await bootstrapOwner(env);
  const ownerRow = await db.prepare("SELECT id FROM aci_owners LIMIT 1").first<{ id: string }>();
  assert.ok(ownerRow?.id);

  const convId = "conv-same-ms-tiebreak";
  const sameTs = 1_700_000_000_000;
  await db
    .prepare(
      `INSERT INTO chat_conversations (id, owner_id, title, system_instruction, default_model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(convId, ownerRow.id, "Tiebreak Thread", "Be concise.", "gemini-2.5-flash", sameTs, sameTs)
    .run();

  // Seed legacy turns with identical created_at and reverse-alphabetical IDs, plus model inserted first
  await db
    .prepare(
      `INSERT INTO chat_turns (id, conversation_id, owner_id, role, content, provider, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind("aaa-model-turn", convId, ownerRow.id, "model", "Legacy reply", "gemini", "gemini-2.5-flash", sameTs)
    .run();
  await db
    .prepare(
      `INSERT INTO chat_turns (id, conversation_id, owner_id, role, content, provider, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind("zzz-user-turn", convId, ownerRow.id, "user", "Legacy prompt", null, null, sameTs)
    .run();

  // Continue conversation with instant mocked response (often same ms)
  const contRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/chat/turns", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ conversation_id: convId, prompt: "Follow-up question" }),
    }),
    env,
    async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Follow-up answer" }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(contRes.status, 200);

  const turnsRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/chat/conversations/${convId}/turns`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(turnsRes.status, 200);
  const turnsJson = (await turnsRes.json()) as {
    turns: Array<{ role: string; model: string | null; content: string; created_at: number }>;
  };
  assert.equal(turnsJson.turns.length, 4);
  assert.equal(turnsJson.turns[0]?.role, "user");
  assert.equal(turnsJson.turns[1]?.role, "model");
  assert.equal(turnsJson.turns[1]?.model, "gemini-2.5-flash");
  assert.equal(turnsJson.turns[2]?.role, "user");
  assert.equal(turnsJson.turns[2]?.model, null);
  assert.equal(turnsJson.turns[3]?.role, "model");
  assert.equal(turnsJson.turns[3]?.model, "gemini-3.5-flash-lite");
  assert.ok(turnsJson.turns[3]!.created_at > turnsJson.turns[2]!.created_at);
});


