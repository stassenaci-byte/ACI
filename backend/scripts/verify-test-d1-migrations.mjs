import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export const REQUIRED_MEMORY_EVAL_MIGRATION = "0008_persistent_memory_and_eval.sql";

export const REQUIRED_MEMORY_EVAL_OBJECTS = [
  "memory_items",
  "chat_response_evaluations",
  "idx_chat_turns_client_msg",
  "idx_chat_conversations_owner_active",
  "idx_memory_items_owner_type",
  "idx_memory_items_owner_status",
  "idx_chat_eval_owner_verdict",
  "idx_chat_eval_conv",
];

/**
 * Verify every checked-in D1 migration is recorded remotely and the 0008
 * memory/evaluation schema objects exist. This intentionally targets only
 * the isolated aci-test database.
 *
 * @param {{ localMigrationNames: string[]; migrationRows: Array<{name?: string}>; schemaRows: Array<{type?: string; name?: string}> }} input
 */
export function verifyTestD1MigrationState(input) {
  const expected = [...input.localMigrationNames].filter((n) => n.endsWith(".sql")).sort();
  const applied = new Set(
    input.migrationRows.map((row) => String(row?.name ?? "").trim()).filter(Boolean)
  );
  const objects = new Set(
    input.schemaRows.map((row) => String(row?.name ?? "")).filter(Boolean)
  );
  const missingMigrations = expected.filter((name) => !applied.has(name));
  const missingObjects = REQUIRED_MEMORY_EVAL_OBJECTS.filter((name) => !objects.has(name));
  const migration0008Applied = applied.has(REQUIRED_MEMORY_EVAL_MIGRATION);

  return {
    passed: missingMigrations.length === 0 && missingObjects.length === 0 && migration0008Applied,
    expectedMigrations: expected,
    appliedMigrations: expected.filter((name) => applied.has(name)),
    missingMigrations,
    migration0008Applied,
    presentObjects: REQUIRED_MEMORY_EVAL_OBJECTS.filter((name) => objects.has(name)),
    missingObjects,
  };
}

function runWrangler(args) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseRows(stdout, label) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`Could not parse Wrangler JSON for ${label}.`);
  }
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!Array.isArray(first?.results)) {
    throw new Error(`Wrangler returned no result rows for ${label}.`);
  }
  return first.results;
}

function main() {
  const config = "wrangler.test.toml";
  const database = "aci-test-db";
  const configText = requireConfigText(config);
  if (!configText.includes('name = "aci-test"') ||
      !configText.includes('database_name = "aci-test-db"') ||
      !configText.includes('database_id = "4a51965d-eae0-4413-b360-a07f778849f9"')) {
    throw new Error("Refusing verification: wrangler.test.toml does not identify the exact isolated aci-test target.");
  }

  const migrationDirectory = resolve("migrations");
  const localMigrationNames = readdirSync(migrationDirectory)
    .filter((name) => /^\\d{4}_.+\\.sql$/.test(name))
    .sort();
  if (!localMigrationNames.includes(REQUIRED_MEMORY_EVAL_MIGRATION)) {
    throw new Error(`Required migration ${REQUIRED_MEMORY_EVAL_MIGRATION} is missing locally.`);
  }

  const common = ["d1", "execute", database, "--remote", "--config", config, "--json", "--command"];
  const schemaSql = "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type, name;";
  const schema = runWrangler([...common, schemaSql]);
  if (schema.status !== 0) throw new Error(`Remote test D1 schema query failed: ${schema.stderr || schema.stdout}`);

  const historySql = "SELECT id, name, applied_at FROM d1_migrations ORDER BY id;";
  const history = runWrangler([...common, historySql]);
  if (history.status !== 0) throw new Error(`Remote test D1 migration-history query failed: ${history.stderr || history.stdout}`);

  const report = verifyTestD1MigrationState({
    localMigrationNames,
    migrationRows: parseRows(history.stdout, "d1_migrations"),
    schemaRows: parseRows(schema.stdout, "sqlite_master"),
  });

  console.log("ACI isolated test D1 migration verification");
  console.log(`Migrations applied: ${report.appliedMigrations.length}/${report.expectedMigrations.length}`);
  console.log(`Migration 0008: ${report.migration0008Applied ? "PASS" : "FAIL"}`);
  console.log(`Memory/evaluation objects: ${report.presentObjects.length}/${REQUIRED_MEMORY_EVAL_OBJECTS.length}`);
  for (const name of report.missingMigrations) console.error(`Missing migration: ${name}`);
  for (const name of report.missingObjects) console.error(`Missing schema object: ${name}`);
  if (!report.passed) process.exitCode = 1;
  else console.log("PASS: all local migrations and persistent-memory/evaluation schema objects are present.");
}

function requireConfigText(path) {
  // Read lazily so importing the pure verifier in unit tests has no filesystem side effects.
  return readFileSync(resolve(path), "utf8");
}

import { readFileSync } from "node:fs";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
