import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createMockR2Bucket, createTestEnv } from "./helpers/sqliteD1.js";

test("GET /v1/health passes with real D1 query and R2 checks without leaking secrets", async () => {
  const { env } = createTestEnv();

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
      secrets: { token_encryption_configured: boolean; google_oauth_configured: boolean };
    };
  };

  assert.equal(body.status, "ok");
  assert.equal(body.d1_ready, true);
  assert.equal(body.r2_ready, true);
  assert.ok(body.checks.d1.table_count >= 11);
  assert.equal(body.checks.r2.buckets.originalFiles, true);
  assert.equal(body.checks.r2.buckets.derivedFiles, true);
  assert.equal(body.checks.r2.buckets.creationsBucket, true);
  assert.equal(body.checks.secrets.token_encryption_configured, true);
  assert.equal(body.checks.secrets.google_oauth_configured, true);

  const rawText = JSON.stringify(body);
  assert.ok(!rawText.includes(env.TOKEN_ENCRYPTION_KEY!));
  assert.ok(!rawText.includes(env.GOOGLE_OAUTH_CLIENT_SECRET!));
  assert.ok(!rawText.includes(env.ACI_BOOTSTRAP_SECRET!));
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
