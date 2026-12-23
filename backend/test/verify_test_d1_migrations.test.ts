import assert from "node:assert/strict";
import test from "node:test";
import {
  REQUIRED_MEMORY_EVAL_OBJECTS,
  REQUIRED_MEMORY_EVAL_MIGRATION,
  verifyTestD1MigrationState,
} from "../scripts/verify-test-d1-migrations.mjs";

const migrations = [
  "0001_initial_schema.sql",
  "0002_owner_singleton_and_auth_limits.sql",
  "0003_google_connector_foundation.sql",
  "0004_self_improvement_proposals.sql",
  "0005_self_improvement_repair_ops.sql",
  "0006_self_improvement_hardening.sql",
  "0007_self_improvement_mission_cancel.sql",
  REQUIRED_MEMORY_EVAL_MIGRATION,
];

const schemaRows = REQUIRED_MEMORY_EVAL_OBJECTS.map((name) => ({
  type: name.startsWith("idx_") ? "index" : "table",
  name,
}));

test("test D1 verifier accepts all eight migrations and required memory/evaluation objects", () => {
  const report = verifyTestD1MigrationState({
    localMigrationNames: migrations,
    migrationRows: migrations.map((name, id) => ({ id: id + 1, name })),
    schemaRows,
  });

  assert.equal(report.passed, true);
  assert.equal(report.appliedMigrations.length, 8);
  assert.equal(report.migration0008Applied, true);
  assert.deepEqual(report.missingMigrations, []);
  assert.deepEqual(report.missingObjects, []);
});

test("test D1 verifier rejects missing migration 0008 and missing memory tables/indexes", () => {
  const report = verifyTestD1MigrationState({
    localMigrationNames: migrations,
    migrationRows: migrations.slice(0, 7).map((name, id) => ({ id: id + 1, name })),
    schemaRows: schemaRows.filter((row) => row.name !== "memory_items" && row.name !== "idx_chat_eval_conv"),
  });

  assert.equal(report.passed, false);
  assert.equal(report.migration0008Applied, false);
  assert.deepEqual(report.missingMigrations, [REQUIRED_MEMORY_EVAL_MIGRATION]);
  assert.deepEqual(report.missingObjects, ["memory_items", "idx_chat_eval_conv"]);
});
