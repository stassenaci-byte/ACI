import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { deployAndVerify, parseDeployArgs } from "../scripts/deploy-and-verify.mjs";
import { verifySqliteMasterRows } from "../scripts/verify-d1-schema.mjs";
import { SqliteD1Database } from "./helpers/sqliteD1.js";

const silentLogger = {
  log: () => {},
  warn: () => {},
  error: () => {},
};

async function getCompleteSchemaReport() {
  const db = new SqliteD1Database();
  const rows = (
    await db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;

  return verifySqliteMasterRows(rows, [
    { name: "0001_initial_schema.sql" },
    { name: "0002_owner_singleton_and_auth_limits.sql" },
    { name: "0003_google_connector_foundation.sql" },
  ]);
}

test("Migration failure aborts deployment before wrangler deploy is ever called", async () => {
  const calls: string[] = [];
  const opts = parseDeployArgs(["--migrate", "--strict"]);

  const res = await deployAndVerify(opts, {
    logger: silentLogger,
    runWrangler: (args) => {
      calls.push(`wrangler:${args.slice(0, 3).join(".")}`);
      if (args[0] === "d1" && args[1] === "migrations") {
        return { status: 1, stdout: "", stderr: "Migration failed" };
      }
      return { status: 0, stdout: "", stderr: "" };
    },
    verifySchema: () => {
      calls.push("verifySchema");
      throw new Error("verifySchema should not be called after migration failure");
    },
    verifyLive: async () => {
      calls.push("verifyLive");
      return { baseUrl: opts.url, strict: true, requireR2: false, passed: true, results: [] };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.deployed, false);
  assert.deepEqual(calls, ["wrangler:d1.migrations.apply"]);
});

test("Missing 0002 objects prevent deployment", async () => {
  const calls: string[] = [];
  const opts = parseDeployArgs(["--strict"]);

  const missing0002Report = verifySqliteMasterRows(
    [
      { type: "table", name: "aci_owners" },
      { type: "table", name: "aci_sessions" },
    ],
    [{ name: "0001_initial_schema.sql" }, { name: "0002_owner_singleton_and_auth_limits.sql" }]
  );

  const res = await deployAndVerify(opts, {
    logger: silentLogger,
    runWrangler: (args) => {
      calls.push(`wrangler:${args[0]}`);
      return { status: 0, stdout: "", stderr: "" };
    },
    verifySchema: () => {
      calls.push("verifySchema");
      return missing0002Report;
    },
    verifyLive: async () => {
      calls.push("verifyLive");
      return { baseUrl: opts.url, strict: true, requireR2: false, passed: true, results: [] };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.deployed, false);
  assert.deepEqual(calls, ["verifySchema"]);
});

test("Missing migration history prevents deployment even when tables exist", async () => {
  const calls: string[] = [];
  const db = new SqliteD1Database();
  const fullRows = (
    await db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;

  const missingMigrationHistory = verifySqliteMasterRows(fullRows, [
    { name: "0001_initial_schema.sql" },
  ]);

  const opts = parseDeployArgs(["--strict"]);
  const res = await deployAndVerify(opts, {
    logger: silentLogger,
    runWrangler: (args) => {
      calls.push(`wrangler:${args[0]}`);
      return { status: 0, stdout: "", stderr: "" };
    },
    verifySchema: () => {
      calls.push("verifySchema");
      return missingMigrationHistory;
    },
    verifyLive: async () => {
      calls.push("verifyLive");
      return { baseUrl: opts.url, strict: true, requireR2: false, passed: true, results: [] };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.deployed, false);
  assert.deepEqual(calls, ["verifySchema"]);
});

test("Successful migration and schema verification strictly precede Worker deployment", async () => {
  const calls: string[] = [];
  const validReport = await getCompleteSchemaReport();
  const opts = parseDeployArgs(["--migrate", "--strict"]);

  const res = await deployAndVerify(opts, {
    logger: silentLogger,
    runWrangler: (args) => {
      if (args[0] === "d1" && args[1] === "migrations") {
        calls.push("migrations.apply");
        return { status: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "deployments" && args[1] === "list") {
        calls.push("deployments.list");
        return { status: 0, stdout: JSON.stringify([{ versions: [{ version_id: "ver-prev" }] }]), stderr: "" };
      }
      if (args[0] === "deploy") {
        calls.push("wrangler.deploy");
        return { status: 0, stdout: "", stderr: "" };
      }
      calls.push(`wrangler:${args[0]}`);
      return { status: 0, stdout: "", stderr: "" };
    },
    verifySchema: () => {
      calls.push("d1.verify");
      return validReport;
    },
    verifyLive: async () => {
      calls.push("verify.live");
      return { baseUrl: opts.url, strict: true, requireR2: false, passed: true, results: [] };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.deployed, true);
  assert.deepEqual(calls, [
    "migrations.apply",
    "d1.verify",
    "deployments.list",
    "wrangler.deploy",
    "verify.live",
  ]);
});

test("Manual deployment without --migrate still requires remote schema verification before deploy and rolls back on health failure", async () => {
  const calls: string[] = [];
  const validReport = await getCompleteSchemaReport();
  const opts = parseDeployArgs(["--strict"]);

  const res = await deployAndVerify(opts, {
    logger: silentLogger,
    runWrangler: (args) => {
      if (args[0] === "deployments" && args[1] === "list") {
        calls.push("deployments.list");
        return { status: 0, stdout: JSON.stringify([{ versions: [{ version_id: "ver-prev" }] }]), stderr: "" };
      }
      if (args[0] === "deploy") {
        calls.push("wrangler.deploy");
        return { status: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "rollback") {
        calls.push(`wrangler.rollback:${args[1]}`);
        return { status: 0, stdout: "", stderr: "" };
      }
      calls.push(`wrangler:${args[0]}`);
      return { status: 0, stdout: "", stderr: "" };
    },
    verifySchema: () => {
      calls.push("d1.verify");
      return validReport;
    },
    verifyLive: async () => {
      calls.push("verify.live");
      return { baseUrl: opts.url, strict: true, requireR2: false, passed: false, results: [] };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.deployed, true);
  assert.equal(res.rolledBack, true);
  assert.deepEqual(calls, [
    "d1.verify",
    "deployments.list",
    "wrangler.deploy",
    "verify.live",
    "wrangler.rollback:ver-prev",
    "verify.live",
  ]);
});

test("GitHub workflow requires explicit manual dispatch for production deployment", () => {
  const workflowPath = resolve(process.cwd(), "../.github/workflows/aci-deploy-verify.yml");
  const workflowText = readFileSync(workflowPath, "utf8");

  // Pushes still run verification, but the production deploy job is manual-only.
  assert.ok(workflowText.includes("  push:"));
  assert.ok(workflowText.includes("github.event_name == 'workflow_dispatch'"));
  assert.ok(workflowText.includes("needs: [backend-ci-checks, generated-android-scaffold-build, generated-typescript-template-build]"));
  assert.ok(workflowText.includes("gradle :app:testDebugUnitTest :app:assembleDebug"));
  assert.ok(workflowText.includes("aci-production-deploy"));
  assert.ok(workflowText.includes("apply_migrations:"));
  assert.ok(workflowText.includes("ACI_ENABLE_GH_DEPLOY") === false);
  assert.ok(!workflowText.includes("if: ${{ secrets."));

  // Verify cf:deploy script order in package.json: migrations -> schema verify -> deploy
  const pkgPath = resolve(process.cwd(), "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts: Record<string, string> };
  assert.equal(
    pkg.scripts["cf:deploy"],
    "wrangler d1 migrations apply aci-core-db --remote && node scripts/verify-d1-schema.mjs --remote && wrangler deploy"
  );
});

test("Actual ACI Android app is compiled and tested on pull requests without publishing a release", () => {
  const workflowPath = resolve(process.cwd(), "../.github/workflows/aci-android-release-verify.yml");
  const workflowText = readFileSync(workflowPath, "utf8");
  assert.ok(workflowText.includes("  pull_request:"));
  assert.ok(workflowText.includes("name: Test and compile the actual ACI Android app (unsigned PR build)"));
  assert.ok(workflowText.includes("./gradlew :app:testDebugUnitTest :app:assembleDebug --no-daemon"));
  assert.ok(workflowText.includes("package: name='com.aistudio.aci.k7m4xp'"));
  assert.ok(workflowText.includes("if: ${{ github.event_name == 'pull_request' }}"));
  assert.ok(workflowText.includes("if: ${{ github.event_name != 'pull_request' }}"));
  assert.ok(workflowText.includes("      contents: read"));
  assert.ok(workflowText.includes("group: aci-android-release-verification-${{ github.event_name }}"));

  const pushTrigger = workflowText.split("  push:", 2)[1]?.split("  pull_request:", 2)[0] ?? "";
  assert.ok(!pushTrigger.includes(".github/workflows/aci-android-release-verify.yml"));
});
