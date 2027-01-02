import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "../src/env.js";
import {
  authorizeOwnerComposioToolkit,
  getOwnerComposioSession,
  getOwnerComposioTools,
  type ComposioSdkClient,
  type ComposioSdkFactory,
  type ComposioSdkSession,
} from "../src/integrations/composio-sdk.js";
import { SqliteD1Database } from "./helpers/sqliteD1.js";

function makeEnv(apiKey = "composio-test-key"): Env {
  return {
    DB: new SqliteD1Database(),
    COMPOSIO_API_KEY: apiKey,
  } as unknown as Env;
}

function fakeFactory() {
  const createdFor: string[] = [];
  const usedIds: string[] = [];
  const authorized: Array<{ toolkit: string; callbackUrl?: string }> = [];
  let sequence = 0;

  const factory: ComposioSdkFactory = (_apiKey: string) => ({
    sessions: {
      async create(userId: string) {
        createdFor.push(userId);
        sequence += 1;
        return makeSession(`session-${sequence}`);
      },
      async use(sessionId: string) {
        usedIds.push(sessionId);
        return makeSession(sessionId);
      },
    },
  } as unknown as ComposioSdkClient);

  function makeSession(sessionId: string): ComposioSdkSession {
    return {
      sessionId,
      async tools() {
        return [{
          type: "function",
          function: {
            name: "COMPOSIO_SEARCH_TOOLS",
            description: "Search available app tools.",
            parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
          },
        }];
      },
      config: { connected_accounts: {} },
      async update(config: { connectedAccounts: Record<string, string | string[]> }) {
        this.config = { connected_accounts: config.connectedAccounts };
        return this.config;
      },
      async execute(toolSlug, arguments_) {
        return { resultType: "completed", data: { toolSlug, arguments_ }, logId: "log-1" };
      },
      async authorize(toolkit, options) {
        authorized.push({ toolkit, callbackUrl: options?.callbackUrl });
        return {
          id: `ca-${toolkit}-${sessionId}`,
          redirectUrl: `https://connect.composio.dev/link/${toolkit}-${sessionId}`,
        };
      },
    };
  }

  return { factory, createdFor, usedIds, authorized };
}

test("Composio SDK creates one persistent session per authenticated ACI owner", async () => {
  const env = makeEnv();
  const fake = fakeFactory();

  const first = await getOwnerComposioSession(env, "owner-a", fake.factory);
  assert.equal(first.created, true);
  assert.equal(first.session.sessionId, "session-1");
  assert.deepEqual(fake.createdFor, ["owner-a"]);

  const second = await getOwnerComposioSession(env, "owner-a", fake.factory);
  assert.equal(second.created, false);
  assert.equal(second.session.sessionId, "session-1");
  assert.deepEqual(fake.createdFor, ["owner-a"]);
  assert.deepEqual(fake.usedIds, ["session-1"]);
});

test("Composio SDK sessions are isolated by authenticated owner ID", async () => {
  const env = makeEnv();
  const fake = fakeFactory();

  const ownerA = await getOwnerComposioSession(env, "owner-a", fake.factory);
  const ownerB = await getOwnerComposioSession(env, "owner-b", fake.factory);

  assert.equal(ownerA.session.sessionId, "session-1");
  assert.equal(ownerB.session.sessionId, "session-2");
  assert.deepEqual(fake.createdFor, ["owner-a", "owner-b"]);
});

test("Composio SDK tools and hosted authorization use the owner's persistent session", async () => {
  const env = makeEnv();
  const fake = fakeFactory();

  const tools = await getOwnerComposioTools(env, "owner-a", fake.factory);
  assert.equal(tools.sessionId, "session-1");
  assert.equal(tools.tools.length, 1);
  assert.equal(tools.tools[0]?.name, "COMPOSIO_SEARCH_TOOLS");
  assert.equal(tools.tools[0]?.parametersJsonSchema.type, "object");
  assert.equal(tools.session.sessionId, "session-1");

  const authorization = await authorizeOwnerComposioToolkit(
    env,
    "owner-a",
    "GoogleDrive",
    undefined,
    fake.factory
  );
  assert.equal(authorization.sessionId, "session-1");
  assert.equal(authorization.connectedAccountId, "ca-googledrive-session-1");
  assert.equal(
    authorization.redirectUrl,
    "https://connect.composio.dev/link/googledrive-session-1"
  );
  assert.deepEqual(fake.authorized, [{ toolkit: "googledrive", callbackUrl: undefined }]);
});

test("Composio SDK refuses to create sessions without the server-side API key or owner ID", async () => {
  const fake = fakeFactory();
  await assert.rejects(
    () => getOwnerComposioSession(makeEnv(""), "owner-a", fake.factory),
    /COMPOSIO_NOT_CONFIGURED/
  );
  await assert.rejects(
    () => getOwnerComposioSession(makeEnv(), " ", fake.factory),
    /COMPOSIO_OWNER_REQUIRED/
  );
  assert.deepEqual(fake.createdFor, []);
});
