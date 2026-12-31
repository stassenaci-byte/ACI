import assert from "node:assert/strict";
import test from "node:test";
import { verifyExtendedSchemaRows } from "../scripts/verify-d1-schema.mjs";
import {
  resetProviderHealthRegistry,
} from "../src/ai/model-router.js";
import {
  executeRoutedInference,
  RoutedOutageError,
} from "../src/ai/routed-inference.js";
import {
  inspectWorkersAiConfig,
  WorkersAiProvider,
} from "../src/ai/workers-ai.js";
import { ProviderError } from "../src/ai/provider.js";
import { runDueTasksBatch } from "../src/ai/task-executor.js";
import { generateRealCreationArtifact } from "../src/creations/generators.js";
import {
  extractOfficeOpenXmlText,
  parseZipCentralDirectoryEntries,
} from "../src/drive/office-zip-extract.js";
import { createTask, getTaskById } from "../src/db/tasks.js";
import type { Env } from "../src/env.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: Env): Promise<{ ownerId: string; token: string }> {
  const res = await handleWorkerRequest(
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
  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    owner: { id: string };
    session_token: string;
  };
  return { ownerId: body.owner.id, token: body.session_token };
}

test("WorkersAiProvider reports honest unconfigured state and executes when AI binding is present", async () => {
  const { env: unboundEnv } = createTestEnv();
  const cfgUnbound = inspectWorkersAiConfig(unboundEnv);
  assert.equal(cfgUnbound.configured, false);

  const unboundProvider = new WorkersAiProvider(unboundEnv);
  await assert.rejects(
    () =>
      unboundProvider.generate({
        model: "",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      }),
    (err: unknown) => err instanceof ProviderError && err.code === "AI_NOT_CONFIGURED"
  );

  const { env: boundEnv } = createTestEnv({
    WORKERS_AI_MODEL: "@cf/meta/llama-3.1-8b-instruct",
  });
  (boundEnv as Env).AI = {
    run: async (_model, input) => {
      assert.ok(Array.isArray(input.messages));
      return { response: '{"ok":true,"source":"workers_ai"}' };
    },
  };
  const cfgBound = inspectWorkersAiConfig(boundEnv);
  assert.equal(cfgBound.configured, true);

  const boundProvider = new WorkersAiProvider(boundEnv);
  const resp = await boundProvider.generate({
    model: "",
    messages: [{ role: "user", parts: [{ type: "text", text: "Return JSON" }] }],
    responseMimeType: "application/json",
  });
  assert.equal(resp.provider, "workers_ai");
  assert.deepEqual(resp.parsedJson, { ok: true, source: "workers_ai" });

  await assert.rejects(
    () =>
      boundProvider.generate({
        model: "",
        messages: [
          {
            role: "user",
            parts: [{ type: "inline_binary", mimeType: "image/png", dataBase64: "AAAA" }],
          },
        ],
      }),
    (err: unknown) => err instanceof ProviderError && err.code === "AI_BAD_REQUEST"
  );
});

