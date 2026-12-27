import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createOwner, createSession } from "../src/db/owners.js";
import { sha256Hex } from "../src/security/crypto.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function ownerSession(env: ReturnType<typeof createTestEnv>["env"]): Promise<string> {
  const token = "test-owner-session-token-123456";
  const now = Date.now();
  await createOwner(env.DB, {
    id: "owner-mw-test",
    email: "owner@example.test",
    displayName: "Test Owner",
    passwordHash: "unused-test-hash",
    passwordSalt: "unused-test-salt",
    now,
  });
  await createSession(env.DB, {
    id: "session-mw-test",
    ownerId: "owner-mw-test",
    tokenHash: await sha256Hex(token),
    deviceLabel: "unit-test",
    expiresAt: now + 60_000,
    now,
  });
  return token;
}

test("Microworker read endpoints require an ACI owner session", async () => {
  const { env } = createTestEnv({ MICROWORKER_API_KEY: "mwk_test_placeholder" });
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/me"),
    env
  );
  assert.equal(response.status, 401);
  const body = (await response.json()) as { code: string };
  assert.equal(body.code, "UNAUTHORIZED");
});

test("Microworker connector rejects non-GET methods", async () => {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/me", { method: "POST" }),
    env
  );
  assert.equal(response.status, 405);
});

test("Microworker connector rejects upstream resources outside its fixed read allowlist", async () => {
  const { env } = createTestEnv({ MICROWORKER_API_KEY: "mwk_test_placeholder" });
  const token = await ownerSession(env);
  let upstreamCalled = false;
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/deposits", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    async () => {
      upstreamCalled = true;
      return Response.json({});
    }
  );
  assert.equal(response.status, 404);
  assert.equal(upstreamCalled, false);
});

test("Microworker tasks are proxied as GET with the server secret and safe query parameters only", async () => {
  const apiKey = "mwk_test_server_secret";
  const { env } = createTestEnv({ MICROWORKER_API_KEY: apiKey });
  const token = await ownerSession(env);
  let upstreamUrl = "";
  let upstreamMethod = "";
  let upstreamAuthorization = "";
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/microworker/tasks?limit=10&cursor=next&evil=ignored", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    async (input, init) => {
      upstreamUrl = String(input);
      upstreamMethod = String(init?.method);
      upstreamAuthorization = new Headers(init?.headers).get("Authorization") ?? "";
      return Response.json({ items: [{ id: 7 }] });
    }
  );
  assert.equal(response.status, 200);
  assert.equal(upstreamMethod, "GET");
  assert.equal(upstreamAuthorization, `Bearer ${apiKey}`);
  const parsedUrl = new URL(upstreamUrl);
  assert.equal(parsedUrl.pathname, "/api/v1/tasks");
  assert.equal(parsedUrl.searchParams.get("limit"), "10");
  assert.equal(parsedUrl.searchParams.get("cursor"), "next");
  assert.equal(parsedUrl.searchParams.has("evil"), false);
  const body = await response.text();
  assert.ok(body.includes('"id":7'));
  assert.ok(!body.includes(apiKey));
});
