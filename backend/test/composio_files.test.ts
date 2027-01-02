import test from "node:test";
import assert from "node:assert/strict";
import { handleWorkerRequest } from "../src/index.js";
import { upsertConnectedAccountRecord, upsertTool } from "../src/db/composio.js";
import type { ComposioToolItem } from "../src/integrations/composio-client.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(extraEnv: Record<string, string> = {}) {
  const { env } = createTestEnv();
  Object.assign(env, extraEnv);
  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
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
  assert.equal(response.status, 201);
  const body = await response.json() as { session_token: string; owner: { id: string } };
  return { env, token: body.session_token, ownerId: body.owner.id };
}

test("Composio file upload stages a schema-approved file and returns a tool file reference", async () => {
  const { env, token, ownerId } = await bootstrapOwner({ COMPOSIO_API_KEY: "test-composio-key" });
  const tool: ComposioToolItem = {
    slug: "GOOGLEDRIVE_UPLOAD_FILE",
    toolkitSlug: "googledrive",
    name: "Upload file",
    description: "Upload a file to Google Drive.",
    inputSchema: {
      type: "object",
      properties: {
        file_to_upload: { type: "string", file_uploadable: true },
        parent_id: { type: "string" },
      },
      required: ["file_to_upload"],
    },
    outputSchema: null,
    authRequired: true,
    isDeprecated: false,
    version: "latest",
    tags: ["write"],
    rawMetadata: {},
  };
  await upsertTool(env.DB, tool);
  await upsertConnectedAccountRecord(env.DB, {
    ownerId,
    toolkitSlug: "googledrive",
    composioAccountId: "ca_drive_owner",
    status: "connected",
  });

  const uploadedBytes: number[] = [];
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const mockFetch: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: typeof init.body === "string" ? init.body : undefined });
    if (url.endsWith("/api/v3.1/files/upload/request")) {
      return new Response(JSON.stringify({
        id: "file-123",
        key: "composio/uploads/file-123",
        new_presigned_url: "https://aci-files.s3.amazonaws.com/upload?signature=opaque",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.startsWith("https://aci-files.s3.amazonaws.com/")) {
      assert.equal(method, "PUT");
      assert.equal(new Headers(init.headers).get("content-type"), "application/pdf");
      const body = init.body as Uint8Array;
      uploadedBytes.push(...body);
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const form = new FormData();
  form.set("toolkit_slug", "googledrive");
  form.set("tool_slug", "GOOGLEDRIVE_UPLOAD_FILE");
  form.set("connected_account_id", "ca_drive_owner");
  form.set("md5", "0123456789abcdef0123456789abcdef");
  form.set("file", new File([new Uint8Array([1, 2, 3, 4])], "report.pdf", { type: "application/pdf" }));

  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/composio/files/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    }),
    env,
    mockFetch
  );

  assert.equal(response.status, 200);
  const body = await response.json() as {
    ok: boolean;
    file_field: string;
    file_ref: { name: string; mimetype: string; s3key: string };
    file_id: string;
  };
  assert.equal(body.ok, true);
  assert.equal(body.file_field, "file_to_upload");
  assert.deepEqual(body.file_ref, {
    name: "report.pdf",
    mimetype: "application/pdf",
    s3key: "composio/uploads/file-123",
  });
  assert.equal(body.file_id, "file-123");
  assert.deepEqual(uploadedBytes, [1, 2, 3, 4]);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.endsWith("/api/v3.1/files/upload/request"));
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[1].method, "PUT");
  assert.ok(!JSON.stringify(body).includes("test-composio-key"));
});

test("Composio file upload refuses tools without a file_uploadable schema field", async () => {
  const { env, token, ownerId } = await bootstrapOwner({ COMPOSIO_API_KEY: "test-composio-key" });
  await upsertTool(env.DB, {
    slug: "GOOGLEDRIVE_LIST_FILES",
    toolkitSlug: "googledrive",
    name: "List files",
    description: "List Drive files.",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    outputSchema: null,
    authRequired: true,
    isDeprecated: false,
    version: "latest",
    tags: ["read_only"],
    rawMetadata: {},
  });
  await upsertConnectedAccountRecord(env.DB, {
    ownerId,
    toolkitSlug: "googledrive",
    composioAccountId: "ca_drive_owner",
    status: "connected",
  });

  const form = new FormData();
  form.set("toolkit_slug", "googledrive");
  form.set("tool_slug", "GOOGLEDRIVE_LIST_FILES");
  form.set("md5", "0123456789abcdef0123456789abcdef");
  form.set("file", new File([new Uint8Array([1])], "x.txt", { type: "text/plain" }));
  const response = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/composio/files/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    }),
    env,
    async () => { throw new Error("File staging must not be called for a tool without a file field."); }
  );
  assert.equal(response.status, 400);
  const body = await response.json() as { code: string };
  assert.equal(body.code, "COMPOSIO_TOOL_FILE_INPUT_UNSUPPORTED");
});
