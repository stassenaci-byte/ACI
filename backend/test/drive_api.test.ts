import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]) {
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
  return (await res.json()) as { owner: { id: string }; session_token: string };
}

async function linkSlot(
  env: ReturnType<typeof createTestEnv>["env"],
  sessionToken: string,
  slotIndex: number,
  options: {
    accessMode?: "readonly" | "readwrite";
    email: string;
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
  }
) {
  const accessMode = options.accessMode ?? "readonly";
  const scope =
    accessMode === "readwrite"
      ? "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email openid"
      : "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/userinfo.email openid";

  const startRes = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/slots/${slotIndex}/oauth/start`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ access_mode: accessMode }),
    }),
    env
  );
  assert.equal(startRes.status, 200);
  const startJson = (await startRes.json()) as {
    authorization_url: string;
    access_mode: string;
    requested_scopes: string[];
  };
  assert.equal(startJson.access_mode, accessMode);
  const state = new URL(startJson.authorization_url).searchParams.get("state")!;

  const callbackRes = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_slot_${slotIndex}_12345&state=${encodeURIComponent(state)}`
    ),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({
            access_token: options.accessToken ?? `access-slot-${slotIndex}`,
            refresh_token: options.refreshToken ?? `refresh-slot-${slotIndex}`,
            expires_in: options.expiresIn ?? 3600,
            scope,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://www.googleapis.com/oauth2/v2/userinfo") {
        return new Response(
          JSON.stringify({ id: `sub-${slotIndex}`, email: options.email }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected OAuth fetch: ${url}`);
    }
  );
  assert.equal(callbackRes.status, 200);
}

test("Drive operations enforce readonly vs readwrite scope, cross-slot isolation, and confirmed delete", async () => {
  const { env } = createTestEnv();
  const { session_token } = await bootstrapOwner(env);

  await linkSlot(env, session_token, 1, {
    accessMode: "readonly",
    email: "reader@gmail.com",
    accessToken: "ya29.slot1",
  });
  await linkSlot(env, session_token, 2, {
    accessMode: "readwrite",
    email: "writer@gmail.com",
    accessToken: "ya29.slot2",
  });

  // Unlinked Slot 3 cannot be accessed
  const unlinkedRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/3/files", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env
  );
  assert.equal(unlinkedRes.status, 400);
  const unlinkedJson = (await unlinkedRes.json()) as { code: string };
  assert.equal(unlinkedJson.code, "DRIVE_SLOT_ERROR");

  // Read-only Slot 1 blocks write operations with 403 INSUFFICIENT_DRIVE_SCOPE before calling Google
  const roFolderRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/folders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "BlockedFolder" }),
    }),
    env,
    async () => {
      throw new Error("Google Drive API must not be called for read-only write attempt");
    }
  );
  assert.equal(roFolderRes.status, 403);
  assert.equal(((await roFolderRes.json()) as { code: string }).code, "INSUFFICIENT_DRIVE_SCOPE");

  // Read-write Slot 2 supports folder creation, multipart upload, rename, and requires confirmation to delete
  let capturedAuthHeader = "";
  const createFolderRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/2/files/folders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Projects", parent_id: "root" }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      capturedAuthHeader = new Headers(init?.headers).get("Authorization") ?? "";
      assert.ok(url.startsWith("https://www.googleapis.com/drive/v3/files"));
      return new Response(
        JSON.stringify({
          id: "folder-123",
          name: "Projects",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["root"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(createFolderRes.status, 201);
  assert.equal(capturedAuthHeader, "Bearer ya29.slot2");
  const folderJson = (await createFolderRes.json()) as { folder: { id: string; name: string } };
  assert.equal(folderJson.folder.id, "folder-123");

  // Delete without confirm/confirm_file_id -> 400 CONFIRMATION_REQUIRED
  const unconfirmedDel = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/2/files/file-xyz", {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true, confirm_file_id: "wrong-id" }),
    }),
    env
  );
  assert.equal(unconfirmedDel.status, 400);
  assert.equal(((await unconfirmedDel.json()) as { code: string }).code, "CONFIRMATION_REQUIRED");

  // Confirmed delete (trash) -> 200
  const confirmedDel = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/2/files/file-xyz", {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true, confirm_file_id: "file-xyz", permanent: false }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.equal(init?.method, "PATCH");
      assert.ok(url.includes("/files/file-xyz"));
      return new Response(JSON.stringify({ id: "file-xyz", trashed: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  );
  assert.equal(confirmedDel.status, 200);
  const delJson = (await confirmedDel.json()) as { deleted: boolean; mode: string };
  assert.equal(delJson.deleted, true);
  assert.equal(delJson.mode, "trashed");
});

test("Drive list, search, pagination, download, Workspace export, multipart upload, and chunked resumable upload", async () => {
  const { env } = createTestEnv();
  const { session_token } = await bootstrapOwner(env);
  await linkSlot(env, session_token, 1, {
    accessMode: "readwrite",
    email: "ops@aci.local",
    accessToken: "ya29.ops",
  });

  // 1. Account info & quota
  const aboutRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/account", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.startsWith("https://www.googleapis.com/drive/v3/about"));
      return new Response(
        JSON.stringify({
          user: { displayName: "ACI Ops", emailAddress: "ops@aci.local" },
          storageQuota: { limit: "16106127360", usage: "104857600", usageInDrive: "52428800" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(aboutRes.status, 200);
  const aboutJson = (await aboutRes.json()) as {
    account: { displayName: string; storageQuota: { limitBytes: number; usageBytes: number } };
  };
  assert.equal(aboutJson.account.displayName, "ACI Ops");
  assert.equal(aboutJson.account.storageQuota.usageBytes, 104857600);

  // 2. List with folder + search query + pagination
  const listRes = await handleWorkerRequest(
    new Request(
      "https://aci.example.workers.dev/v1/drive/slots/1/files?folder_id=root&q=architecture&page_size=2",
      { headers: { Authorization: `Bearer ${session_token}` } }
    ),
    env,
    async (input) => {
      const u = new URL(typeof input === "string" ? input : input.toString());
      const q = u.searchParams.get("q") ?? "";
      assert.ok(q.includes("'root' in parents"));
      assert.ok(q.includes("name contains 'architecture'"));
      assert.equal(u.searchParams.get("pageSize"), "2");
      return new Response(
        JSON.stringify({
          files: [{ id: "doc-1", name: "architecture.md", mimeType: "text/markdown", size: "120" }],
          nextPageToken: "page-2-token",
          incompleteSearch: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as {
    files: Array<{ id: string }>;
    next_page_token: string | null;
  };
  assert.equal(listJson.files.length, 1);
  assert.equal(listJson.next_page_token, "page-2-token");

  // 3. Google Workspace export download
  const exportRes = await handleWorkerRequest(
    new Request(
      "https://aci.example.workers.dev/v1/drive/slots/1/files/gdoc-9/download?export_mime_type=text/plain",
      { headers: { Authorization: `Bearer ${session_token}` } }
    ),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/files/gdoc-9?") || url.endsWith("/files/gdoc-9")) {
        return new Response(
          JSON.stringify({
            id: "gdoc-9",
            name: "Design Spec",
            mimeType: "application/vnd.google-apps.document",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/files/gdoc-9/export")) {
        return new Response("Exported plain text spec", {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      throw new Error(`Unexpected export URL: ${url}`);
    }
  );
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.headers.get("X-ACI-Exported"), "true");
  assert.equal(await exportRes.text(), "Exported plain text spec");

  // 4. Direct upload (JSON base64) & PATCH rename
  const uploadRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file_name: "notes.txt",
        mime_type: "text/plain",
        content_base64: Buffer.from("Hello ACI Drive").toString("base64"),
      }),
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.includes("/upload/drive/v3/files?uploadType=multipart"));
      assert.equal(init?.method, "POST");
      return new Response(
        JSON.stringify({ id: "up-1", name: "notes.txt", mimeType: "text/plain", size: "15" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(uploadRes.status, 201);

  const patchRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/up-1", {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "notes-v2.txt" }),
    }),
    env,
    async (_input, init) => {
      assert.equal(init?.method, "PATCH");
      return new Response(
        JSON.stringify({ id: "up-1", name: "notes-v2.txt", mimeType: "text/plain" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(patchRes.status, 200);
  assert.equal(((await patchRes.json()) as { file: { name: string } }).file.name, "notes-v2.txt");

  // 5. Resumable upload (encrypted upload URI stored in D1; 308 -> 200)
  const startResumable = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files/upload/resumable/start", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file_name: "large.bin",
        mime_type: "application/octet-stream",
        total_size_bytes: 10,
      }),
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      assert.ok(url.includes("uploadType=resumable"));
      return new Response(null, {
        status: 200,
        headers: { Location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=abc123" },
      });
    }
  );
  assert.equal(startResumable.status, 201);
  const resumableJson = (await startResumable.json()) as { upload_session_id: string };

  const chunk1 = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/slots/1/files/upload/resumable/${resumableJson.upload_session_id}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${session_token}`,
          "Content-Range": "bytes 0-4/10",
        },
        body: new Uint8Array([1, 2, 3, 4, 5]),
      }
    ),
    env,
    async () =>
      new Response(null, {
        status: 308,
        headers: { Range: "bytes=0-4" },
      })
  );
  assert.equal(chunk1.status, 200);
  const chunk1Json = (await chunk1.json()) as { completed: boolean; bytes_uploaded: number };
  assert.equal(chunk1Json.completed, false);
  assert.equal(chunk1Json.bytes_uploaded, 5);

  const chunk2 = await handleWorkerRequest(
    new Request(
      `https://aci.example.workers.dev/v1/drive/slots/1/files/upload/resumable/${resumableJson.upload_session_id}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${session_token}`,
          "Content-Range": "bytes 5-9/10",
        },
        body: new Uint8Array([6, 7, 8, 9, 10]),
      }
    ),
    env,
    async () =>
      new Response(
        JSON.stringify({ id: "resumable-file-1", name: "large.bin", mimeType: "application/octet-stream", size: "10" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(chunk2.status, 200);
  const chunk2Json = (await chunk2.json()) as { completed: boolean; file: { id: string } };
  assert.equal(chunk2Json.completed, true);
  assert.equal(chunk2Json.file.id, "resumable-file-1");
});

test("Drive client retries on 401/429, marks revoked grant token_expired without wiping owner session, and wipes on disconnect", async () => {
  const { env, db } = createTestEnv();
  const { session_token } = await bootstrapOwner(env);
  await linkSlot(env, session_token, 1, {
    accessMode: "readonly",
    email: "refresh@gmail.com",
    accessToken: "ya29.stale",
    refreshToken: "1//valid-refresh",
  });

  // 1. 429 then 401 -> refresh -> 200 retry succeeds
  let attempt = 0;
  const listAfterRefresh = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env,
    async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({ access_token: "ya29.fresh", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      attempt += 1;
      if (attempt === 1) {
        return new Response("{}", { status: 401 });
      }
      if (attempt === 2) {
        return new Response("{}", { status: 429, headers: { "Retry-After": "0" } });
      }
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer ya29.fresh");
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  );
  assert.equal(listAfterRefresh.status, 200);

  // 2. Revoked grant (invalid_grant) -> 401 DRIVE_AUTH_EXPIRED + slot marked token_expired, owner session intact
  const expiredRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/files", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 401 });
    }
  );
  assert.equal(expiredRes.status, 401);
  assert.equal(((await expiredRes.json()) as { code: string }).code, "DRIVE_AUTH_EXPIRED");

  // Owner session is still valid!
  const sessionStillValid = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env
  );
  assert.equal(sessionStillValid.status, 200);
  const slotsJson = (await sessionStillValid.json()) as {
    slots: Array<{ slot_index: number; status: string }>;
  };
  assert.equal(slotsJson.slots[0]?.status, "token_expired");

  // 3. Disconnect wipes slot + encrypted tokens
  let revokeCalled = false;
  const disconnectRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/disconnect", {
      method: "POST",
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env,
    async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/revoke") {
        revokeCalled = true;
        return new Response("", { status: 200 });
      }
      throw new Error(`Unexpected fetch during disconnect: ${url}`);
    }
  );
  assert.equal(disconnectRes.status, 200);
  assert.equal(revokeCalled, true);

  const tokenCount = await db
    .prepare("SELECT COUNT(*) AS cnt FROM drive_token_metadata")
    .first<{ cnt: number }>();
  assert.equal(tokenCount?.cnt, 0);
});
