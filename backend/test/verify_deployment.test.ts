import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { verifyDeployment } from "../scripts/verify-deployment.mjs";
import { createTestEnv } from "./helpers/sqliteD1.js";

interface VerificationCheckItem {
  status: string;
  name: string;
  detail: string;
}

test("verifyDeployment returns VERIFIED across all checks against healthy Worker", async () => {
  const { env } = createTestEnv({ COMPOSIO_API_KEY: "test-composio-key" });

  const report = (await verifyDeployment({
    baseUrl: "https://aci.stassenaci.workers.dev",
    strict: true,
    expectedVersion: "0.1.0-test",
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      return handleWorkerRequest(req, env);
    },
  })) as { passed: boolean; results: VerificationCheckItem[] };

  assert.equal(report.passed, true);
  assert.ok(report.results.some((r) => r.status === "VERIFIED" && r.name === "D1 connection & schema"));
  assert.ok(report.results.some((r) => r.status === "VERIFIED" && r.name === "Protected API auth enforcement"));
});

test("verifyDeployment passes strict mandatory checks without optional R2, and fails if requireR2=true", async () => {
  const { env } = createTestEnv({
    COMPOSIO_API_KEY: "test-composio-key",
    ORIGINAL_FILES: undefined,
    DERIVED_FILES: undefined,
    CREATIONS_BUCKET: undefined,
  });
  const localFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    return handleWorkerRequest(req, env);
  };

  const d1OnlyReport = (await verifyDeployment({
    baseUrl: "https://aci.stassenaci.workers.dev",
    strict: true,
    requireR2: false,
    expectedVersion: "0.1.0-test",
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: localFetch,
  })) as { passed: boolean; results: VerificationCheckItem[] };

  assert.equal(d1OnlyReport.passed, true);
  assert.ok(d1OnlyReport.results.some((r) => r.status === "VERIFIED" && r.name === "Health endpoint GET /v1/health"));
  assert.ok(d1OnlyReport.results.some((r) => r.status === "VERIFIED" && r.name === "D1 connection & schema"));
  assert.ok(d1OnlyReport.results.some((r) => r.status === "VERIFIED" && r.name === "Cloudflare Worker secrets flags"));
  assert.ok(d1OnlyReport.results.some((r) => r.status === "VERIFIED" && r.name === "Protected API auth enforcement"));
  assert.ok(
    d1OnlyReport.results.some(
      (r) => r.status === "NOT TESTED" && r.name.startsWith("R2 bucket ORIGINAL_FILES")
    )
  );

  const requireR2Report = (await verifyDeployment({
    baseUrl: "https://aci.stassenaci.workers.dev",
    strict: true,
    requireR2: true,
    expectedVersion: "0.1.0-test",
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: localFetch,
  })) as { passed: boolean; results: VerificationCheckItem[] };

  assert.equal(requireR2Report.passed, false);
  assert.ok(
    requireR2Report.results.some(
      (r) => r.status === "FAILED" && r.name.startsWith("R2 bucket ORIGINAL_FILES")
    )
  );
});

test("verifyDeployment fails in strict mode when D1/R2 are unbound and passes in allow-degraded mode", async () => {
  const unboundEnv = {} as Parameters<typeof handleWorkerRequest>[1];
  const localFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    return handleWorkerRequest(req, unboundEnv);
  };

  const strictReport = (await verifyDeployment({
    baseUrl: "https://aci.stassenaci.workers.dev",
    strict: true,
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: localFetch,
  })) as { passed: boolean; results: VerificationCheckItem[] };
  assert.equal(strictReport.passed, false);
  assert.ok(strictReport.results.some((r) => r.status === "FAILED" && r.name === "D1 connection & schema"));

  const degradedReport = (await verifyDeployment({
    baseUrl: "https://aci.stassenaci.workers.dev",
    strict: false,
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: localFetch,
  })) as { passed: boolean; results: VerificationCheckItem[] };
  assert.equal(degradedReport.passed, true);
  assert.ok(degradedReport.results.some((r) => r.status === "VERIFIED" && r.name === "Unbound-DB route guard"));
  assert.ok(degradedReport.results.some((r) => r.status === "NOT TESTED" && r.name === "D1 connection & schema"));
});
