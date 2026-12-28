import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const EXPECTED_ACI_0001_TABLES = [
  "aci_owners",
  "aci_sessions",
  "drive_account_slots",
  "oauth_states",
  "drive_token_metadata",
  "background_jobs",
  "job_executions",
  "files",
  "knowledge_records",
  "knowledge_provenance",
  "creations",
  "creation_versions",
];

export const EXPECTED_ACI_0002_TABLES = ["auth_rate_limits"];

export const EXPECTED_ACI_0003_TABLES = [
  "drive_sync_state",
  "drive_file_index",
  "drive_upload_sessions",
  "chat_conversations",
  "chat_turns",
  "chat_turn_sources",
];

export const EXPECTED_ACI_TABLES = [
  ...EXPECTED_ACI_0001_TABLES,
  ...EXPECTED_ACI_0002_TABLES,
  ...EXPECTED_ACI_0003_TABLES,
];

export const EXPECTED_ACI_0001_INDEXES = [
  "idx_aci_sessions_owner",
  "idx_aci_sessions_expires",
  "idx_drive_slots_owner",
  "idx_oauth_states_expires",
  "idx_drive_token_owner",
  "idx_jobs_owner_status",
  "idx_job_executions_job",
  "idx_files_owner_status",
  "idx_files_r2",
  "idx_knowledge_owner_layer",
  "idx_provenance_knowledge",
  "idx_creations_owner_updated",
  "idx_creation_versions_creation",
];

export const EXPECTED_ACI_0002_INDEXES = [
  "idx_aci_owners_singleton_role",
  "idx_auth_rate_limits_updated",
];

export const EXPECTED_ACI_0003_INDEXES = [
  "idx_drive_file_index_owner_slot",
  "idx_drive_file_index_name",
  "idx_drive_upload_sessions_owner",
  "idx_chat_conversations_owner",
  "idx_chat_turns_conv",
  "idx_chat_turn_sources_turn",
];

export const EXPECTED_ACI_INDEXES = [
  ...EXPECTED_ACI_0001_INDEXES,
  ...EXPECTED_ACI_0002_INDEXES,
  ...EXPECTED_ACI_0003_INDEXES,
];

export const EXPECTED_MIGRATIONS = [
  "0001_initial_schema.sql",
  "0002_owner_singleton_and_auth_limits.sql",
  "0003_google_connector_foundation.sql",
];

export const EXPECTED_ACI_0004_TABLES = [
  "improvement_repo_snapshots",
  "improvement_capabilities",
  "improvement_missions",
  "improvement_proposals",
  "improvement_tasks",
  "improvement_code_changes",
  "improvement_test_runs",
  "improvement_repair_attempts",
  "improvement_approvals",
  "improvement_metrics_snapshots",
  "improvement_learning_records",
  "improvement_audit_events",
];

export const EXPECTED_ACI_0004_INDEXES = [
  "idx_improvement_proposals_owner_fingerprint",
  "idx_improvement_repo_snapshots_owner",
  "idx_improvement_capabilities_owner_status",
  "idx_improvement_missions_owner_status",
  "idx_improvement_proposals_owner_status",
  "idx_improvement_tasks_mission_status",
  "idx_improvement_tasks_proposal",
  "idx_improvement_code_changes_proposal",
  "idx_improvement_test_runs_proposal",
  "idx_improvement_repair_attempts_proposal",
  "idx_improvement_approvals_proposal",
  "idx_improvement_metrics_owner_time",
  "idx_improvement_learning_owner_type",
  "idx_improvement_audit_owner_time",
];

export const EXPECTED_MIGRATION_0004 = "0004_self_improvement_proposals.sql";

export const EXPECTED_ACI_0005_TABLES = [
  "improvement_file_cache",
  "improvement_code_patches",
];

export const EXPECTED_ACI_0005_INDEXES = [
  "idx_improvement_file_cache_lookup",
  "idx_improvement_code_patches_change",
  "idx_improvement_code_patches_proposal",
];

export const EXPECTED_ACI_0006_TABLES = ["improvement_proposal_locks"];

export const EXPECTED_ACI_0006_INDEXES = ["idx_improvement_proposal_locks_expiry"];

export const EXPECTED_ACI_0008_TABLES = [
  "memory_items",
  "chat_response_evaluations",
];

