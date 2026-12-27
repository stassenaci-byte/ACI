import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  EXPECTED_ACI_0014_TABLES,
  EXPECTED_MCP_INDEXES,
  EXPECTED_MCP_MIGRATIONS,
  EXPECTED_MCP_TABLES,
  verifyMcpSchemaRows,
} from "../scripts/verify-d1-schema.mjs";
import { SqliteD1Database } from "./helpers/sqliteD1.js";

test("aci-updates-production-deploy.yml enforces environment approval, read-only schema check, rollback, and NOT DEPLOYED reporting", () => {
  const workflowPath = path.resolve(
    process.cwd(),
    "../.github/workflows/aci-updates-production-deploy.yml"
  );
  const yaml = fs.readFileSync(workflowPath, "utf8");

  // Must trigger on MCP backend paths as well as updates paths
  assert.match(yaml, /backend\/src\/routes\/microworker-mcp\.ts/);
  assert.match(yaml, /backend\/migrations\/0014_microworker_mcp\.sql/);

  // Must require explicit choice confirmation defaulting to NO
  assert.match(yaml, /confirm_production_deployment:/);
  assert.match(yaml, /default:\s*"NO"/);

  // Separate deploy job gated by GitHub Environment "production" approval
  assert.match(yaml, /deploy-production:/);
  assert.match(yaml, /needs:\s*verify/);
  assert.match(yaml, /environment:\s*\n\s*name:\s*production/);
  assert.match(
    yaml,
    /if:\s*\$\{\{\s*github\.event_name == 'workflow_dispatch' && inputs\.confirm_production_deployment == 'YES'\s*\}\}/
  );

  // Must NEVER auto-apply production D1 migrations
  assert.equal(/wrangler\s+d1\s+migrations\s+apply/.test(yaml), false);

  // Must run dry-run, read-only schema check, rollback, and MCP/updates auth gate probes
  assert.match(yaml, /wrangler deploy --config wrangler\.toml --dry-run/);
  assert.match(yaml, /verify-d1-schema\.mjs/);
  assert.match(yaml, /--include-mcp/);
  assert.match(yaml, /wrangler rollback/);
  assert.match(yaml, /\/v1\/updates\/latest/);
  assert.match(yaml, /verify-deployment\.mjs --url "\$ACI_WORKER_URL" --strict/);

  // Status guard must prevent silent green when skipped or failed
  assert.match(yaml, /deployment-status-guard:/);
  assert.match(yaml, /NOT DEPLOYED/);
  assert.match(yaml, /exit 1/);
});

test("d1-migrate-remote.yml requires production environment approval, explicit confirmation, pre-check, and 0012-0014 verification", () => {
  const workflowPath = path.resolve(
    process.cwd(),
    "../.github/workflows/d1-migrate-remote.yml"
  );
  const yaml = fs.readFileSync(workflowPath, "utf8");

  assert.match(yaml, /environment:\s*\n\s*name:\s*production/);
  assert.match(yaml, /confirm_production_migration:/);
  assert.match(yaml, /default:\s*"NO"/);
  assert.match(yaml, /0014_microworker_mcp\.sql/);
  assert.match(yaml, /DROP\\s\+TABLE/);
  assert.match(yaml, /wrangler d1 migrations list/);
  assert.match(yaml, /verify-d1-schema\.mjs --remote --db "\$DB_NAME" --config wrangler\.toml --include-extended --include-mcp/);
});

test("migrations 0012-0014 are non-destructive and verifyMcpSchemaRows detects missing vs present MCP tables", async () => {
  for (const fileName of EXPECTED_MCP_MIGRATIONS) {
    const sql = fs.readFileSync(path.resolve(process.cwd(), "migrations", fileName), "utf8");
    assert.equal(
      /^\s*(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/im.test(sql),
      false,
      `${fileName} must not contain destructive SQL`
    );
  }

  // Empty schema must report all 3 MCP tables missing
  const emptyReport = verifyMcpSchemaRows([], []);
  assert.equal(emptyReport.passed, false);
  assert.deepEqual(emptyReport.mcpTablesMissing, EXPECTED_ACI_0014_TABLES);
  assert.equal(emptyReport.missingTables.length, EXPECTED_MCP_TABLES.length);
  assert.equal(emptyReport.missingIndexes.length, EXPECTED_MCP_INDEXES.length);

  // Full local SQLite schema (0001-0014) must pass completely
  const db = new SqliteD1Database();
  const rows = (
    await db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;
  const migrationRows = EXPECTED_MCP_MIGRATIONS.map((name, i) => ({
    id: i + 12,
    name,
    applied_at: "2026-12-27T00:00:00Z",
  }));
  const fullReport = verifyMcpSchemaRows(rows, migrationRows);
  assert.equal(fullReport.passed, true);
  assert.deepEqual(fullReport.missingTables, []);
  assert.deepEqual(fullReport.missingIndexes, []);
  assert.deepEqual(fullReport.missingMigrations, []);
  assert.deepEqual(fullReport.mcpTablesPresent, EXPECTED_ACI_0014_TABLES);
});
