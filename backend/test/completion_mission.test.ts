import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { listProviderDescriptors, resolveInferenceProvider } from "../src/ai/provider-registry.js";
import {
  extractOfficeOpenXmlText,
  extractReadableTextSnippetsFromZip,
  parseZipCentralDirectoryEntries,
} from "../src/drive/office-zip-extract.js";
import { handleWorkerRequest } from "../src/index.js";
import {
  EXPECTED_EXTENDED_MIGRATIONS,
  verifyExtendedSchemaRows,
  verifySqliteMasterRows,
} from "../scripts/verify-d1-schema.mjs";
import { createTestEnv } from "./helpers/sqliteD1.js";

function buildZipBuffer(entries: Array<{ name: string; content: string; deflate?: boolean }>): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.from(entry.content, "utf8");
    const useDeflate = entry.deflate === true;
    const dataBuf = useDeflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = useDeflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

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

test("verifyExtendedSchemaRows confirms all 0001-0009 tables and indexes on real SQLite D1", () => {
  const { db } = createTestEnv();
  const rows = db.raw
    .prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index')")
    .all() as Array<{ type: string; name: string; tbl_name: string }>;
  const coreMigrations = [
    { name: "0001_initial_schema.sql" },
    { name: "0002_owner_singleton_and_auth_limits.sql" },
    { name: "0003_google_connector_foundation.sql" },
  ];
  const extMigrations = EXPECTED_EXTENDED_MIGRATIONS.map((name) => ({ name }));

  const coreReport = verifySqliteMasterRows(rows, coreMigrations);
  assert.equal(coreReport.passed, true, `Core missing: ${coreReport.missingTables.join(",")}`);

  const extReport = verifyExtendedSchemaRows(rows, extMigrations);
  assert.equal(
    extReport.passed,
    true,
    `Extended missing tables=${extReport.missingTables.join(",")} indexes=${extReport.missingIndexes.join(",")} migrations=${extReport.missingMigrations.join(",")}`
  );
});