export const EXPECTED_ACI_0008_INDEXES = [
  "idx_chat_turns_client_msg",
  "idx_chat_conversations_owner_active",
  "idx_memory_items_owner_type",
  "idx_memory_items_owner_status",
  "idx_chat_eval_owner_verdict",
  "idx_chat_eval_conv",
];

export const EXPECTED_ACI_0009_TABLES = [
  "aci_tasks",
  "aci_task_events",
  "integration_connections",
  "income_opportunities",
];

export const EXPECTED_ACI_0009_INDEXES = [
  "idx_aci_tasks_owner_status",
  "idx_aci_tasks_owner_schedule",
  "idx_aci_task_events_task",
  "idx_integration_connections_owner",
  "idx_income_opportunities_owner_status",
  "idx_income_opportunities_owner_eligibility",
];

export const EXPECTED_ACI_0010_TABLES = [
  "creation_artifacts",
  "aci_task_leases",
  "creation_publications",
];

export const EXPECTED_ACI_0010_INDEXES = [
  "idx_creation_artifacts_creation",
  "idx_aci_task_leases_expiry",
  "idx_creation_publications_creation",
];

export const EXPECTED_ACI_0011_TABLES = [
  "knowledge_versions",
  "knowledge_retrieval_logs",
];

export const EXPECTED_ACI_0011_INDEXES = [
  "idx_memory_items_owner_source_url",
  "idx_memory_items_owner_freshness",
  "idx_memory_items_superseded_by",
  "idx_knowledge_versions_owner_item_revision",
  "idx_knowledge_versions_owner_created",
  "idx_knowledge_retrieval_logs_owner_time",
  "idx_knowledge_retrieval_logs_owner_status",
];

export const EXPECTED_EXTENDED_MIGRATIONS = [
  "0004_self_improvement_proposals.sql",
  "0005_self_improvement_repair_ops.sql",
  "0006_self_improvement_hardening.sql",
  "0007_self_improvement_mission_cancel.sql",
  "0008_persistent_memory_and_eval.sql",
  "0009_tasks_integrations_income.sql",
  "0010_creation_artifacts_and_task_leases.sql",
  "0011_knowledge_freshness_and_retrieval.sql",
];

export const EXPECTED_EXTENDED_TABLES = [
  ...EXPECTED_ACI_0004_TABLES,
  ...EXPECTED_ACI_0005_TABLES,
  ...EXPECTED_ACI_0006_TABLES,
  ...EXPECTED_ACI_0008_TABLES,
  ...EXPECTED_ACI_0009_TABLES,
  ...EXPECTED_ACI_0010_TABLES,
  ...EXPECTED_ACI_0011_TABLES,
];

export const EXPECTED_EXTENDED_INDEXES = [
  ...EXPECTED_ACI_0004_INDEXES,
  ...EXPECTED_ACI_0005_INDEXES,
  ...EXPECTED_ACI_0006_INDEXES,
  ...EXPECTED_ACI_0008_INDEXES,
  ...EXPECTED_ACI_0009_INDEXES,
  ...EXPECTED_ACI_0010_INDEXES,
  ...EXPECTED_ACI_0011_INDEXES,
];

export const EXPECTED_ACI_0012_TABLES = [
  "ai_spending_settings",
  "ai_usage_log",
  "image_search_cache",
];

export const EXPECTED_ACI_0012_INDEXES = [
  "idx_ai_usage_log_owner_time",
  "idx_ai_usage_log_owner_provider_time",
  "idx_image_search_cache_expires",
  "idx_memory_items_owner_fingerprint_active",
];

export const EXPECTED_ACI_0013_TABLES = [
  "platform_adapters_config",
  "opportunity_monitor_settings",
  "opportunity_monitor_runs",
  "discovered_opportunities",
  "opportunity_history_events",
  "opportunity_evidence",
  "opportunity_notifications",
  "vision_analysis_cache",
];

export const EXPECTED_ACI_0013_INDEXES = [
  "idx_opp_monitor_runs_owner_time",
  "idx_discovered_opp_owner_fingerprint",
  "idx_discovered_opp_owner_rank",
  "idx_discovered_opp_owner_state",
  "idx_discovered_opp_owner_platform",
  "idx_opp_history_opp_time",
  "idx_opp_evidence_opp",
  "idx_opp_notifications_owner_dedupe",
  "idx_opp_notifications_owner_unread",
  "idx_vision_analysis_cache_expiry",
];

