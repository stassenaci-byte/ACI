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

test("GitHub workflow auto-deploys only CI-verified main pushes with safe defaults and keeps manual migration control", () => {
  const workflowPath = resolve(process.cwd(), "../.github/workflows/aci-deploy-verify.yml");
  const workflowText = readFileSync(workflowPath, "utf8");

  // Main pushes deploy only after backend-ci-checks; manual dispatch remains available.
  assert.match(workflowText, /^\s*push:\s*$/m);
  assert.match(
    workflowText,
    /if:\s*\$\{\{\s*github\.event_name\s*==\s*'workflow_dispatch'\s*\|\|\s*\(github\.event_name\s*==\s*'push'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'\)\s*\}\}/
  );
  assert.match(workflowText, /needs:\s*\[backend-ci-checks,\s*generated-android-scaffold-build\]/);
  assert.match(workflowText, /generated-android-scaffold-build:[\s\S]*?gradle :app:testDebugUnitTest :app:assembleDebug/);
  assert.match(workflowText, /group:\s*aci-production-deploy/);
  assert.match(workflowText, /apply_migrations:[\s\S]*?default:\s*false/);
  assert.match(workflowText, /STRICT_HEALTH:[\s\S]*?else[\s\S]*?--strict/);
  assert.ok(!workflowText.includes("ACI_ENABLE_GH_DEPLOY"));
  assert.ok(!/if:.*\bsecrets\./.test(workflowText));

  // Verify cf:deploy script order in package.json: migrations -> schema verify -> deploy
  const pkgPath = resolve(process.cwd(), "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts: Record<string, string> };
  assert.equal(
    pkg.scripts["cf:deploy"],
    "wrangler d1 migrations apply aci-core-db --remote && node scripts/verify-d1-schema.mjs --remote && wrangler deploy"
  );
});
