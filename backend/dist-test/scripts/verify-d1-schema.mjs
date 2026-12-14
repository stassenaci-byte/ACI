import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
export const EXPECTED_ACI_TABLES = [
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
export const EXPECTED_ACI_INDEXES = [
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
export function verifySqliteMasterRows(rows) {
    const tables = new Set();
    const indexes = new Set();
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
    const missingTables = EXPECTED_ACI_TABLES.filter((t) => !tables.has(t));
    const missingIndexes = EXPECTED_ACI_INDEXES.filter((idx) => !indexes.has(idx));
    return {
        passed: missingTables.length === 0 && missingIndexes.length === 0,
        presentTables: EXPECTED_ACI_TABLES.filter((t) => tables.has(t)),
        missingTables,
        presentIndexes: EXPECTED_ACI_INDEXES.filter((idx) => indexes.has(idx)),
        missingIndexes,
        allUserTables: Array.from(tables).sort(),
        allExplicitIndexes: Array.from(indexes)
            .filter((name) => name.startsWith("idx_"))
            .sort(),
    };
}
export function runRemoteSqliteMasterVerification(options = {}) {
    const databaseName = options.databaseName ?? "aci-core-db";
    const configPath = options.config ?? "wrangler.toml";
    const remote = options.remote ?? true;
    const sql = "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type, name;";
    const args = [
        "wrangler",
        "d1",
        "execute",
        databaseName,
        remote ? "--remote" : "--local",
        "--config",
        configPath,
        "--json",
        "--command",
        sql,
    ];
    const res = spawnSync("npx", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    });
    if (res.status !== 0) {
        throw new Error(`Wrangler d1 execute failed (exit ${res.status}): ${(res.stderr || res.stdout || "").trim()}`);
    }
    const parsed = JSON.parse(res.stdout);
    const firstBatch = Array.isArray(parsed) ? parsed[0] : parsed;
    const rows = Array.isArray(firstBatch?.results) ? firstBatch.results : [];
    return verifySqliteMasterRows(rows);
}
function parseArgs(argv) {
    const opts = {
        databaseName: "aci-core-db",
        config: "wrangler.toml",
        remote: true,
    };
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token === "--config" && argv[i + 1])
            opts.config = argv[++i];
        else if (token === "--db" && argv[i + 1])
            opts.databaseName = argv[++i];
        else if (token === "--local")
            opts.remote = false;
        else if (token === "--remote")
            opts.remote = true;
    }
    return opts;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const opts = parseArgs(process.argv.slice(2));
    try {
        const report = runRemoteSqliteMasterVerification(opts);
        console.log(`D1 sqlite_master verification (${opts.databaseName}, remote=${opts.remote}, config=${opts.config})`);
        console.log(`ACI Tables: ${report.presentTables.length}/${EXPECTED_ACI_TABLES.length} present -> ${report.presentTables.join(", ")}`);
        console.log(`ACI Indexes: ${report.presentIndexes.length}/${EXPECTED_ACI_INDEXES.length} present -> ${report.presentIndexes.join(", ")}`);
        if (report.missingTables.length > 0) {
            console.error(`Missing tables: ${report.missingTables.join(", ")}`);
        }
        if (report.missingIndexes.length > 0) {
            console.error(`Missing indexes: ${report.missingIndexes.join(", ")}`);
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