export const EXPECTED_ACI_0014_TABLES = [
  "mcp_server_connections",
  "mcp_action_confirmations",
  "mcp_activity_log",
];

export const EXPECTED_ACI_0014_INDEXES = [
  "idx_mcp_confirmations_owner_status",
  "idx_mcp_activity_owner_created",
];

export const EXPECTED_MCP_MIGRATIONS = [
  "0012_openai_usage_and_image_cache.sql",
  "0013_opportunity_intelligence.sql",
  "0014_microworker_mcp.sql",
  "0015_memory_duplicate_fingerprints.sql",
];

export const EXPECTED_MCP_TABLES = [
  ...EXPECTED_ACI_0012_TABLES,
  ...EXPECTED_ACI_0013_TABLES,
  ...EXPECTED_ACI_0014_TABLES,
];

export const EXPECTED_MCP_INDEXES = [
  ...EXPECTED_ACI_0012_INDEXES,
  ...EXPECTED_ACI_0013_INDEXES,
  ...EXPECTED_ACI_0014_INDEXES,
];

/**
 * Verifies optional migration 0004 (autonomous self-improvement engine) tables and indexes.
 *
 * @param {SqliteMasterRow[]} rows
 * @param {MigrationHistoryRow[]} migrationRows
 */
export function verifySelfImprovementSchemaRows(rows, migrationRows = []) {
  const tables = new Set();
  const indexes = new Set();
  const migrations = new Set();
  for (const row of rows) {
    if (!row || typeof row.name !== "string") continue;
    if (row.type === "table") tables.add(row.name);
    else if (row.type === "index") indexes.add(row.name);
  }
  for (const row of migrationRows) {
    if (!row || typeof row.name !== "string") continue;
    const trimmed = row.name.trim();
    if (trimmed.length > 0) migrations.add(trimmed);
  }
  const missingTables = EXPECTED_ACI_0004_TABLES.filter((t) => !tables.has(t));
  const missingIndexes = EXPECTED_ACI_0004_INDEXES.filter((idx) => !indexes.has(idx));
  const migrationApplied = migrations.has(EXPECTED_MIGRATION_0004);
  return {
    passed: missingTables.length === 0 && missingIndexes.length === 0 && migrationApplied,
    presentTables: EXPECTED_ACI_0004_TABLES.filter((t) => tables.has(t)),
    missingTables,
    presentIndexes: EXPECTED_ACI_0004_INDEXES.filter((idx) => indexes.has(idx)),
    missingIndexes,
    migrationApplied,
  };
}

/**
 * Verifies extended migrations 0004–0011 tables, indexes, and applied migration history.
 *
 * @param {SqliteMasterRow[]} rows
 * @param {MigrationHistoryRow[]} migrationRows
 */
export function verifyExtendedSchemaRows(rows, migrationRows = []) {
  const tables = new Set();
  const indexes = new Set();
  const migrations = new Set();
  for (const row of rows) {
    if (!row || typeof row.name !== "string") continue;
    if (row.type === "table") tables.add(row.name);
    else if (row.type === "index") indexes.add(row.name);
  }
  for (const row of migrationRows) {
    if (!row || typeof row.name !== "string") continue;
    const trimmed = row.name.trim();
    if (trimmed.length > 0) migrations.add(trimmed);
  }
  const presentTables = EXPECTED_EXTENDED_TABLES.filter((t) => tables.has(t));
  const missingTables = EXPECTED_EXTENDED_TABLES.filter((t) => !tables.has(t));
  const presentIndexes = EXPECTED_EXTENDED_INDEXES.filter((idx) => indexes.has(idx));
  const missingIndexes = EXPECTED_EXTENDED_INDEXES.filter((idx) => !indexes.has(idx));
  const presentMigrations = EXPECTED_EXTENDED_MIGRATIONS.filter((m) => migrations.has(m));
  const missingMigrations = EXPECTED_EXTENDED_MIGRATIONS.filter((m) => !migrations.has(m));
  return {
    passed:
      missingTables.length === 0 &&
      missingIndexes.length === 0 &&
      missingMigrations.length === 0,
    presentTables,
    missingTables,
    presentIndexes,
    missingIndexes,
    presentMigrations,
    missingMigrations,
  };
}