test("Office XML extractor inflates DOCX, XLSX (sharedStrings), PPTX, and rejects zip traversal", async () => {
  const docx = buildZipBuffer([
    {
      name: "word/document.xml",
      deflate: true,
      content: `<w:document><w:body><w:p><w:r><w:t>Hello &amp; Welcome</w:t></w:r></w:p><w:p><w:r><w:t>ACI Namibia</w:t></w:r></w:p></w:body></w:document>`,
    },
  ]);
  const docxEntries = parseZipCentralDirectoryEntries(docx);
  const docxResult = await extractOfficeOpenXmlText(
    docx,
    docxEntries,
    "brief.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
  assert.equal(docxResult.format, "docx");
  assert.equal(docxResult.extractedText, "Hello & Welcome\nACI Namibia");

  const xlsx = buildZipBuffer([
    {
      name: "xl/sharedStrings.xml",
      deflate: true,
      content: `<sst><si><t>Service</t></si><si><t>Cost</t></si><si><t>Hosting</t></si></sst>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      deflate: true,
      content: `<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c t="s"><v>2</v></c><c><v>0</v></c></row></sheetData></worksheet>`,
    },
  ]);
  const xlsxEntries = parseZipCentralDirectoryEntries(xlsx);
  const xlsxResult = await extractOfficeOpenXmlText(
    xlsx,
    xlsxEntries,
    "budget.xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  assert.equal(xlsxResult.format, "xlsx");
  assert.ok(xlsxResult.extractedText?.includes("Service | Cost"));
  assert.ok(xlsxResult.extractedText?.includes("Hosting | 0"));

  const pptx = buildZipBuffer([
    {
      name: "ppt/slides/slide1.xml",
      deflate: true,
      content: `<p:sld><a:t>Slide One Title</a:t><a:t>Zero Budget Architecture</a:t></p:sld>`,
    },
  ]);
  const pptxEntries = parseZipCentralDirectoryEntries(pptx);
  const pptxResult = await extractOfficeOpenXmlText(
    pptx,
    pptxEntries,
    "deck.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  );
  assert.equal(pptxResult.format, "pptx");
  assert.ok(pptxResult.extractedText?.includes("Zero Budget Architecture"));

  const zip = buildZipBuffer([
    { name: "../escape.txt", content: "MUST NOT READ", deflate: false },
    { name: "src/readme.md", content: "Safe project note", deflate: true },
  ]);
  const zipEntries = parseZipCentralDirectoryEntries(zip);
  const snippets = await extractReadableTextSnippetsFromZip(zip, zipEntries, 5, 4000);
  assert.equal(snippets.filesRead, 1);
  assert.ok(snippets.text.includes("Safe project note"));
  assert.equal(snippets.text.includes("MUST NOT READ"), false);
});

test("ZIP central directory parser rejects malformed directory and local-entry bounds", () => {
  const valid = buildZipBuffer([{ name: "safe.txt", content: "safe payload", deflate: false }]);
  assert.equal(parseZipCentralDirectoryEntries(valid).length, 1);

  const eocdOffset = valid.byteLength - 22;
  const centralOffset = new DataView(valid.buffer, valid.byteOffset, valid.byteLength).getUint32(eocdOffset + 16, true);

  const oversizedDirectory = valid.slice();
  new DataView(oversizedDirectory.buffer, oversizedDirectory.byteOffset, oversizedDirectory.byteLength)
    .setUint32(eocdOffset + 12, 0xffffffff, true);
  assert.deepEqual(parseZipCentralDirectoryEntries(oversizedDirectory), []);

  const oversizedName = valid.slice();
  new DataView(oversizedName.buffer, oversizedName.byteOffset, oversizedName.byteLength)
    .setUint16(centralOffset + 28, 0xffff, true);
  assert.deepEqual(parseZipCentralDirectoryEntries(oversizedName), []);

  const invalidLocalOffset = valid.slice();
  new DataView(invalidLocalOffset.buffer, invalidLocalOffset.byteOffset, invalidLocalOffset.byteLength)
    .setUint32(centralOffset + 42, 0xffffffff, true);
  assert.deepEqual(parseZipCentralDirectoryEntries(invalidLocalOffset), []);

  assert.deepEqual(parseZipCentralDirectoryEntries(valid, 0), []);
});

test("Office zip extraction enforces strict decompression size cap (zip-bomb guard)", async () => {
  const bigXml = `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(700_000)}</w:t></w:r></w:p></w:body></w:document>`;
  const bomb = buildZipBuffer([{ name: "word/document.xml", content: bigXml, deflate: true }]);
  const entries = parseZipCentralDirectoryEntries(bomb);
  const res = await extractOfficeOpenXmlText(bomb, entries, "huge.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(res.truncated, true);
});

test("provider-independent AI registry exposes honest status and rejects unconfigured providers", async () => {
  const { env } = createTestEnv({
    GEMINI_API_KEY: "test-key-placeholder-not-real-123",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  });
  const list = listProviderDescriptors(env);
  const gemini = list.find((p) => p.id === "gemini");
  const openAiSlot = list.find((p) => p.id === "openai_compatible");
  assert.equal(gemini?.configured, true);
  assert.equal(gemini?.default_model, "gemini-3.5-flash-lite");
  assert.equal(openAiSlot?.configured, false);

  assert.equal(resolveInferenceProvider(env, "gemini").name, "gemini");
  assert.throws(() => resolveInferenceProvider(env, "unknown_provider"), /not configured/i);
  const oaiProvider = resolveInferenceProvider(env, "openai_compatible");
  assert.equal(oaiProvider.name, "openai_compatible");
  await assert.rejects(
    () =>
      oaiProvider.generate({
        model: "unset",
        messages: [{ role: "user", parts: [{ type: "text", text: "ping" }] }],
      }),
    /not configured/i
  );

  const token = await bootstrapOwner(env);
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/ai/config", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { providers: Array<{ id: string; configured: boolean }> };
  assert.equal(body.providers.length, 4);
});

test("persistent tasks enforce owner auth, approval checkpoint, retry cap, cancel, and history", async () => {
  const { env } = createTestEnv();
  const unauth = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/tasks"),
    env
  );
  assert.equal(unauth.status, 401);

  const token = await bootstrapOwner(env);
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Create task requiring owner approval
  const createRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/tasks", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Verify Namibia payout options",
        task_type: "income_research",
        priority: 85,
        requires_approval: true,
        approval_reason: "External website lookup",
        max_retries: 1,
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const created = ((await createRes.json()) as { task: { id: string; status: string } }).task;
  assert.equal(created.status, "awaiting_approval");

  // Direct jump to running MUST be blocked with 403 OWNER_APPROVAL_REQUIRED
  const blockedRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "running" }),
    }),
    env
  );
  assert.equal(blockedRes.status, 403);

  // Explicit owner approval unlocks pending
  const approveRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ note: "Approved for research" }),
    }),
    env
  );
  assert.equal(approveRes.status, 200);
  assert.equal(((await approveRes.json()) as { task: { status: string } }).task.status, "pending");

  // Fail once, retry once succeeds, fail again, retry hits MAX_RETRIES_EXCEEDED (409)
  await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "failed", last_error: "Network timeout" }),
    }),
    env
  );
  const retry1 = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}/retry`, {
      method: "POST",
      headers,
    }),
    env
  );
  assert.equal(retry1.status, 200);

  await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "failed", last_error: "Timeout again" }),
    }),
    env
  );
  const retry2 = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}/retry`, {
      method: "POST",
      headers,
    }),
    env
  );
  assert.equal(retry2.status, 409);

  const cancelRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}/cancel`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reason: "No longer needed" }),
    }),
    env
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(((await cancelRes.json()) as { task: { status: string } }).task.status, "cancelled");

  const histRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/tasks/${created.id}/history`, { headers }),
    env
  );
  assert.equal(histRes.status, 200);
  const hist = (await histRes.json()) as { events: Array<{ event_type: string }> };
  assert.ok(hist.events.some((e) => e.event_type === "approved"));
  assert.ok(hist.events.some((e) => e.event_type === "retried"));
  assert.ok(hist.events.some((e) => e.event_type === "cancelled"));
});

test("creations workspace POST works cleanly without R2 and integrations registry leaks no secrets", async () => {
  const { env } = createTestEnv({
    ORIGINAL_FILES: undefined,
    DERIVED_FILES: undefined,
    CREATIONS_BUCKET: undefined,
    GEMINI_API_KEY: "super-secret-do-not-leak-987654",
  });
  const token = await bootstrapOwner(env);
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const creationRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/creations", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Offline Business Plan Draft",
        category: "document",
        summary: "Phase 1: market discovery in Namibia",
      }),
    }),
    env
  );
  assert.equal(creationRes.status, 201);
  const creation = ((await creationRes.json()) as { creation: { id: string; r2_bucket: string | null } }).creation;
  assert.equal(creation.r2_bucket, null);

  const intRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/integrations", { headers }),
    env
  );
  assert.equal(intRes.status, 200);
  const raw = await intRes.text();
  assert.equal(raw.includes("super-secret-do-not-leak-987654"), false);
  const parsed = JSON.parse(raw) as { integrations: Array<{ provider_key: string; runtime_configured: boolean }> };
  const r2 = parsed.integrations.find((i) => i.provider_key === "cloudflare_r2");
  const gemini = parsed.integrations.find((i) => i.provider_key === "gemini");
  assert.equal(r2?.runtime_configured, false);
  assert.equal(gemini?.runtime_configured, true);
});

test("income opportunity tracker flags scams/upfront costs, gates applied status behind approval, and tracks net totals", async () => {
  const { env } = createTestEnv();
  const token = await bootstrapOwner(env);
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // High-risk scam check
  const scamRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/income/assess", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Guaranteed easy income task recharge",
        description: "Pay registration fee via gift card and move to WhatsApp immediately",
        upfront_cost_usd: 25,
        namibia_eligibility: "unverified",
      }),
    }),
    env
  );
  assert.equal(scamRes.status, 200);
  const scam = ((await scamRes.json()) as {
    assessment: { scam_risk_level: string; zero_cost_compliant: boolean; recommended_action: string };
  }).assessment;
  assert.equal(scam.scam_risk_level, "critical");
  assert.equal(scam.zero_cost_compliant, false);
  assert.equal(scam.recommended_action, "reject");

  // Clean opportunity creation
  const createRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/income/opportunities", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Kotlin technical writing gig",
        platform: "Direct Client",
        upfront_cost_usd: 0,
        estimated_payout_usd: 150,
        namibia_eligibility: "verified",
        payment_methods: ["Wise"],
        fees_notes: "Low transfer fee",
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const opp = ((await createRes.json()) as {
    opportunity: { id: string; scam_risk_level: string; owner_approved: boolean };
  }).opportunity;
  assert.equal(opp.scam_risk_level, "low");
  assert.equal(opp.owner_approved, false);

  // Blocked from 'applied' without explicit owner_approved=true
  const blocked = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/income/opportunities/${opp.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "applied" }),
    }),
    env
  );
  assert.equal(blocked.status, 403);

  // Approve & record earnings/expenses
  const updated = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/income/opportunities/${opp.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        status: "active",
        owner_approved: true,
        earned_amount: 150,
        expense_amount: 12.5,
      }),
    }),
    env
  );
  assert.equal(updated.status, 200);
  const listRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/income/opportunities", { headers }),
    env
  );
  const list = (await listRes.json()) as {
    summary: { total_earned: number; total_expenses: number; net_total: number };
  };
  assert.equal(list.summary.total_earned, 150);
  assert.equal(list.summary.total_expenses, 12.5);
  assert.equal(list.summary.net_total, 137.5);
});
