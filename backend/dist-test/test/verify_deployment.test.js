import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { verifyDeployment } from "../scripts/verify-deployment.mjs";
import { createTestEnv } from "./helpers/sqliteD1.js";
test("verifyDeployment returns VERIFIED across all checks against healthy Worker", async () => {
    const { env } = createTestEnv();
    const report = (await verifyDeployment({
        baseUrl: "https://aci.stassenaci.workers.dev",
        strict: true,
        expectedVersion: "0.1.0-test",
        retries: 1,
        retryDelayMs: 0,
        fetchImpl: async (input, init) => {
            const req = new Request(input, init);
            return handleWorkerRequest(req, env);
        },
    }));
    assert.equal(report.passed, true);
    assert.ok(report.results.some((r) => r.status === "VERIFIED" && r.name === "D1 connection & schema"));
    assert.ok(report.results.some((r) => r.status === "VERIFIED" && r.name === "Protected API auth enforcement"));
});
test("verifyDeployment fails in strict mode when D1/R2 are unbound and passes in allow-degraded mode", async () => {
    const unboundEnv = {};
    const localFetch = async (input, init) => {
        const req = new Request(input, init);
        return handleWorkerRequest(req, unboundEnv);
    };
    const strictReport = (await verifyDeployment({
        baseUrl: "https://aci.stassenaci.workers.dev",
        strict: true,
        retries: 1,
        retryDelayMs: 0,
        fetchImpl: localFetch,
    }));
    assert.equal(strictReport.passed, false);
    assert.ok(strictReport.results.some((r) => r.status === "FAILED" && r.name === "D1 connection & schema"));
    const degradedReport = (await verifyDeployment({
        baseUrl: "https://aci.stassenaci.workers.dev",
        strict: false,
        retries: 1,
        retryDelayMs: 0,
        fetchImpl: localFetch,
    }));
    assert.equal(degradedReport.passed, true);
    assert.ok(degradedReport.results.some((r) => r.status === "VERIFIED" && r.name === "Unbound-DB route guard"));
    assert.ok(degradedReport.results.some((r) => r.status === "NOT TESTED" && r.name === "D1 connection & schema"));
});
//# sourceMappingURL=verify_deployment.test.js.map