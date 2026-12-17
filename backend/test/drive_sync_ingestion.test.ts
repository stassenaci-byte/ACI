import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapAndLinkReadOnly(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const boot = await handleWorkerRequest(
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
  const { session_token } = (await boot.json()) as { session_token: string };

  const start = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/oauth/start", {
      method: "POST",
      headers: { Authorization: `Bearer ${session_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ access_mode: "readonly" }),
    }),
    env
  );
  const { authorization_url } = (await start.json()) as { authorization_url: string };
  const state = new URL(authorization_url).searchParams.get("state")!;

  const callbackRes = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_sync_slot_1&state=${encodeURIComponent(state)}`
    ),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: "ya29.sync-token",
            refresh_token: "1//sync-refresh",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/drive.readonly",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ id: "sub-1", email: "sync@gmail.com" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  );
  assert.equal(callbackRes.status, 200);
  return session_token;
}

/**
 * Builds a minimal valid ZIP/APK binary with Local File Headers, Central Directory Headers,
 * and an End of Central Directory (EOCD) record so the backend APK/ZIP inspector can parse it.
 */
function buildSyntheticZip(entries: Array<{ name: string; content: Uint8Array }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const cdRecords: Uint8Array[] = [];
  let offset = 0;
  const encoder = new TextEncoder();

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const local = new Uint8Array(30 + nameBytes.length + entry.content.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // local header signature
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, entry.content.length, true);
    lv.setUint32(22, entry.content.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(entry.content, 30 + nameBytes.length);
    chunks.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); // central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, entry.content.length, true);
    cv.setUint32(24, entry.content.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdRecords.push(cd);

    offset += local.length;
  }

  const cdOffset = offset;
  const cdSize = cdRecords.reduce((sum, r) => sum + r.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalLen = cdOffset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  for (const r of cdRecords) {
    out.set(r, pos);
    pos += r.length;
  }
  out.set(eocd, pos);
  return out;
}

test("Multi-format Drive ingestion classifies text, source code, APK/ZIP central directory, image, and unparsed binary honestly", async () => {
  const { env, db } = createTestEnv();
  const sessionToken = await bootstrapAndLinkReadOnly(env);

  const syntheticApk = buildSyntheticZip([
    { name: "AndroidManifest.xml", content: new TextEncoder().encode("binary-axml") },
    { name: "classes.dex", content: new Uint8Array([0x64, 0x65, 0x78, 0x0a]) },
    { name: "res/layout/activity_main.xml", content: new TextEncoder().encode("<LinearLayout/>") },
  ]);

  const files: Record<
    string,
    { id: string; name: string; mimeType: string; size: string; body: Uint8Array }
  > = {
    "md-1": {
      id: "md-1",
      name: "README.md",
      mimeType: "text/markdown",
      size: "36",
      body: new TextEncoder().encode("# ACI Design\nZero-trust sync layer."),
    },
    "kt-1": {
      id: "kt-1",
      name: "BackendGateway.kt",
      mimeType: "text/x-kotlin",
      size: "28",
      body: new TextEncoder().encode("class BackendGateway {}"),
    },
    "apk-1": {
      id: "apk-1",
      name: "app-debug.apk",
      mimeType: "application/vnd.android.package-archive",
      size: String(syntheticApk.length),
      body: syntheticApk,
    },
    "img-1": {
      id: "img-1",
      name: "diagram.png",
      mimeType: "image/png",
      size: "8",
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
    "bin-1": {
      id: "bin-1",
      name: "firmware.bin",
      mimeType: "application/octet-stream",
      size: "12",
      body: new Uint8Array([0x00, 0xff, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a]),
    },
  };

  const mockDriveFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    for (const [id, entry] of Object.entries(files)) {
      if (url.includes(`/files/${id}`) && url.includes("alt=media")) {
        return new Response(entry.body, {
          status: 200,
          headers: { "Content-Type": entry.mimeType },
        });
      }
      if (url.includes(`/files/${id}`)) {
        return new Response(
          JSON.stringify({
            id: entry.id,
            name: entry.name,
            mimeType: entry.mimeType,
            size: entry.size,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
    }
    throw new Error(`Unexpected ingest URL: ${url}`);
  };

  // 1. Markdown + persist knowledge record + provenance in D1
  const mdRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/md-1/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ persist_knowledge: true }),
    }),
    env,
    mockDriveFetch
  );
  assert.equal(mdRes.status, 200);
  const mdJson = (await mdRes.json()) as {
    ingestion: {
      content_category: string;
      extraction_status: string;
      text_excerpt: string;
      line_count: number;
    };
  };
  assert.equal(mdJson.ingestion.content_category, "text_markdown");
  assert.equal(mdJson.ingestion.extraction_status, "extracted_text");
  assert.match(mdJson.ingestion.text_excerpt, /Zero-trust sync layer/);
  assert.equal(mdJson.ingestion.line_count, 2);

  const krCount = await db
    .prepare("SELECT COUNT(*) AS cnt FROM knowledge_records")
    .first<{ cnt: number }>();
  assert.equal(krCount?.cnt, 1);

  // 2. Kotlin source file
  const ktRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/kt-1/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockDriveFetch
  );
  assert.equal(ktRes.status, 200);
  const ktJson = (await ktRes.json()) as { ingestion: { content_category: string } };
  assert.equal(ktJson.ingestion.content_category, "source_code");

  // 3. Synthetic APK / ZIP package inspection
  const apkRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/apk-1/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockDriveFetch
  );
  assert.equal(apkRes.status, 200);
  const apkJson = (await apkRes.json()) as {
    ingestion: {
      content_category: string;
      extraction_status: string;
      archive_entries: Array<{ name: string }>;
      text_excerpt: string;
      limitations_note: string | null;
    };
  };
  assert.equal(apkJson.ingestion.content_category, "app_package");
  assert.equal(apkJson.ingestion.extraction_status, "manifest_inspected");
  assert.ok(apkJson.ingestion.archive_entries.some((e) => e.name === "AndroidManifest.xml"));
  assert.ok(apkJson.ingestion.limitations_note && apkJson.ingestion.limitations_note.length > 0);

  // 4. Image -> multimodal ready
  const imgRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/img-1/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ include_multimodal_inline: true }),
    }),
    env,
    mockDriveFetch
  );
  assert.equal(imgRes.status, 200);
  const imgJson = (await imgRes.json()) as {
    ingestion: { content_category: string; intelligence_status: string };
  };
  assert.equal(imgJson.ingestion.content_category, "image");
  assert.equal(imgJson.ingestion.intelligence_status, "ready_for_gemini_multimodal");

  // 5. Raw opaque binary -> metadata_only + honest limitations note
  const binRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/bin-1/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    mockDriveFetch
  );
  assert.equal(binRes.status, 200);
  const binJson = (await binRes.json()) as {
    ingestion: { content_category: string; extraction_status: string; limitations_note: string };
  };
  assert.equal(binJson.ingestion.content_category, "binary_other");
  assert.equal(binJson.ingestion.extraction_status, "metadata_only");
  assert.match(binJson.ingestion.limitations_note, /binary/i);
});

