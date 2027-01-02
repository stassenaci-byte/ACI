import assert from "node:assert/strict";
import test from "node:test";
import { syncComposioCatalog } from "../src/ai/composio-catalog-sync.js";
import {
  discoverComposioCapabilities,
  executeComposioAction,
  validateToolArguments,
} from "../src/ai/composio-intelligence.js";
import { listEcosystemEngineDescriptors } from "../src/ai/cognitive-ecosystem.js";
import {
  classifyComposioToolRisk,
  countExecutionAudits,
  listExecutionAudits,
  upsertConnectedAccountRecord,
} from "../src/db/composio.js";
import { handleWorkerRequest } from "../src/index.js";
import {
  ComposioClient,
  ComposioClientError,
  redactComposioSecret,
  validateSafeHttpsUrl,
} from "../src/integrations/composio-client.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
import type { ComposioSdkClient, ComposioSdkFactory, ComposioSdkSession } from "../src/integrations/composio-sdk.js";

const FAKE_SECRET = "comp_test_super_secret_value_xyz987";

async function bootstrapOwner(extraEnv: Record<string, string> = {}) {
  const { env } = createTestEnv();
  Object.assign(env, extraEnv);
  const res = await handleWorkerRequest(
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
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { env, token: body.session_token, ownerId: body.owner.id };
}

function makeMockComposioFetch(pages: {
  toolkitsPage1?: unknown;
  toolkitsPage2?: unknown;
  toolsPage1?: unknown;
  toolsPage2?: unknown;
  onExecute?: (url: string, body: Record<string, unknown>) => Response;
  onRateLimitOnce?: boolean;
}) {
  let rateLimited = false;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const cursor = url.searchParams.get("cursor");

    if (pages.onRateLimitOnce && !rateLimited) {
      rateLimited = true;
      return new Response(JSON.stringify({ error: "Too many requests" }), {
        status: 429,
        headers: { "retry-after": "0" },
      });
    }

    if (url.pathname.endsWith("/toolkits")) {
      const payload = cursor ? pages.toolkitsPage2 : pages.toolkitsPage1;
      return new Response(JSON.stringify(payload ?? { items: [], next_cursor: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname.endsWith("/tools")) {
      const payload = cursor ? pages.toolsPage2 : pages.toolsPage1;
      return new Response(JSON.stringify(payload ?? { items: [], next_cursor: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname.includes("/tools/execute/")) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (pages.onExecute) return pages.onExecute(url.toString(), body);
      return new Response(
        JSON.stringify({
          successful: true,
          log_id: "log_abc123",
          data: { updatedRows: 1, token: "should_be_redacted_in_audit" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ error: "Not mocked" }), { status: 404 });
  };
}

const TOOLKITS_P1 = {
  items: [
    {
      slug: "googlesheets",
      name: "Google Sheets",
      description: "Read and update spreadsheets and worksheets.",
      categories: ["productivity", "spreadsheets"],
      auth_schemes: ["OAUTH2"],
      tools_count: 1,
    },
  ],
  next_cursor: "tk_cursor_2",
};

const TOOLKITS_P2 = {
  items: [
    {
      slug: "slack",
      name: "Slack",
      description: "Send team messages and inspect channels.",
      categories: ["communication"],
      auth_schemes: ["OAUTH2"],
      tools_count: 1,
    },
  ],
  next_cursor: null,
};

const TOOLS_P1 = {
  items: [
    {
      slug: "GOOGLESHEETS_APPEND_VALUES",
      toolkit: { slug: "googlesheets" },
      name: "Append Spreadsheet Rows",
      description: "Append values to a spreadsheet range.",
      input_parameters: {
        type: "object",
        required: ["spreadsheet_id", "range", "values"],
        properties: {
          spreadsheet_id: { type: "string" },
          range: { type: "string" },
          values: { type: "array" },
        },
      },
      tags: ["write"],
    },
  ],
  next_cursor: "tools_cursor_2",
};

const TOOLS_P2 = {
  items: [
    {
      slug: "SLACK_LIST_CHANNELS",
      toolkit: { slug: "slack" },
      name: "List Slack Channels",
      description: "Retrieve channels in a workspace.",
      input_parameters: {
        type: "object",
        properties: { limit: { type: "integer" } },
      },
      tags: ["read_only"],
    },
    {
      slug: "SLACK_SEND_MESSAGE",
      toolkit: { slug: "slack" },
      name: "Send Slack Message",
      description: "Send a message to a Slack channel.",
      input_parameters: {
        type: "object",
        required: ["channel", "text"],
        properties: {
          channel: { type: "string" },
          text: { type: "string" },
        },
      },
      tags: ["send"],
    },
  ],
  next_cursor: null,
};

test("composio security guards: HTTPS validation, private IP blocking, and secret redaction", () => {
  assert.equal(validateSafeHttpsUrl("https://backend.composio.dev/api/v3/"), "https://backend.composio.dev/api/v3");
  assert.throws(() => validateSafeHttpsUrl("http://backend.composio.dev/api/v3"), ComposioClientError);
  assert.throws(() => validateSafeHttpsUrl("https://127.0.0.1/api/v3"), ComposioClientError);
  assert.throws(() => validateSafeHttpsUrl("https://169.254.169.254/latest/meta-data"), ComposioClientError);
  assert.throws(() => validateSafeHttpsUrl("https://192.168.1.5/api"), ComposioClientError);

  const leaked = `Failed with ${FAKE_SECRET} and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9`;
  const redacted = redactComposioSecret(leaked, FAKE_SECRET);
  assert.ok(!redacted.includes(FAKE_SECRET));
  assert.ok(!redacted.includes("eyJhbGciOi"));
  assert.ok(redacted.includes("[REDACTED]"));
});

test("composio risk classifier accurately distinguishes read_only, write, destructive, and external send", () => {
  assert.equal(classifyComposioToolRisk("SLACK_LIST_CHANNELS", "List Channels", "Get list", []), "read_only");
  assert.equal(classifyComposioToolRisk("GOOGLESHEETS_APPEND_VALUES", "Append Rows", "Add rows", []), "write");
  assert.equal(classifyComposioToolRisk("GITHUB_DELETE_REPO", "Delete Repo", "Remove repository", []), "destructive");
  assert.equal(classifyComposioToolRisk("SLACK_SEND_MESSAGE", "Send Message", "Post message to channel", []), "financial_or_external_send");
});

test("composio routes require owner authentication and keep Google Drive alias intact", async () => {
  const { env } = await bootstrapOwner({ COMPOSIO_API_KEY: FAKE_SECRET });

  for (const [method, path] of [
    ["GET", "/v1/composio/status"],
    ["POST", "/v1/composio/sync"],
    ["GET", "/v1/composio/toolkits"],
    ["POST", "/v1/composio/execute"],
    ["POST", "/v1/composio/accounts/initiate"],
  ] as const) {
    const res = await handleWorkerRequest(
      new Request(`https://aci-test.stassenaci.workers.dev${path}`, { method }),
      env
    );
    assert.equal(res.status, 401, `${method} ${path} should require auth`);
  }

  // Legacy Google Drive alias must still exist and require owner auth (401, NOT 404).
  const driveRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/integrations/composio/drive/slots/1/link", {
      method: "POST",
    }),
    env
  );
  assert.equal(driveRes.status, 401);
});

test("multi-page sync, incremental SHA-256 skip, partial resume, loop guard, and zero auto-connect", async () => {
  const { env, ownerId } = await bootstrapOwner({ COMPOSIO_API_KEY: FAKE_SECRET });
  const mockFetch = makeMockComposioFetch({
    toolkitsPage1: TOOLKITS_P1,
    toolkitsPage2: TOOLKITS_P2,
    toolsPage1: TOOLS_P1,
    toolsPage2: TOOLS_P2,
    onRateLimitOnce: true,
  });

  // Partial sync (maxPages = 1) must report complete: false and return resumable cursor.
  const partial = await syncComposioCatalog(env, ownerId, {
    scope: "full",
    maxPages: 1,
    fetchImpl: mockFetch,
  });
  assert.equal(partial.status, "partial");
  assert.equal(partial.complete, false);
  assert.ok(partial.next_cursor);
  assert.equal(partial.toolkits_stored, 1);

  // Resume from cursor until complete.
  const resumed = await syncComposioCatalog(env, ownerId, {
    scope: "full",
    startCursor: partial.next_cursor,
    maxPages: 10,
    fetchImpl: mockFetch,
  });
  assert.equal(resumed.status, "complete");
  assert.equal(resumed.complete, true);
  assert.equal(resumed.next_cursor, null);
  assert.equal(resumed.toolkits_stored, 1);
  assert.equal(resumed.actions_stored, 3);

  // Re-sync unchanged data skips records via SHA-256 content_hash.
  const incremental = await syncComposioCatalog(env, ownerId, {
    scope: "full",
    maxPages: 10,
    fetchImpl: mockFetch,
  });
  assert.equal(incremental.status, "complete");
  assert.equal(incremental.toolkits_skipped, 2);
  assert.equal(incremental.actions_skipped, 3);
  assert.equal(incremental.actions_stored, 0);

  // Verify catalogue sync NEVER created connected accounts.
  const accountRows = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM composio_connected_accounts").first<{ cnt: number }>();
  assert.equal(Number(accountRows?.cnt ?? 0), 0);

  // Loop guard stops on repeated pagination cursor.
  const loopFetch = async () =>
    new Response(JSON.stringify({ items: TOOLKITS_P1.items, next_cursor: "stuck_cursor" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const loopRes = await syncComposioCatalog(env, ownerId, {
    scope: "toolkits",
    maxPages: 10,
    fetchImpl: loopFetch,
  });
  assert.equal(loopRes.status, "partial");
  assert.equal(loopRes.complete, false);
  assert.ok(loopRes.errors.some((e) => e.toLowerCase().includes("repeated")));
});

test("malformed response fails cleanly without crashing", async () => {
  const client = new ComposioClient({
    apiKey: FAKE_SECRET,
    fetchImpl: async () => new Response("not-json{{{", { status: 200 }),
  });
  await assert.rejects(
    () => client.listToolkits(),
    (err: unknown) => err instanceof ComposioClientError && err.code === "MALFORMED_RESPONSE"
  );
});

test("discovery, schema validation, ownership check, approval gate, and secret-free execution audit", async () => {
  const { env, token, ownerId } = await bootstrapOwner({ COMPOSIO_API_KEY: FAKE_SECRET });
  const mockFetch = makeMockComposioFetch({
    toolkitsPage1: TOOLKITS_P1,
    toolkitsPage2: TOOLKITS_P2,
    toolsPage1: TOOLS_P1,
    toolsPage2: TOOLS_P2,
  });

  await syncComposioCatalog(env, ownerId, { scope: "full", maxPages: 10, fetchImpl: mockFetch });

  // Natural-language discovery finds spreadsheet action with accurate schema & flags.
  const discovery = await discoverComposioCapabilities(env.DB, ownerId, "I want to update a spreadsheet");
  assert.ok(discovery.matching_actions.some((a) => a.slug === "GOOGLESHEETS_APPEND_VALUES"));
  const sheetAction = discovery.matching_actions.find((a) => a.slug === "GOOGLESHEETS_APPEND_VALUES")!;
  assert.equal(sheetAction.authorization_required, true);
  assert.equal(sheetAction.approval_required, true);
  assert.deepEqual(sheetAction.required_params, ["range", "spreadsheet_id", "values"]);

  // Schema validator catches missing required parameters & wrong types.
  const badArgs = validateToolArguments(sheetAction.input_schema, sheetAction.required_params, {
    spreadsheet_id: "sheet_1",
    values: "not-an-array",
  });
  assert.equal(badArgs.valid, false);
  assert.ok(badArgs.errors.length >= 2);

  // Explicit account initiation requires owner_confirmed: true.
  const unconfirmedInit = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/composio/accounts/initiate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ toolkit_slug: "googlesheets", owner_confirmed: false }),
    }),
    env
  );
  assert.equal(unconfirmedInit.status, 403);

  // Unconnected account blocks execution with AUTH_REQUIRED.
  const noAuthExec = await executeComposioAction(env, ownerId, {
    toolSlug: "GOOGLESHEETS_APPEND_VALUES",
    arguments: { spreadsheet_id: "s1", range: "A1:B2", values: [["a", "b"]] },
    ownerApproved: true,
    fetchImpl: mockFetch,
  });
  assert.equal(noAuthExec.ok, false);
  assert.equal(noAuthExec.code, "AUTH_REQUIRED");

  // Seed connected account for a different owner and verify cross-owner rejection.
  const foreignAcc = await upsertConnectedAccountRecord(env.DB, {
    ownerId: "other-owner-id",
    toolkitSlug: "googlesheets",
    composioAccountId: "ca_foreign",
    status: "connected",
  });
  const crossOwnerExec = await executeComposioAction(env, ownerId, {
    toolSlug: "GOOGLESHEETS_APPEND_VALUES",
    arguments: { spreadsheet_id: "s1", range: "A1:B2", values: [["a", "b"]] },
    connectedAccountId: foreignAcc.id,
    ownerApproved: true,
    fetchImpl: mockFetch,
  });
  assert.equal(crossOwnerExec.ok, false);
  assert.equal(crossOwnerExec.code, "OWNERSHIP_DENIED");

  // Connect owner's own account.
  const ownerAcc = await upsertConnectedAccountRecord(env.DB, {
    ownerId,
    toolkitSlug: "googlesheets",
    composioAccountId: "ca_owner_1",
    status: "connected",
  });

  // Approval gate blocks write action when ownerApproved is false.
  const blockedApproval = await executeComposioAction(env, ownerId, {
    toolSlug: "GOOGLESHEETS_APPEND_VALUES",
    arguments: { spreadsheet_id: "s1", range: "A1:B2", values: [["a", "b"]] },
    connectedAccountId: ownerAcc.id,
    ownerApproved: false,
    fetchImpl: mockFetch,
  });
  assert.equal(blockedApproval.ok, false);
  assert.equal(blockedApproval.code, "APPROVAL_REQUIRED");

  // Approved execution succeeds and audit redacts token fields.
  const okExec = await executeComposioAction(env, ownerId, {
    toolSlug: "GOOGLESHEETS_APPEND_VALUES",
    arguments: { spreadsheet_id: "s1", range: "A1:B2", values: [["a", "b"]], api_key: FAKE_SECRET },
    connectedAccountId: ownerAcc.id,
    ownerApproved: true,
    fetchImpl: mockFetch,
  });
  assert.equal(okExec.ok, true);
  assert.equal(okExec.code, "OK");

  const audits = await listExecutionAudits(env.DB, ownerId, 20);
  const totalAudits = await countExecutionAudits(env.DB, ownerId);
  const firstPage = await listExecutionAudits(env.DB, ownerId, 2, 0);
  const secondPage = await listExecutionAudits(env.DB, ownerId, 2, 2);
  assert.equal(totalAudits, audits.length);
  assert.equal(firstPage.length, 2);
  assert.equal(secondPage.length, Math.min(2, Math.max(0, totalAudits - 2)));
  assert.deepEqual(
    firstPage.map((audit) => audit.id),
    audits.slice(0, 2).map((audit) => audit.id)
  );
  assert.deepEqual(
    secondPage.map((audit) => audit.id),
    audits.slice(2, 4).map((audit) => audit.id)
  );
  assert.ok(firstPage.every((audit) => !secondPage.some((next) => next.id === audit.id)));
  const serialized = JSON.stringify(audits);
  assert.ok(!serialized.includes(FAKE_SECRET));
  assert.ok(!serialized.includes("should_be_redacted_in_audit"));
  assert.ok(audits.some((a) => a.status === "blocked_ownership"));
  assert.ok(audits.some((a) => a.status === "blocked_approval"));
  assert.ok(audits.some((a) => a.status === "blocked_auth"));
  assert.ok(audits.some((a) => a.status === "ok"));

  // Cognitive ecosystem registers composio engines.
  const engineIds = listEcosystemEngineDescriptors(env).map((e) => e.id);
  assert.ok(engineIds.includes("composio.discover"));
  assert.ok(engineIds.includes("composio.execute"));
});

test("Composio audit pagination replaces non-finite bounds with safe defaults", async () => {
  let boundValues: unknown[] = [];
  const statement = {
    bind: (...values: unknown[]) => {
      boundValues = values;
      return { all: async () => ({ results: [] }) };
    },
  };
  const db = {
    prepare: () => statement,
  } as unknown as D1Database;

  await listExecutionAudits(db, "owner-non-finite", Number.NaN, Number.POSITIVE_INFINITY);
  assert.deepEqual(boundValues, ["owner-non-finite", 30, 0]);

  await listExecutionAudits(db, "owner-negative-infinity", Number.NEGATIVE_INFINITY, Number.NaN);
  assert.deepEqual(boundValues, ["owner-negative-infinity", 30, 0]);
});

test("Composio app execution uses the persistent owner session and pins the verified account", async () => {
  const { env, ownerId } = await bootstrapOwner({ COMPOSIO_API_KEY: FAKE_SECRET });
  const mockFetch = makeMockComposioFetch({
    toolkitsPage1: TOOLKITS_P1,
    toolkitsPage2: TOOLKITS_P2,
    toolsPage1: TOOLS_P1,
    toolsPage2: TOOLS_P2,
  });
  await syncComposioCatalog(env, ownerId, { scope: "full", maxPages: 10, fetchImpl: mockFetch });

  const account = await upsertConnectedAccountRecord(env.DB, {
    ownerId,
    toolkitSlug: "slack",
    composioAccountId: "ca_slack_owner",
    status: "connected",
  });

  const updates: Array<Record<string, string | string[]>> = [];
  const executions: Array<{ slug: string; args: Record<string, unknown> }> = [];
  const session: ComposioSdkSession = {
    sessionId: "session-owner-slack",
    config: { connected_accounts: { googledrive: ["ca_drive_existing"] } },
    async update(config) {
      updates.push(config.connectedAccounts);
      this.config = { connected_accounts: config.connectedAccounts };
      return this.config;
    },
    async tools() { return []; },
    async authorize() { return { id: "ca-new", redirectUrl: "https://connect.composio.dev/link/new" }; },
    async execute(slug, args = {}) {
      executions.push({ slug, args });
      return { resultType: "completed", data: { channels: ["general"] }, logId: "sdk-log-1" };
    },
  };

  const sessionFactory: ComposioSdkFactory = (_apiKey: string) => ({
    sessions: {
      async create(userId: string) {
        assert.equal(userId, ownerId);
        return session;
      },
      async use(sessionId: string) {
        assert.equal(sessionId, session.sessionId);
        return session;
      },
    },
  } as unknown as ComposioSdkClient);

  const result = await executeComposioAction(env, ownerId, {
    toolSlug: "SLACK_LIST_CHANNELS",
    arguments: { limit: 10 },
    connectedAccountId: account.id,
    ownerApproved: false,
    sessionMode: true,
    sessionFactory,
  });

  assert.equal(result.ok, true);
  assert.equal(result.logId, "sdk-log-1");
  assert.deepEqual(executions, [{ slug: "SLACK_LIST_CHANNELS", args: { limit: 10 } }]);
  assert.deepEqual(updates, [{
    googledrive: ["ca_drive_existing"],
    slack: ["ca_slack_owner"],
  }]);
  assert.equal(await (async () => {
    const stored = await env.DB.prepare("SELECT session_id FROM composio_sessions WHERE owner_id = ?")
      .bind(ownerId).first<{ session_id: string }>();
    return stored?.session_id;
  })(), "session-owner-slack");
});
