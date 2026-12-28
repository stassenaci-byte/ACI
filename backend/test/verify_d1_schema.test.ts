import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPECTED_ACI_INDEXES,
  EXPECTED_ACI_TABLES,
  EXPECTED_MIGRATIONS,
  EXPECTED_EXTENDED_MIGRATIONS,
  verifyExtendedSchemaRows,
  verifyMcpSchemaRows,
  runRemoteSqliteMasterVerification,
  verifySqliteMasterRows,
} from "../scripts/verify-d1-schema.mjs";
import { SqliteD1Database } from "./helpers/sqliteD1.js";

test("verifySqliteMasterRows detects unmigrated _cf_KV-only database as failed with explicit PASS/FAIL entries", () => {
  const report = verifySqliteMasterRows([{ type: "table", name: "_cf_KV", tbl_name: "_cf_KV" }], []);
  assert.equal(report.passed, false);
  assert.equal(report.presentTables.length, 0);
  assert.equal(report.missingTables.length, EXPECTED_ACI_TABLES.length);
  assert.equal(report.missingIndexes.length, EXPECTED_ACI_INDEXES.length);
  assert.equal(report.missingMigrations.length, EXPECTED_MIGRATIONS.length);
  assert.ok(report.objectResults.every((r) => r.status === "FAIL"));
});

test("verifySqliteMasterRows confirms 0001 + 0002 + 0003 tables, indexes, and migration history", async () => {
  const db = new SqliteD1Database();
  const result = await db
    .prepare(
      "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
    )
    .all<{ type: string; name: string; tbl_name: string }>();

  const migrationRows = [
    { id: 1, name: "0001_initial_schema.sql", applied_at: "2026-12-15T00:00:00Z" },
    { id: 2, name: "0002_owner_singleton_and_auth_limits.sql", applied_at: "2026-12-15T23:00:00Z" },
    { id: 3, name: "0003_google_connector_foundation.sql", applied_at: "2026-12-16T12:00:00Z" },
  ];

  const report = verifySqliteMasterRows(result.results, migrationRows);
  assert.equal(report.passed, true);
  assert.equal(report.presentTables.length, 19);
  assert.equal(report.presentIndexes.length, 21);
  assert.equal(report.presentMigrations.length, 3);
  assert.deepEqual(report.missingTables, []);
  assert.deepEqual(report.missingIndexes, []);
  assert.deepEqual(report.missingMigrations, []);
  assert.ok(report.objectResults.some((r) => r.category === "table" && r.name === "auth_rate_limits" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "table" && r.name === "drive_file_index" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "table" && r.name === "chat_turns" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "index" && r.name === "idx_auth_rate_limits_updated" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "index" && r.name === "idx_aci_owners_singleton_role" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "index" && r.name === "idx_drive_file_index_owner_slot" && r.status === "PASS"));
  assert.ok(report.objectResults.some((r) => r.category === "migration" && r.name === "0003_google_connector_foundation.sql" && r.status === "PASS"));
});