test("Full Drive sync captures startPageToken, avoids duplicates, and incremental sync removes trashed files", async () => {
  const { env } = createTestEnv();
  const sessionToken = await bootstrapAndLinkReadOnly(env);

  // 1. Full sync across 2 pages + changes/startPageToken
  const fullSyncRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "full" }),
    }),
    env,
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname.endsWith("/changes/startPageToken")) {
        return new Response(JSON.stringify({ startPageToken: "chg-100" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/files")) {
        const pt = url.searchParams.get("pageToken");
        if (!pt) {
          return new Response(
            JSON.stringify({
              files: [
                { id: "f1", name: "spec.md", mimeType: "text/markdown", size: "400" },
                { id: "f2", name: "old-draft.md", mimeType: "text/markdown", size: "200" },
              ],
              nextPageToken: "page-2",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            files: [{ id: "f3", name: "photo.jpg", mimeType: "image/jpeg", size: "1500" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected full sync URL: ${url.toString()}`);
    }
  );
  assert.equal(fullSyncRes.status, 200);
  const fullJson = (await fullSyncRes.json()) as {
    mode: string;
    files_indexed_or_updated: number;
    total_active_indexed: number;
  };
  assert.equal(fullJson.mode, "full");
  assert.equal(fullJson.files_indexed_or_updated, 3);
  assert.equal(fullJson.total_active_indexed, 3);

  // 2. Auto sync uses incremental changes endpoint when startPageToken exists
  const incSyncRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "auto" }),
    }),
    env,
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      assert.ok(url.pathname.endsWith("/changes"));
      assert.equal(url.searchParams.get("pageToken"), "chg-100");
      return new Response(
        JSON.stringify({
          newStartPageToken: "chg-101",
          changes: [
            {
              fileId: "f1",
              removed: false,
              file: { id: "f1", name: "spec-final.md", mimeType: "text/markdown", size: "450" },
            },
            {
              fileId: "f2",
              removed: true,
            },
            {
              fileId: "f4",
              removed: false,
              file: { id: "f4", name: "new-note.txt", mimeType: "text/plain", size: "80" },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(incSyncRes.status, 200);
  const incJson = (await incSyncRes.json()) as {
    mode: string;
    files_indexed_or_updated: number;
    files_removed: number;
    total_active_indexed: number;
  };
  assert.equal(incJson.mode, "incremental");
  assert.equal(incJson.files_indexed_or_updated, 2);
  assert.equal(incJson.files_removed, 1);
  assert.equal(incJson.total_active_indexed, 3); // f1 (updated), f3, f4; f2 removed

  // Query D1 index
  const idxRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/index?q=spec", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(idxRes.status, 200);
  const idxJson = (await idxRes.json()) as { files: Array<{ drive_file_id: string; name: string }> };
  assert.equal(idxJson.files.length, 1);
  assert.equal(idxJson.files[0]?.name, "spec-final.md");

  // Sync status reflects completed + change token present
  const statusRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/sync", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env
  );
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as {
    state: { sync_status: string; has_change_token: boolean };
  };
  assert.equal(statusJson.state.sync_status, "completed");
  assert.equal(statusJson.state.has_change_token, true);
});