/**
 * Verifies post-0011 migrations 0012–0014 (OpenAI/image cache, opportunity intelligence,
 * and official Microworker MCP tables/indexes).
 *
 * @param {SqliteMasterRow[]} rows
 * @param {MigrationHistoryRow[]} migrationRows
 */
export function verifyMcpSchemaRows(rows, migrationRows = []) {
  const tables = new Set();
  const indexes = new Set();
  const migrations = new Set();
  for (const row of rows) {
    if (!row || typeof row.name !== "string") continue;
    if (row.type === "table") tables.add(row.name);
    else if (row.type === "index") indexes.add(row.name);
  }
  for (const row of migrationRows) {
    if (!row || typeof row.name !== "string") continue;
    const trimmed = row.name.trim();
    if (trimmed.length > 0) migrations.add(trimmed);
  }
  const presentTables = EXPECTED_MCP_TABLES.filter((t) => tables.has(t));
  const missingTables = EXPECTED_MCP_TABLES.filter((t) => !tables.has(t));
  const presentIndexes = EXPECTED_MCP_INDEXES.filter((idx) => indexes.has(idx));
  const missingIndexes = EXPECTED_MCP_INDEXES.filter((idx) => !indexes.has(idx));
  const presentMigrations = EXPECTED_MCP_MIGRATIONS.filter((m) => migrations.has(m));
  const missingMigrations = EXPECTED_MCP_MIGRATIONS.filter((m) => !migrations.has(m));
  return {
    passed:
      missingTables.length === 0 &&
      missingIndexes.length === 0 &&
      missingMigrations.length === 0,
    presentTables,
    missingTables,
    presentIndexes,
    missingIndexes,
    presentMigrations,
    missingMigrations,
    mcpTablesPresent: EXPECTED_ACI_0014_TABLES.filter((t) => tables.has(t)),
    mcpTablesMissing: EXPECTED_ACI_0014_TABLES.filter((t) => !tables.has(t)),
  };
}

/**
 * @typedef {{ type?: string; name?: string; tbl_name?: string }} SqliteMasterRow
 * @typedef {{ name?: string; id?: number; applied_at?: string }} MigrationHistoryRow
 * @typedef {{ category: "table" | "index" | "migration"; name: string; status: "PASS" | "FAIL" }} ObjectVerificationResult
 */

/**
 * Verifies required 0001 + 0002 + 0003 D1 tables, indexes, and applied migration history.
 * Never infers migration presence from local files on disk.
 *
 * @param {SqliteMasterRow[]} rows
 * @param {MigrationHistoryRow[]} migrationRows
 */
export function verifySqliteMasterRows(rows, migrationRows = []) {
  const tables = new Set();
  const indexes = new Set();
  const migrations = new Set();

  for (const row of rows) {
    if (!row || typeof row.name !== "string") continue;
    if (row.type === "table") {
      tables.add(row.name);
    } else if (row.type === "index") {
      indexes.add(row.name);
    }
  }

  for (const row of migrationRows) {
    if (!row || typeof row.name !== "string") continue;
    const trimmed = row.name.trim();
    if (trimmed.length > 0) {
      migrations.add(trimmed);
    }
  }

  const presentTables = EXPECTED_ACI_TABLES.filter((t) => tables.has(t));
  const missingTables = EXPECTED_ACI_TABLES.filter((t) => !tables.has(t));
  const presentIndexes = EXPECTED_ACI_INDEXES.filter((idx) => indexes.has(idx));
  const missingIndexes = EXPECTED_ACI_INDEXES.filter((idx) => !indexes.has(idx));
  const presentMigrations = EXPECTED_MIGRATIONS.filter((m) => migrations.has(m));
  const missingMigrations = EXPECTED_MIGRATIONS.filter((m) => !migrations.has(m));

  /** @type {ObjectVerificationResult[]} */
  const objectResults = [
    ...EXPECTED_ACI_TABLES.map((name) => ({
      category: /** @type {const} */ ("table"),
      name,
      status: /** @type {"PASS" | "FAIL"} */ (tables.has(name) ? "PASS" : "FAIL"),
    })),
    ...EXPECTED_ACI_INDEXES.map((name) => ({
      category: /** @type {const} */ ("index"),
      name,
      status: /** @type {"PASS" | "FAIL"} */ (indexes.has(name) ? "PASS" : "FAIL"),
    })),
    ...EXPECTED_MIGRATIONS.map((name) => ({
      category: /** @type {const} */ ("migration"),
      name,
      status: /** @type {"PASS" | "FAIL"} */ (migrations.has(name) ? "PASS" : "FAIL"),
    })),
  ];

  return {
    passed:
      missingTables.length === 0 &&
      missingIndexes.length === 0 &&
      missingMigrations.length === 0,
    presentTables,
    missingTables,
    presentIndexes,
    missingIndexes,
    presentMigrations,
    missingMigrations,
    objectResults,
    d1MigrationsTablePresent: tables.has("d1_migrations"),
    allUserTables: Array.from(tables).sort(),
    allExplicitIndexes: Array.from(indexes)
      .filter((name) => name.startsWith("idx_"))
      .sort(),
  };
}

