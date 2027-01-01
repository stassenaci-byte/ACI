import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyFailureRootCause,
  generateRepairHypotheses,
} from "../src/ai/improvement-pipeline.js";

test("autonomous failure diagnosis separates permission failures from code defects", () => {
  const report = classifyFailureRootCause({
    suiteName: "GitHub integration",
    failureLogText: "HTTP 403 forbidden: resource not accessible by integration",
    targetFiles: ["backend/src/ai/task-executor.ts"],
  });

  assert.equal(report.category, "permissions");
  assert.equal(report.codeFixable, false);
  assert.ok(report.matchedSignals.includes("http_401_403"));
  assert.match(report.recommendedAction, /Do NOT spend repair retries/i);
});

test("autonomous failure diagnosis classifies provider quota failures as external", () => {
  const report = classifyFailureRootCause({
    suiteName: "provider request",
    failureLogText: "429 rate limit exceeded",
  });

  assert.equal(report.category, "external_service");
  assert.equal(report.codeFixable, false);
});

test("autonomous failure diagnosis classifies network and database failures without proposing code repairs", () => {
  const network = classifyFailureRootCause({
    suiteName: "worker request",
    failureLogText: "fetch failed: ECONNRESET",
  });
  const database = classifyFailureRootCause({
    suiteName: "migration test",
    failureLogText: "SQLite error: no such table: aci_tasks",
  });

  assert.equal(network.category, "network");
  assert.equal(network.codeFixable, false);
  assert.equal(database.category, "database_state");
  assert.equal(database.codeFixable, false);
});

test("autonomous failure diagnosis identifies repairable dependency, configuration, test and app failures", () => {
  const cases = [
    ["dependency install", "ERR_MODULE_NOT_FOUND: missing package", "dependencies"],
    ["worker config", "wrangler.toml missing binding", "configuration"],
    ["unit test", "AssertionError: expected true but was false", "test_code"],
    ["runtime", "TypeError: cannot read properties of undefined", "app_code"],
  ] as const;

  for (const [suiteName, failureLogText, expectedCategory] of cases) {
    const report = classifyFailureRootCause({ suiteName, failureLogText });
    assert.equal(report.category, expectedCategory);
    assert.equal(report.codeFixable, true);
    assert.ok(report.confidence > 0);
  }
});

test("autonomous failure diagnosis links matching target files from CI output", () => {
  const report = classifyFailureRootCause({
    suiteName: "backend typecheck",
    failureLogText: "backend/src/ai/task-executor.ts: error TS2322",
    targetFiles: [
      "backend/src/ai/task-executor.ts",
      "backend/src/ai/improvement-engine.ts",
    ],
  });

  assert.equal(report.category, "app_code");
  assert.deepEqual(report.responsibleFiles, ["backend/src/ai/task-executor.ts"]);
});

test("repair planner selects the safest unused strategy and suppresses failed strategies", async () => {
  const rootCause = classifyFailureRootCause({
    suiteName: "backend typecheck",
    failureLogText: "error TS2322 in task-executor.ts",
    targetFiles: ["backend/src/ai/task-executor.ts"],
  });
  const first = await generateRepairHypotheses({
    proposalId: "proposal-e2e-1",
    targetFiles: ["backend/src/ai/task-executor.ts"],
    rootCause,
    errorSignature: "error TS2322 in task-executor.ts",
    failedStrategyFingerprints: [],
  });

  assert.ok(first.hypotheses.length >= 2);
  assert.ok(first.selected);
  assert.equal(first.selected?.strategyKey, "minimal_targeted_source_fix");
  assert.equal(first.allExhausted, false);

  const second = await generateRepairHypotheses({
    proposalId: "proposal-e2e-1",
    targetFiles: ["backend/src/ai/task-executor.ts"],
    rootCause,
    errorSignature: "error TS2322 in task-executor.ts",
    failedStrategyFingerprints: first.hypotheses.map((item) => item.fingerprint),
  });

  assert.equal(second.selected, null);
  assert.equal(second.allExhausted, true);
  assert.ok(second.hypotheses.every((item) => item.alreadyFailed));
});

test("repair planner refuses code changes for external permission and infrastructure failures", async () => {
  const rootCause = classifyFailureRootCause({
    suiteName: "GitHub Actions",
    failureLogText: "403 forbidden: resource not accessible by integration",
  });
  const result = await generateRepairHypotheses({
    proposalId: "proposal-e2e-2",
    targetFiles: [".github/workflows/ci.yml"],
    rootCause,
    errorSignature: "403 forbidden",
    failedStrategyFingerprints: [],
  });

  assert.deepEqual(result.hypotheses, []);
  assert.equal(result.selected, null);
  assert.equal(result.allExhausted, false);
});

test("autonomous failure diagnosis classifies custom timeout errors and out-of-memory signals correctly", () => {
  const timeoutReport = classifyFailureRootCause({
    suiteName: "integration tests",
    failureLogText: "ETIMEDOUT: operation timed out after 30000ms",
  });
  const oomReport = classifyFailureRootCause({
    suiteName: "build step",
    failureLogText: "FATAL ERROR: JavaScript heap out of memory allocation failed",
  });

  assert.equal(timeoutReport.category, "network");
  assert.equal(timeoutReport.codeFixable, false);
  assert.equal(oomReport.category, "app_code");
  assert.equal(oomReport.codeFixable, true);
});