test("verifySqliteMasterRows fails when 0002/0003 objects or migration history are missing", async () => {
  const db = new SqliteD1Database();
  const fullRows = (
    await db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;

  // Missing 0002 objects even with full migration history -> FAIL
  const only0001And0003Rows = fullRows.filter(
    (r) =>
      r.name !== "auth_rate_limits" &&
      r.name !== "idx_auth_rate_limits_updated" &&
      r.name !== "idx_aci_owners_singleton_role"
  );
  const missing0002Report = verifySqliteMasterRows(only0001And0003Rows, [
    { name: "0001_initial_schema.sql" },
    { name: "0002_owner_singleton_and_auth_limits.sql" },
    { name: "0003_google_connector_foundation.sql" },
  ]);
  assert.equal(missing0002Report.passed, false);
  assert.deepEqual(missing0002Report.missingTables, ["auth_rate_limits"]);
  assert.deepEqual(missing0002Report.missingIndexes, [
    "idx_aci_owners_singleton_role",
    "idx_auth_rate_limits_updated",
  ]);

  // All tables/indexes present, but migration 0002 & 0003 absent from d1_migrations -> FAIL (never infer from local files)
  const missingHistoryReport = verifySqliteMasterRows(fullRows, [
    { name: "0001_initial_schema.sql" },
  ]);
  assert.equal(missingHistoryReport.passed, false);
  assert.deepEqual(missingHistoryReport.missingMigrations, [
    "0002_owner_singleton_and_auth_limits.sql",
    "0003_google_connector_foundation.sql",
  ]);
});

test("runRemoteSqliteMasterVerification queries sqlite_master and d1_migrations cleanly", async () => {
  const db = new SqliteD1Database();
  const fullRows = (
    await db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;

  // Case 1: d1_migrations table missing in sqlite_master -> fails without assuming migrations exist
  const withoutMigrationsTable = runRemoteSqliteMasterVerification({
    execWrangler: () => ({
      status: 0,
      stdout: JSON.stringify([{ results: fullRows }]),
      stderr: "",
    }),
  });
  assert.equal(withoutMigrationsTable.passed, false);
  assert.deepEqual(withoutMigrationsTable.missingMigrations, [
    "0001_initial_schema.sql",
    "0002_owner_singleton_and_auth_limits.sql",
    "0003_google_connector_foundation.sql",
  ]);

  // Case 2: d1_migrations present with 0001, 0002, and 0003 -> passes
  const rowsWithMigrationsTable = [
    ...fullRows,
    { type: "table", name: "d1_migrations", tbl_name: "d1_migrations" },
  ];
  const passedReport = runRemoteSqliteMasterVerification({
    execWrangler: (args) => {
      const sql = args[args.length - 1] ?? "";
      if (sql.includes("sqlite_master")) {
        return { status: 0, stdout: JSON.stringify([{ results: rowsWithMigrationsTable }]), stderr: "" };
      }
      return {
        status: 0,
        stdout: JSON.stringify([
          {
            results: [
              { id: 1, name: "0001_initial_schema.sql", applied_at: "2026-12-15T00:00:00Z" },
              {
                id: 2,
                name: "0002_owner_singleton_and_auth_limits.sql",
                applied_at: "2026-12-15T23:00:00Z",
              },
              {
                id: 3,
                name: "0003_google_connector_foundation.sql",
                applied_at: "2026-12-16T12:00:00Z",
              },
            ],
          },
        ]),
        stderr: "",
      };
    },
  });
  assert.equal(passedReport.passed, true);
  assert.equal(passedReport.presentMigrations.length, 3);
});


test("extended schema verifier requires knowledge freshness migration 0011 and its tables/indexes", async () => {
  const db = new SqliteD1Database();
  const rows = (
    await db
      .prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;
  const migrationRows = EXPECTED_EXTENDED_MIGRATIONS.map((name, index) => ({
    id: index + 4,
    name,
    applied_at: "2026-12-24T00:00:00Z",
  }));
  const report = verifyExtendedSchemaRows(rows, migrationRows);
  assert.equal(report.passed, true);
  assert.deepEqual(report.missingTables, []);
  assert.deepEqual(report.missingIndexes, []);
  assert.deepEqual(report.missingMigrations, []);

  const columns = (
    await db.prepare("PRAGMA table_info(memory_items)").all<{ name: string }>()
  ).results.map((column) => column.name);
  for (const name of [
    "source_url",
    "freshness_status",
    "published_at",
    "retrieved_at",
    "last_verified_at",
    "expires_at",
    "superseded_by_id",
    "revision_number",
    "last_refresh_error",
  ]) {
    assert.ok(columns.includes(name), `memory_items must include ${name}`);
  }
});


test("latest schema verifier requires the active memory fingerprint index and migration 0015", async () => {
  const db = new SqliteD1Database();
  const rows = (
    await db
      .prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all<{ type: string; name: string; tbl_name: string }>()
  ).results;
  const migrationRows = [
    { name: "0012_openai_usage_and_image_cache.sql" },
    { name: "0013_opportunity_intelligence.sql" },
    { name: "0014_microworker_mcp.sql" },
    { name: "0015_memory_duplicate_fingerprints.sql" },
  ];
  const report = verifyMcpSchemaRows(rows, migrationRows);
  assert.equal(report.passed, true);
  assert.ok(report.presentIndexes.includes("idx_memory_items_owner_fingerprint_active"));
  assert.deepEqual(report.missingMigrations, []);

  const columns = (
    await db.prepare("PRAGMA table_info(memory_items)").all<{ name: string }>()
  ).results.map((column) => column.name);
  assert.ok(columns.includes("memory_fingerprint"));
});
