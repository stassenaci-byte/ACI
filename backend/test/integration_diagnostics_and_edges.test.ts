import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { runOpportunityMonitorCycle } from "../src/ai/opportunity-monitor.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

const FAKE_MW_KEY = "mwk_diag_test_secret_abcdef123456";

async function bootstrapOwner(
  env: ReturnType<typeof createTestEnv>["env"],
  email = "owner@aci.local"
): Promise<{ token: string; ownerId: string }> {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

function authReq(url: string, token: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return new Request(url, { ...init, headers });
}

test("Microworker REST /v1/microworker/me distinguishes missing secret, auth verified, 401 rejected, 403 forbidden, and 502 upstream error without leaking key", async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Missing secret -> 503 MICROWORKER_NOT_CONFIGURED
    const envNoKey = createTestEnv().env;
    const ownerNoKey = await bootstrapOwner(envNoKey, "nokey@aci.local");
    const noKeyRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/microworker/me", ownerNoKey.token),
      envNoKey
    );
    assert.equal(noKeyRes.status, 503);
    const noKeyBody = (await noKeyRes.json()) as { code: string };
    assert.equal(noKeyBody.code, "MICROWORKER_NOT_CONFIGURED");

    // Configure key for remaining cases
    const env = createTestEnv().env;
    env.MICROWORKER_API_KEY = FAKE_MW_KEY;
    const owner = await bootstrapOwner(env, "mwowner@aci.local");

    // 2. Auth verified (200)
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          user: { id: "u_1", email: "employer@example.com", name: "Test Employer" },
          api_key: { name: "ACI Read", prefix: "mwk_diag", scopes: ["read"] },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    const okRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/microworker/me", owner.token),
      env
    );
    assert.equal(okRes.status, 200);
    const okText = await okRes.text();
    assert.ok(!okText.includes(FAKE_MW_KEY), "Response must never leak API key");
    assert.equal(JSON.parse(okText).connected, true);

    // 3. Upstream 401 -> MICROWORKER_UNAUTHORIZED (distinct from owner session expiry)
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: `Invalid key ${FAKE_MW_KEY}` }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    const unauthRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/microworker/me", owner.token),
      env
    );
    assert.equal(unauthRes.status, 401);
    const unauthText = await unauthRes.text();
    assert.ok(!unauthText.includes(FAKE_MW_KEY), "Error must redact API key");
    assert.equal(JSON.parse(unauthText).code, "MICROWORKER_UNAUTHORIZED");

    // 4. Upstream 403 -> MICROWORKER_FORBIDDEN
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: "Missing read scope" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    const forbRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/microworker/me", owner.token),
      env
    );
    assert.equal(forbRes.status, 403);
    assert.equal(((await forbRes.json()) as { code: string }).code, "MICROWORKER_FORBIDDEN");

    // 5. Upstream 502 -> upstream error classification
    globalThis.fetch = async () => new Response("Bad Gateway", { status: 502 });
    const badGwRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/microworker/me", owner.token),
      env
    );
    assert.ok(badGwRes.status >= 502);
    const badGwBody = (await badGwRes.json()) as { code: string };
    assert.match(badGwBody.code, /MICROWORKER_/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Microworker MCP discover persists server name, version, and exact tool names; handles 401, timeout, malformed JSON, and missing secret", async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Missing secret -> unconfigured status + discover returns 503
    const envNoKey = createTestEnv().env;
    const ownerNoKey = await bootstrapOwner(envNoKey, "mcpnokey@aci.local");
    const statusNoKey = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/status", ownerNoKey.token),
      envNoKey
    );
    assert.equal(statusNoKey.status, 200);
    const statusNoKeyJson = (await statusNoKey.json()) as {
      config: { configured: boolean };
      connection: { health_status: string; discovered_tools: unknown[] };
    };
    assert.equal(statusNoKeyJson.config.configured, false);
    assert.equal(statusNoKeyJson.connection.health_status, "unconfigured");
    assert.equal(statusNoKeyJson.connection.discovered_tools.length, 0);

    const discNoKey = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/discover", ownerNoKey.token, {
        method: "POST",
      }),
      envNoKey
    );
    assert.equal(discNoKey.status, 503);

    // Configure key for live handshake tests
    const env = createTestEnv().env;
    env.MICROWORKER_API_KEY = FAKE_MW_KEY;
    const owner = await bootstrapOwner(env, "mcpowner@aci.local");

    // 2. Successful initialize + tools/list
    globalThis.fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string };
      if (payload.method === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: { name: "microworker-mcp", version: "2.4.1" },
            },
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Mcp-Session-Id": "sess-diag-1",
            },
          }
        );
      }
      if (payload.method === "notifications/initialized") {
        return new Response("", { status: 202 });
      }
      if (payload.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: {
              tools: [
                { name: "get_account", description: "Read employer account" },
                { name: "list_tasks", description: "List posted tasks" },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("", { status: 404 });
    };

    const discOk = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/discover", owner.token, {
        method: "POST",
      }),
      env
    );
    assert.equal(discOk.status, 200);
    const statusOk = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/status", owner.token),
      env
    );
    const statusOkJson = (await statusOk.json()) as {
      connection: {
        health_status: string;
        server_name: string;
        server_version: string;
        discovered_tools_count: number;
        discovered_tools: Array<{ name: string }>;
        last_synced_at: number | null;
      };
    };
    assert.equal(statusOkJson.connection.health_status, "connected");
    assert.equal(statusOkJson.connection.server_name, "microworker-mcp");
    assert.equal(statusOkJson.connection.server_version, "2.4.1");
    assert.equal(statusOkJson.connection.discovered_tools_count, 2);
    assert.deepEqual(
      statusOkJson.connection.discovered_tools.map((t) => t.name),
      ["get_account", "list_tasks"]
    );
    assert.ok((statusOkJson.connection.last_synced_at ?? 0) > 0);

    // 3. Upstream 401 -> MCP_UNAUTHORIZED without leaking key
    globalThis.fetch = async () =>
      new Response(`Unauthorized bearer ${FAKE_MW_KEY}`, { status: 401 });
    const disc401 = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/discover", owner.token, {
        method: "POST",
      }),
      env
    );
    assert.equal(disc401.status, 401);
    const disc401Text = await disc401.text();
    assert.ok(!disc401Text.includes(FAKE_MW_KEY));
    assert.equal(JSON.parse(disc401Text).code, "MCP_UNAUTHORIZED");

    // 4. Timeout -> MCP_TIMEOUT
    globalThis.fetch = async () => {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    };
    const discTimeout = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/discover", owner.token, {
        method: "POST",
      }),
      env
    );
    assert.ok(discTimeout.status >= 500);
    assert.equal(
      ((await discTimeout.json()) as { code: string }).code,
      "MCP_TIMEOUT"
    );

    // 5. Malformed response -> non-200 error recorded safely
    globalThis.fetch = async () =>
      new Response("<<<not json-rpc>>>", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const discMalformed = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/mcp/microworker/discover", owner.token, {
        method: "POST",
      }),
      env
    );
    assert.ok(discMalformed.status >= 500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Opportunity monitor handles honest zero results, real listings, disabled source, and partial failure without fabricating data", async () => {
  const { env } = createTestEnv();
  const owner = await bootstrapOwner(env, "opp@aci.local");
  const originalFetch = globalThis.fetch;
  try {
    // 1. Both live feeds return 0 listings -> honest 0 stored
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("remotive.com")) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("arbeitnow.com")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("unexpected", { status: 404 });
    };
    const zeroRun = await runOpportunityMonitorCycle(env, owner.ownerId, {
      triggerSource: "manual",
      force: true,
    });
    assert.equal(zeroRun.fetched_count, 0);
    assert.equal(zeroRun.new_count, 0);

    // 2. Disable arbeitnow, fail remotive -> partial/error recorded on remotive, arbeitnow skipped
    await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/opportunities/platforms/arbeitnow", owner.token, {
        method: "PATCH",
        body: JSON.stringify({ enabled: false }),
      }),
      env
    );
    let arbeitnowCalled = false;
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("arbeitnow.com")) {
        arbeitnowCalled = true;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response("upstream down", { status: 503 });
    };
    const failRun = await runOpportunityMonitorCycle(env, owner.ownerId, {
      triggerSource: "manual",
      force: true,
    });
    assert.equal(arbeitnowCalled, false, "Disabled platform must not be polled");
    assert.equal(failRun.sources_checked, 1);
    assert.ok(failRun.errors.length > 0);

    // 3. Re-enable arbeitnow with real listing while remotive fails -> real listing saved
    await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/opportunities/platforms/arbeitnow", owner.token, {
        method: "PATCH",
        body: JSON.stringify({ enabled: true }),
      }),
      env
    );
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("remotive.com")) {
        return new Response("still down", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              slug: "remote-qa-namibia-1",
              title: "Remote QA Tester (Worldwide)",
              company_name: "OpenTest",
              description: "Manual mobile testing task. $25 fixed per cycle.",
              url: "https://www.arbeitnow.com/jobs/remote-qa-namibia-1",
              remote: true,
              location: "Worldwide",
              tags: ["qa", "remote"],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const mixedRun = await runOpportunityMonitorCycle(env, owner.ownerId, {
      triggerSource: "manual",
      force: true,
    });
    assert.equal(mixedRun.sources_checked, 2);
    assert.ok(mixedRun.new_count >= 1);

    const listRes = await handleWorkerRequest(
      authReq("https://aci.example.workers.dev/v1/opportunities", owner.token),
      env
    );
    const listJson = (await listRes.json()) as {
      opportunities: Array<{ title: string; platform_key: string; source_url: string }>;
    };
    assert.ok(listJson.opportunities.some((i) => i.platform_key === "arbeitnow"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Protected MCP financial action execution rejects unconfirmed calls", async () => {
  const { env } = createTestEnv();
  env.MICROWORKER_API_KEY = FAKE_MW_KEY;
  const owner = await bootstrapOwner(env, "fin@aci.local");

  const execRes = await handleWorkerRequest(
    authReq("https://aci.example.workers.dev/v1/mcp/microworker/actions/execute", owner.token, {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: "mcpcnf_missing",
        action_digest: "deadbeef",
        owner_confirmed: false,
        second_confirmed: false,
      }),
    }),
    env
  );
  assert.ok(execRes.status === 400 || execRes.status === 403 || execRes.status === 404);
});
