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
        if (!row || typeof row.name !== "string")
            continue;
        if (row.type === "table")
            tables.add(row.name);
        else if (row.type === "index")
            indexes.add(row.name);
    }
    for (const row of migrationRows) {
        if (!row || typeof row.name !== "string")
            continue;
        const trimmed = row.name.trim();
        if (trimmed.length > 0)
            migrations.add(trimmed);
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
        if (!row || typeof row.name !== "string")
            continue;
        if (row.type === "table") {
            tables.add(row.name);
        }
        else if (row.type === "index") {
            indexes.add(row.name);
        }
    }
    for (const row of migrationRows) {
        if (!row || typeof row.name !== "string")
            continue;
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
        passed: missingTables.length === 0 &&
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
    const databaseName = options.databaseName ?? (isTestConfig ? "aci-test-db" : "aci-core-db");
    if (isTestConfig && databaseName === "aci-core-db") {
        throw new Error('Refusing to run test config verification against production database "aci-core-db".');
    }
    if (!isTestConfig && databaseName === "aci-test-db") {
        throw new Error('Refusing to run non-test Wrangler config verification against test database "aci-test-db".');
    }
    const remote = options.remote ?? true;
    const execWrangler = options.execWrangler ?? defaultExecWrangler;
    const targetFlag = remote ? "--remote" : "--local";
    const schemaSql = "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type, name;";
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
        throw new Error(`Wrangler d1 execute (sqlite_master) failed (exit ${schemaRes.status}): ${(schemaRes.stderr || schemaRes.stdout || "").trim()}`);
    }
    const schemaRows = parseWranglerD1JsonRows(schemaRes.stdout);
    const hasMigrationsTable = schemaRows.some((row) => row?.type === "table" && row?.name === "d1_migrations");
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
            throw new Error(`Wrangler d1 execute (d1_migrations) failed (exit ${migrationsRes.status}): ${(migrationsRes.stderr || migrationsRes.stdout || "").trim()}`);
        }
        migrationRows = parseWranglerD1JsonRows(migrationsRes.stdout);
    }
    return verifySqliteMasterRows(schemaRows, migrationRows);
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
    };
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token === "--config" && argv[i + 1])
            opts.config = argv[++i] ?? opts.config;
        else if (token === "--db" && argv[i + 1]) {
            opts.databaseName = argv[++i] ?? opts.databaseName;
            explicitDb = true;
        }
        else if (token === "--local")
            opts.remote = false;
        else if (token === "--remote")
            opts.remote = true;
        else if (token === "--json")
            opts.json = true;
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
        }
        else {
            console.log(`D1 schema & migration verification (${opts.databaseName}, remote=${opts.remote}, config=${opts.config})`);
            for (const item of report.objectResults) {
                console.log(`[${item.status}] ${item.category}: ${item.name}`);
            }
            console.log(`Summary: tables=${report.presentTables.length}/${EXPECTED_ACI_TABLES.length}, indexes=${report.presentIndexes.length}/${EXPECTED_ACI_INDEXES.length}, migrations=${report.presentMigrations.length}/${EXPECTED_MIGRATIONS.length}`);
            if (report.missingTables.length > 0) {
                console.error(`Missing tables: ${report.missingTables.join(", ")}`);
            }
            if (report.missingIndexes.length > 0) {
                console.error(`Missing indexes: ${report.missingIndexes.join(", ")}`);
            }
            if (report.missingMigrations.length > 0) {
                console.error(`Missing migrations: ${report.missingMigrations.join(", ")}`);
            }
        }
        if (!report.passed) {
            process.exitCode = 1;
        }
    }
    catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 1;
    }
}
//# sourceMappingURL=verify-d1-schema.mjs.map