/**
 * @param {string[]} args
 * @returns {{ status: number | null; stdout: string; stderr: string }}
 */
function defaultExecWrangler(args) {
  const res = spawnSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

/**
 * @param {string} rawStdout
 */
function parseWranglerD1JsonRows(rawStdout) {
  const parsed = JSON.parse(rawStdout);
  const firstBatch = Array.isArray(parsed) ? parsed[0] : parsed;
  return Array.isArray(firstBatch?.results) ? firstBatch.results : [];
}

/**
 * @param {{
 *   databaseName?: string;
 *   config?: string;
 *   remote?: boolean;
 *   execWrangler?: (args: string[]) => { status: number | null; stdout: string; stderr: string };
 * }} [options]
 */
export function runRemoteSqliteMasterVerification(options = {}) {
  const configPath = options.config ?? "wrangler.toml";
  const isTestConfig = /(?:^|[\\/])wrangler\.test\.toml$/i.test(configPath);
  const databaseName =
    options.databaseName ?? (isTestConfig ? "aci-test-db" : "aci-core-db");
  if (isTestConfig && databaseName === "aci-core-db") {
    throw new Error(
      'Refusing to run test config verification against production database "aci-core-db".'
    );
  }
  if (!isTestConfig && databaseName === "aci-test-db") {
    throw new Error(
      'Refusing to run non-test Wrangler config verification against test database "aci-test-db".'
    );
  }
  const remote = options.remote ?? true;
  const includeExtended = Boolean(options.includeExtended);
  const includeMcp = Boolean(options.includeMcp);
  const execWrangler = options.execWrangler ?? defaultExecWrangler;
  const targetFlag = remote ? "--remote" : "--local";

  const schemaSql =
    "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type, name;";

  const schemaRes = execWrangler([
    "d1",
    "execute",
    databaseName,
    targetFlag,
    "--config",
    configPath,
    "--json",
    "--command",
    schemaSql,
  ]);

  if (schemaRes.status !== 0) {
    throw new Error(
      `Wrangler d1 execute (sqlite_master) failed (exit ${schemaRes.status}): ${(schemaRes.stderr || schemaRes.stdout || "").trim()}`
    );
  }

  const schemaRows = parseWranglerD1JsonRows(schemaRes.stdout);
  const hasMigrationsTable = schemaRows.some(
    (row) => row?.type === "table" && row?.name === "d1_migrations"
  );

  /** @type {MigrationHistoryRow[]} */
  let migrationRows = [];
  if (hasMigrationsTable) {
    const migrationsSql = "SELECT id, name, applied_at FROM d1_migrations ORDER BY id;";
    const migrationsRes = execWrangler([
      "d1",
      "execute",
      databaseName,
      targetFlag,
      "--config",
      configPath,
      "--json",
      "--command",
      migrationsSql,
    ]);
    if (migrationsRes.status !== 0) {
      throw new Error(
        `Wrangler d1 execute (d1_migrations) failed (exit ${migrationsRes.status}): ${(migrationsRes.stderr || migrationsRes.stdout || "").trim()}`
      );
    }
    migrationRows = parseWranglerD1JsonRows(migrationsRes.stdout);
  }

  const core = verifySqliteMasterRows(schemaRows, migrationRows);
  if (!includeExtended && !includeMcp) {
    return core;
  }
  const extended = includeExtended ? verifyExtendedSchemaRows(schemaRows, migrationRows) : null;
  const mcp = includeMcp ? verifyMcpSchemaRows(schemaRows, migrationRows) : null;
  return {
    ...core,
    passed:
      core.passed &&
      (extended ? extended.passed : true) &&
      (mcp ? mcp.passed : true),
    ...(extended ? { extended } : {}),
    ...(mcp ? { mcp } : {}),
  };
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  let explicitDb = false;
  const opts = {
    databaseName: "aci-core-db",
    config: "wrangler.toml",
    remote: true,
    json: false,
    includeExtended: false,
    includeMcp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--config" && argv[i + 1]) opts.config = argv[++i] ?? opts.config;
    else if (token === "--db" && argv[i + 1]) {
      opts.databaseName = argv[++i] ?? opts.databaseName;
      explicitDb = true;
    } else if (token === "--local") opts.remote = false;
    else if (token === "--remote") opts.remote = true;
    else if (token === "--json") opts.json = true;
    else if (token === "--include-extended") opts.includeExtended = true;
    else if (token === "--include-mcp") opts.includeMcp = true;
  }
  if (!explicitDb && /(?:^|[\\/])wrangler\.test\.toml$/i.test(opts.config)) {
    opts.databaseName = "aci-test-db";
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  try {
    const report = runRemoteSqliteMasterVerification(opts);
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `D1 schema & migration verification (${opts.databaseName}, remote=${opts.remote}, config=${opts.config}, extended=${opts.includeExtended})`
      );
      for (const item of report.objectResults) {
        console.log(`[${item.status}] ${item.category}: ${item.name}`);
      }
      console.log(
        `Core summary: tables=${report.presentTables.length}/${EXPECTED_ACI_TABLES.length}, indexes=${report.presentIndexes.length}/${EXPECTED_ACI_INDEXES.length}, migrations=${report.presentMigrations.length}/${EXPECTED_MIGRATIONS.length}`
      );
      if (report.missingTables.length > 0) {
        console.error(`Missing core tables: ${report.missingTables.join(", ")}`);
      }
      if (report.missingIndexes.length > 0) {
        console.error(`Missing core indexes: ${report.missingIndexes.join(", ")}`);
      }
      if (report.missingMigrations.length > 0) {
        console.error(`Missing core migrations: ${report.missingMigrations.join(", ")}`);
      }
      if ("extended" in report && report.extended) {
        const ext = report.extended;
        console.log(
          `Extended summary (0004–0011): tables=${ext.presentTables.length}/${EXPECTED_EXTENDED_TABLES.length}, indexes=${ext.presentIndexes.length}/${EXPECTED_EXTENDED_INDEXES.length}, migrations=${ext.presentMigrations.length}/${EXPECTED_EXTENDED_MIGRATIONS.length}`
        );
        if (ext.missingTables.length > 0) {
          console.error(`Missing extended tables: ${ext.missingTables.join(", ")}`);
        }
        if (ext.missingIndexes.length > 0) {
          console.error(`Missing extended indexes: ${ext.missingIndexes.join(", ")}`);
        }
        if (ext.missingMigrations.length > 0) {
          console.error(`Missing extended migrations: ${ext.missingMigrations.join(", ")}`);
        }
      }
      if ("mcp" in report && report.mcp) {
        const mcp = report.mcp;
        console.log(
          `Latest/MCP + memory dedup summary (0012–0015): tables=${mcp.presentTables.length}/${EXPECTED_MCP_TABLES.length}, indexes=${mcp.presentIndexes.length}/${EXPECTED_MCP_INDEXES.length}, migrations=${mcp.presentMigrations.length}/${EXPECTED_MCP_MIGRATIONS.length}`
        );
        if (mcp.missingTables.length > 0) {
          console.error(`Missing 0012–0015 tables: ${mcp.missingTables.join(", ")}`);
        }
        if (mcp.missingIndexes.length > 0) {
          console.error(`Missing 0012–0015 indexes: ${mcp.missingIndexes.join(", ")}`);
        }
        if (mcp.missingMigrations.length > 0) {
          console.error(`Missing 0012–0015 migrations: ${mcp.missingMigrations.join(", ")}`);
        }
      }
    }
    if (!report.passed) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
