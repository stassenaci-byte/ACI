import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createMockR2Bucket, createTestEnv } from "./helpers/sqliteD1.js";

test("GET /v1/health passes with real D1 query and R2 checks without leaking secrets", async () => {
  const { env } = createTestEnv({ GEMINI_API_KEY: "test-gemini-secret-placeholder", COMPOSIO_API_KEY: "test-composio-secret-placeholder" });

  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    status: string;
    d1_ready: boolean;
    r2_ready: boolean;
    checks: {
      d1: { ready: boolean; table_count: number };
      r2: { ready: boolean; buckets: { originalFiles: boolean; derivedFiles: boolean; creationsBucket: boolean } };
      secrets: {
        token_encryption_configured: boolean;
        google_oauth_configured: boolean;
        composio_configured: boolean;
        bootstrap_secret_configured: boolean;
        gemini_configured: boolean;
      };
    };
  };

  assert.equal(body.status, "ok");
  assert.equal(body.d1_ready, true);
  assert.equal(body.r2_ready, true);
  assert.ok(body.checks.d1.table_count >= 19);
  assert.equal(body.checks.r2.buckets.originalFiles, true);
  assert.equal(body.checks.r2.buckets.derivedFiles, true);
  assert.equal(body.checks.r2.buckets.creationsBucket, true);
  assert.equal(body.checks.secrets.token_encryption_configured, true);
  assert.equal(body.checks.secrets.google_oauth_configured, true);
  assert.equal(body.checks.secrets.composio_configured, true);
  assert.equal(body.checks.secrets.bootstrap_secret_configured, true);
  assert.equal(body.checks.secrets.gemini_configured, true);

  const rawText = JSON.stringify(body);
  assert.ok(!rawText.includes(env.TOKEN_ENCRYPTION_KEY!));
  assert.ok(!rawText.includes(env.GOOGLE_OAUTH_CLIENT_ID!));
  assert.ok(!rawText.includes(env.GOOGLE_OAUTH_CLIENT_SECRET!));
  assert.ok(!rawText.includes(env.COMPOSIO_API_KEY!));
  assert.ok(!rawText.includes(env.ACI_BOOTSTRAP_SECRET!));
  assert.ok(!rawText.includes(env.GEMINI_API_KEY!));
});

test("GET /v1/health returns 503 degraded when D1 fails", async () => {
  const { env } = createTestEnv();
  const brokenDb = {
    prepare() {
      return {
        first: async () => {
          throw new Error("D1 unreachable");
        },
      };
    },
  } as unknown as D1Database;

  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    { ...env, DB: brokenDb }
  );
  assert.equal(res.status, 503);
  const body = (await res.json()) as { status: string; d1_ready: boolean; r2_ready: boolean };
  assert.equal(body.status, "degraded");
  assert.equal(body.d1_ready, false);
  assert.equal(body.r2_ready, true);
});

test("GET /v1/health returns 503 degraded when an R2 bucket check fails", async () => {
  const { env } = createTestEnv({
    CREATIONS_BUCKET: createMockR2Bucket({ shouldFail: true }),
  });

  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(res.status, 503);
  const body = (await res.json()) as { status: string; d1_ready: boolean; r2_ready: boolean };
  assert.equal(body.status, "degraded");
  assert.equal(body.d1_ready, true);
  assert.equal(body.r2_ready, false);
});

test("GET /v1/health returns 200 ok when D1 is healthy and optional R2 bindings are unconfigured", async () => {
  const { env } = createTestEnv({
    ORIGINAL_FILES: undefined,
    DERIVED_FILES: undefined,
    CREATIONS_BUCKET: undefined,
  });

  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    status: string;
    d1_ready: boolean;
    r2_ready: boolean;
    r2_optional: boolean;
    checks: {
      d1: { ready: boolean; table_count: number };
      r2: { optional: boolean; configured: boolean; ready: boolean; status: string; note: string };
    };
  };
  assert.equal(body.status, "ok");
  assert.equal(body.d1_ready, true);
  assert.equal(body.r2_ready, false);
  assert.equal(body.r2_optional, true);
  assert.ok(body.checks.d1.table_count >= 12);
  assert.equal(body.checks.r2.optional, true);
  assert.equal(body.checks.r2.configured, false);
  assert.equal(body.checks.r2.ready, false);
  assert.equal(body.checks.r2.status, "unconfigured");
});

test("Unbound D1/R2 returns 503 degraded on health and 503 D1_NOT_CONFIGURED on DB routes", async () => {
  const unboundEnv = {} as Parameters<typeof handleWorkerRequest>[1];

  const healthRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    unboundEnv
  );
  assert.equal(healthRes.status, 503);
  const healthBody = (await healthRes.json()) as {
    status: string;
    d1_ready: boolean;
    r2_ready: boolean;
  };
  assert.equal(healthBody.status, "degraded");
  assert.equal(healthBody.d1_ready, false);
  assert.equal(healthBody.r2_ready, false);

  const slotsRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots"),
    unboundEnv
  );
  assert.equal(slotsRes.status, 503);
  const slotsBody = (await slotsRes.json()) as { code: string };
  assert.equal(slotsBody.code, "D1_NOT_CONFIGURED");
});


test("Composio is sufficient for the Drive integration without Google OAuth client secrets", async () => {
  const { env } = createTestEnv({
    COMPOSIO_API_KEY: "composio-only-test-key",
    GOOGLE_OAUTH_CLIENT_ID: "",
    GOOGLE_OAUTH_CLIENT_SECRET: "",
    GOOGLE_OAUTH_REDIRECT_URI: "",
  });
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/health"),
    env
  );
  assert.equal(response.status, 200);
  const body = await response.json() as {
    checks: { secrets: { composio_configured: boolean; google_oauth_configured: boolean } };
  };
  assert.equal(body.checks.secrets.composio_configured, true);
  assert.equal(body.checks.secrets.google_oauth_configured, false);
});