test("executeRoutedInference fails over from Gemini 429 to OpenAI-compatible and queues on total outage", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    GEMINI_API_KEY: "AIzaSyTestFakeKeyForRouter00001",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "oss-fallback-model",
    OPENAI_COMPATIBLE_API_KEY: "sk-fallback-fake",
  });
  const { ownerId } = await bootstrapOwner(env);

  const failover = await executeRoutedInference(
    env,
    {
      model: "gemini-3.5-flash-lite",
      messages: [{ role: "user", parts: [{ type: "text", text: "Write a clean function." }] }],
    },
    {
      ownerId,
      promptText: "Write a clean function.",
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes("generativelanguage.googleapis.com")) {
          return new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
            status: 429,
            headers: { "Retry-After": "45" },
          });
        }
        if (u.includes("llm.example.com")) {
          return new Response(
            JSON.stringify({
              model: "oss-fallback-model",
              choices: [{ message: { content: "Fallback answer delivered." }, finish_reason: "stop" }],
              usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
            }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected URL: ${u}`);
      },
    }
  );

  assert.equal(failover.response.provider, "openai_compatible");
  assert.equal(failover.routing.fallback_used, true);
  assert.equal(failover.routing.attempted_providers.length, 2);
  assert.equal(failover.routing.attempted_providers[0]?.error_code, "AI_RATE_LIMITED");
  assert.equal(failover.routing.attempted_providers[1]?.outcome, "succeeded");

  // Force outage across remaining provider with queueOnOutage: true
  await assert.rejects(
    () =>
      executeRoutedInference(
        env,
        {
          model: "",
          messages: [{ role: "user", parts: [{ type: "text", text: "Need summary later" }] }],
        },
        {
          ownerId,
          promptText: "Need summary later",
          queueOnOutage: true,
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: { message: "Down" } }), { status: 503 }),
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof RoutedOutageError);
      assert.ok(err.queuedTaskId);
      return true;
    }
  );

  resetProviderHealthRegistry();
});

test("Real artifact generators produce valid DOCX/XLSX/PPTX round-tripped by office-zip-extract, plus SVG/HTML/OBJ/STL/WAV", async () => {
  const docx = await generateRealCreationArtifact({
    title: "Namibia Freelance Guide",
    body: "Step one: build a zero-cost portfolio using GitHub Pages.",
    format: "docx",
  });
  const docxEntries = parseZipCentralDirectoryEntries(docx.bytes);
  const docxText = await extractOfficeOpenXmlText(
    docx.bytes,
    docxEntries,
    docx.filename,
    docx.mimeType
  );
  assert.ok(docxText.extractedText?.includes("Namibia Freelance Guide"));
  assert.ok(docxText.extractedText?.includes("zero-cost portfolio"));

  const xlsx = await generateRealCreationArtifact({
    title: "Monthly Budget",
    body: "Item,Amount\nHosting,0\nDomain,0",
    format: "xlsx",
    rows: [
      ["Item", "CostUSD"],
      ["Cloudflare Free", 0],
      ["GitHub Pages", 0],
    ],
  });
  const xlsxEntries = parseZipCentralDirectoryEntries(xlsx.bytes);
  const xlsxText = await extractOfficeOpenXmlText(
    xlsx.bytes,
    xlsxEntries,
    xlsx.filename,
    xlsx.mimeType
  );
  assert.ok(xlsxText.extractedText?.includes("Cloudflare Free"));

  const pptx = await generateRealCreationArtifact({
    title: "ACI Vision Deck",
    body: "Intelligence\nCreation\nAutonomy",
    format: "pptx",
  });
  const pptxEntries = parseZipCentralDirectoryEntries(pptx.bytes);
  const pptxText = await extractOfficeOpenXmlText(
    pptx.bytes,
    pptxEntries,
    pptx.filename,
    pptx.mimeType
  );
  assert.ok(pptxText.extractedText?.includes("ACI Vision Deck"));

  const svg = await generateRealCreationArtifact({
    title: "Weekly Metrics",
    body: "Alpha: 12\nBeta: 24",
    format: "svg",
    svgStyle: "bar_chart",
  });
  const svgStr = new TextDecoder().decode(svg.bytes);
  assert.ok(svgStr.includes("<svg"));
  assert.ok(svgStr.includes("Weekly Metrics"));

  const html = await generateRealCreationArtifact({
    title: "Portfolio Site",
    body: "Built locally with zero fees.",
    format: "html",
  });
  assert.ok(new TextDecoder().decode(html.bytes).toLowerCase().includes("<!doctype html>"));

  const obj = await generateRealCreationArtifact({
    title: "Prototype Block",
    body: "3D mesh",
    format: "obj",
    shape: "cube",
  });
  assert.ok(new TextDecoder().decode(obj.bytes).includes("v "));

  const stl = await generateRealCreationArtifact({
    title: "Prototype Pyramid",
    body: "3D print mesh",
    format: "stl",
    shape: "pyramid",
  });
  const stlStr = new TextDecoder().decode(stl.bytes);
  assert.ok(stlStr.startsWith("solid "));
  assert.ok(stlStr.includes("endsolid "));

  const wav = await generateRealCreationArtifact({
    title: "ACI Chime",
    body: "Short chime",
    format: "wav",
    audioStyle: "chime",
  });
  const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
  assert.equal(new TextDecoder().decode(wav.bytes.subarray(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(wav.bytes.subarray(8, 12)), "WAVE");
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 22050); // 22050 Hz
  assert.equal(view.getUint16(34, true), 16); // 16-bit PCM
  assert.ok(wav.bytes.byteLength > 44);
});

test("End-to-end creations API generates, downloads with SHA-256, versions v2 WAV, publishes to Drive, and discovers zero-cost resources", async () => {
  const { env } = createTestEnv({
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
  });
  const { ownerId, token } = await bootstrapOwner(env);
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Create real DOCX artifact
  const createRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/creations", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Client Proposal",
        artifact_format: "docx",
        body: "Deliverables prepared honestly by ACI.",
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const createJson = (await createRes.json()) as {
    creation: { id: string };
    artifact: { artifact_format: string; sha256_hex: string; size_bytes: number };
  };
  assert.equal(createJson.artifact.artifact_format, "docx");
  assert.ok(createJson.artifact.size_bytes > 200);

  // Download v1 artifact
  const dlRes = await handleWorkerRequest(
    new Request(
      `https://aci-test.stassenaci.workers.dev/v1/creations/${createJson.creation.id}/download`,
      { headers: { Authorization: `Bearer ${token}` } }
    ),
    env
  );
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get("X-ACI-SHA256"), createJson.artifact.sha256_hex);

  // Generate v2 WAV artifact
  const genRes = await handleWorkerRequest(
    new Request(
      `https://aci-test.stassenaci.workers.dev/v1/creations/${createJson.creation.id}/generate`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ artifact_format: "wav", body: "Confirmation tone" }),
      }
    ),
    env
  );
  assert.equal(genRes.status, 201);
  const genJson = (await genRes.json()) as { artifact: { version_number: number; artifact_format: string } };
  assert.equal(genJson.artifact.version_number, 2);
  assert.equal(genJson.artifact.artifact_format, "wav");

  // Seed writable Drive slot 1 and verify publish-drive uploads real multipart bytes
  const { encryptSecret } = await import("../src/security/crypto.js");
  const {
    ensureFiveDriveSlotsForOwner,
    getDriveSlot,
    updateDriveSlotStatus,
    upsertDriveTokenMetadata,
  } = await import("../src/db/drive.js");
  await ensureFiveDriveSlotsForOwner(env.DB, ownerId);
  const slot = await getDriveSlot(env.DB, ownerId, 1);
  assert.ok(slot);
  const encryptedAccess = await encryptSecret("fake-access-token", env.TOKEN_ENCRYPTION_KEY!);
  const encryptedRefresh = await encryptSecret("fake-refresh-token", env.TOKEN_ENCRYPTION_KEY!);
  const seedNow = Date.now();
  await upsertDriveTokenMetadata(env.DB, {
    ownerId,
    slotId: slot.id,
    encryptedRefreshToken: encryptedRefresh.ciphertext,
    refreshTokenIv: encryptedRefresh.iv,
    encryptedAccessToken: encryptedAccess.ciphertext,
    accessTokenIv: encryptedAccess.iv,
    scopes: "https://www.googleapis.com/auth/drive",
    tokenExpiresAt: seedNow + 3600_000,
    now: seedNow,
  });
  await updateDriveSlotStatus(env.DB, {
    slotId: slot.id,
    status: "linked",
    statusNote: "Linked · Read & Write Drive OAuth active",
    googleSub: "sub-test-1",
    linkedEmail: "owner@aci.local",
    now: seedNow,
  });

  let uploadedMultipartSawRiff = false;
  const pubRes = await handleWorkerRequest(
    new Request(
      `https://aci-test.stassenaci.workers.dev/v1/creations/${createJson.creation.id}/publish-drive`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ slot_index: 1 }),
      }
    ),
    env,
    async (url, init) => {
      const u = String(url);
      if (u.includes("upload/drive/v3/files")) {
        const bodyBytes = init?.body instanceof Uint8Array
          ? init.body
          : typeof init?.body === "string"
            ? new TextEncoder().encode(init.body)
            : new Uint8Array();
        uploadedMultipartSawRiff = new TextDecoder().decode(bodyBytes).includes("RIFF");
        return new Response(
          JSON.stringify({
            id: "drive-file-123",
            name: "client-proposal.wav",
            mimeType: "audio/wav",
            webViewLink: "https://drive.google.com/file/d/drive-file-123/view",
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected Drive URL: ${u}`);
    }
  );
  assert.equal(pubRes.status, 201);
  const pubJson = (await pubRes.json()) as {
    published: boolean;
    drive_file: { file_id: string };
    publication: { remote_file_id: string };
  };
  assert.equal(pubJson.published, true);
  assert.equal(pubJson.drive_file.file_id, "drive-file-123");
  assert.equal(pubJson.publication.remote_file_id, "drive-file-123");
  assert.equal(uploadedMultipartSawRiff, true);

  // Resource discovery endpoint
  const discRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/integrations/discover?zero_cost_only=true", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(discRes.status, 200);
  const discJson = (await discRes.json()) as {
    zero_cost_default: boolean;
    resources: Array<{ zero_cost_tier: boolean; namibia_status: string }>;
  };
  assert.equal(discJson.zero_cost_default, true);
  assert.ok(discJson.resources.length > 0);
  assert.ok(discJson.resources.every((r) => r.zero_cost_tier));
});

test("Autonomous task executor enforces approval gates, recovers stale leases, backs off retries, and executes AI + artifact tasks", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    OPENAI_COMPATIBLE_BASE_URL: "https://llm.example.com",
    OPENAI_COMPATIBLE_MODEL: "oss-worker",
  });
  const { ownerId } = await bootstrapOwner(env);
  const now = Date.now();

  const gatedTask = await createTask(env.DB, {
    ownerId,
    title: "External Payment Check",
    taskType: "general",
    requiresApproval: true,
    approvalReason: "Requires owner sign-off",
    now,
  });

  const staleTask = await createTask(env.DB, {
    ownerId,
    title: "Stale Integration Check",
    taskType: "integration",
    now: now - 10_000,
  });
  await env.DB.prepare("UPDATE aci_tasks SET status = 'running' WHERE id = ? AND owner_id = ?")
    .bind(staleTask.id, ownerId)
    .run();
  await env.DB.prepare(
    `INSERT INTO aci_task_leases (task_id, owner_id, lease_owner, leased_until, attempt, updated_at)
     VALUES (?, ?, 'crashed-worker', ?, 1, ?)`
  )
    .bind(staleTask.id, ownerId, now - 5_000, now - 5_000)
    .run();

  const aiTask = await createTask(env.DB, {
    ownerId,
    title: "Draft Release Note",
    description: "Summarize completed work honestly.",
    taskType: "general",
    metadata: { artifact_format: "html" },
    now: now - 2_000,
  });

  const failingTask = await createTask(env.DB, {
    ownerId,
    title: "Flaky AI Task",
    description: "Will hit 503",
    taskType: "research",
    maxRetries: 2,
    now: now - 1_000,
  });

  const report = await runDueTasksBatch(env, ownerId, {
    maxConcurrency: 2,
    maxTasks: 10,
    now,
    fetchImpl: async (_url, init) => {
      const text = String(init?.body ?? "");
      if (text.includes("Flaky AI Task")) {
        return new Response(JSON.stringify({ error: { message: "Temporary outage" } }), {
          status: 503,
        });
      }
      return new Response(
        JSON.stringify({
          model: "oss-worker",
          choices: [{ message: { content: "Completed task output." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
        }),
        { status: 200 }
      );
    },
  });

  assert.equal(report.recovered_stale_leases, 1);
  assert.ok(report.completed_count >= 2);
  assert.ok(report.retry_scheduled_count >= 1);

  const afterGated = await getTaskById(env.DB, ownerId, gatedTask.id);
  assert.equal(afterGated?.status, "awaiting_approval");

  const afterStale = await getTaskById(env.DB, ownerId, staleTask.id);
  assert.equal(afterStale?.status, "completed");

  const afterAi = await getTaskById(env.DB, ownerId, aiTask.id);
  assert.equal(afterAi?.status, "completed");
  assert.ok(afterAi?.linked_creation_id);

  const afterFail = await getTaskById(env.DB, ownerId, failingTask.id);
  assert.equal(afterFail?.status, "pending");
  assert.equal(afterFail?.retry_count, 1);
  assert.ok((afterFail?.next_run_at ?? 0) > now);

  resetProviderHealthRegistry();
});

test("Transient provider throttling preserves the task retry budget and honors Retry-After", async () => {
  resetProviderHealthRegistry();
  const { env } = createTestEnv({
    GEMINI_API_KEY: "AIzaSyTestFakeKeyForRouter00001",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  });
  const { ownerId } = await bootstrapOwner(env);
  const now = Date.now();
  const task = await createTask(env.DB, {
    ownerId,
    title: "Retry after provider throttle",
    description: "Keep this task resumable.",
    taskType: "research",
    maxRetries: 1,
    now,
  });
  const report = await runDueTasksBatch(env, ownerId, {
    maxTasks: 1,
    maxConcurrency: 1,
    now,
    fetchImpl: async () => new Response(
      JSON.stringify({ error: { message: "Rate limited" } }),
      { status: 429, headers: { "Retry-After": "45" } }
    ),
  });
  assert.equal(report.retry_scheduled_count, 1);
  const after = await getTaskById(env.DB, ownerId, task.id);
  assert.equal(after?.status, "pending");
  assert.equal(after?.retry_count, 0);
  assert.ok((after?.next_run_at ?? 0) >= now + 45_000);
  assert.match(after?.last_error ?? "", /Rate limited/);
  resetProviderHealthRegistry();
});

test("verifyExtendedSchemaRows confirms migration 0010 tables and indexes exist", async () => {
  const { env } = createTestEnv();
  const masterRows = (
    await env.DB.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table','index')").all<{
      type: string;
      name: string;
    }>()
  ).results;
  const { readdirSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const migrationRows = readdirSync(resolve(process.cwd(), "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({ name }));

  const check = verifyExtendedSchemaRows(masterRows, migrationRows);
  assert.equal(check.passed, true, JSON.stringify(check));
});


test("Procedural Motion Studio exports a self-contained animated HTML scene without external services", async () => {
  const motion = await generateRealCreationArtifact({
    title: "ACI Motion Identity",
    body: "An original animated identity, built locally from code.",
    format: "motion",
  });
  const html = new TextDecoder().decode(motion.bytes);
  assert.equal(motion.filename, "aci-motion-identity.html");
  assert.equal(motion.mimeType, "text/html; charset=utf-8");
  assert.equal(motion.generatorKind, "aci_procedural_motion_html");
  assert.ok(html.includes("@keyframes spin"));
  assert.ok(html.includes("prefers-reduced-motion"));
  assert.ok(html.includes("An original animated identity"));
  assert.ok(!html.includes("https://"));
  assert.ok(motion.sha256Hex.length === 64);
});


test("Procedural Music Studio exports a valid Standard MIDI composition with tempo, chords and melody", async () => {
  const midi = await generateRealCreationArtifact({
    title: "ACI Original Composition",
    body: "Original four-bar composition.",
    format: "mid",
    musicRoot: "A",
    musicScale: "minor",
    musicBpm: 96,
    musicBars: 4,
  });
  assert.equal(midi.filename, "aci-original-composition.mid");
  assert.equal(midi.mimeType, "audio/midi");
  assert.equal(midi.generatorKind, "aci_procedural_midi_composition");
  assert.ok(midi.bytes.length > 100);
  assert.equal(new TextDecoder().decode(midi.bytes.subarray(0, 4)), "MThd");
  assert.equal(new TextDecoder().decode(midi.bytes.subarray(14, 18)), "MTrk");
  assert.ok(midi.sha256Hex.length === 64);
});


test("Parametric 3D generator creates distinct sphere and torus meshes from prompts", async () => {
  const sphere = await generateRealCreationArtifact({
    title: "Sphere model",
    body: "Create a smooth sphere mesh.",
    format: "obj",
  });
  const torus = await generateRealCreationArtifact({
    title: "Torus model",
    body: "Create a torus mesh.",
    format: "stl",
  });
  const sphereText = new TextDecoder().decode(sphere.bytes);
  const torusText = new TextDecoder().decode(torus.bytes);
  assert.match(sphereText, /Shape: sphere/);
  assert.match(torusText, /solid torus-model/);
  assert.match(torusText, /facet normal/);
  assert.ok((sphereText.match(/^v /gm) ?? []).length > 100);
  assert.ok((torusText.match(/facet normal/g) ?? []).length > 400);
});


test("Vector Design Studio infers and renders logo and poster templates as SVG", async () => {
  const logo = await generateRealCreationArtifact({
    title: "North Star Studio",
    body: "Design a clean brand logo.",
    format: "svg",
  });
  const poster = await generateRealCreationArtifact({
    title: "Launch Day",
    body: "Create a poster for our new product.",
    format: "svg",
  });
  const logoSvg = new TextDecoder().decode(logo.bytes);
  const posterSvg = new TextDecoder().decode(poster.bytes);
  assert.ok(logoSvg.includes("BRAND MARK"));
  assert.ok(logoSvg.includes(">NS</text>"));
  assert.ok(posterSvg.includes("CREATED WITH ACI"));
  assert.ok(posterSvg.includes("Launch Day"));
  assert.equal(logo.mimeType, "image/svg+xml");
  assert.equal(poster.mimeType, "image/svg+xml");
});


test("Procedural Music Studio renders a multi-bar original composition as playable PCM WAV", async () => {
  const wav = await generateRealCreationArtifact({
    title: "Original Song",
    body: "Compose original music in A minor at a steady tempo.",
    format: "wav",
    musicRoot: "A",
    musicScale: "minor",
    musicBpm: 96,
    musicBars: 4,
  });
  const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
  assert.equal(new TextDecoder().decode(wav.bytes.subarray(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(wav.bytes.subarray(8, 12)), "WAVE");
  assert.equal(wav.mimeType, "audio/wav");
  assert.ok(view.getUint32(40, true) > 300_000);
  assert.ok(wav.previewText.includes("original procedural composition"));
  assert.ok(wav.sha256Hex.length === 64);
});
