import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { runRemoteSqliteMasterVerification } from "./verify-d1-schema.mjs";
import { verifyDeployment } from "./verify-deployment.mjs";
/**
 * @typedef {{
 *   config: string;
 *   url: string;
 *   strict: boolean;
 *   requireR2: boolean;
 *   migrate: boolean;
 *   rollbackOnFail: boolean;
 *   retries: number;
 *   retryDelayMs: number;
 * }} DeployOptions
 */
/**
 * @param {string[]} argv
 * @returns {DeployOptions}
 */
export function parseDeployArgs(argv) {
    const opts = {
        config: "wrangler.toml",
        url: process.env.ACI_WORKER_URL ?? "https://aci.stassenaci.workers.dev",
        strict: true,
        requireR2: false,
        migrate: false,
        rollbackOnFail: true,
        retries: 4,
        retryDelayMs: 3000,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--config" && argv[i + 1]) {
            opts.config = argv[++i] ?? opts.config;
        }
        else if (arg === "--storage") {
            opts.config = "wrangler.storage.toml";
            opts.requireR2 = true;
        }
        else if (arg === "--url" && argv[i + 1]) {
            opts.url = argv[++i] ?? opts.url;
        }
        else if (arg === "--strict") {
            opts.strict = true;
        }
        else if (arg === "--allow-degraded") {
            opts.strict = false;
        }
        else if (arg === "--require-r2") {
            opts.requireR2 = true;
        }
        else if (arg === "--optional-r2") {
            opts.requireR2 = false;
        }
        else if (arg === "--migrate") {
            opts.migrate = true;
        }
        else if (arg === "--no-rollback") {
            opts.rollbackOnFail = false;
        }
        else if (arg === "--retries" && argv[i + 1]) {
            opts.retries = Number(argv[++i]);
        }
    }
    return opts;
}
/**
 * @param {string[]} args
 * @param {boolean} [capture]
 * @returns {{ status: number | null; stdout: string; stderr: string }}
 */
function defaultRunWrangler(args, capture = false) {
    const result = spawnSync("npx", ["wrangler", ...args], {
        stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
        encoding: "utf8",
    });
    return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}
/**
 * @param {(args: string[], capture?: boolean) => { status: number | null; stdout: string; stderr: string }} runWrangler
 * @param {string} configPath
 * @returns {string | null}
 */
function getCurrentLiveVersionId(runWrangler, configPath) {
    const res = runWrangler(["deployments", "list", "--config", configPath, "--json"], true);
    if (res.status !== 0 || !res.stdout)
        return null;
    try {
        const parsed = JSON.parse(res.stdout);
        const list = Array.isArray(parsed) ? parsed : [];
        const latest = list[0];
        const versions = latest?.versions;
        if (Array.isArray(versions) && versions[0]?.version_id) {
            return String(versions[0].version_id);
        }
        if (latest?.id) {
            return String(latest.id);
        }
        return null;
    }
    catch {
        return null;
    }
}
/**
 * @param {(args: string[], capture?: boolean) => { status: number | null; stdout: string; stderr: string }} runWrangler
 * @param {DeployOptions} opts
 * @param {string | null} previousVersionId
 * @param {{ log: (m: string) => void; warn: (m: string) => void; error: (m: string) => void }} logger
 */
function rollbackIfConfigured(runWrangler, opts, previousVersionId, logger) {
    if (!opts.rollbackOnFail || !previousVersionId)
        return;
    logger.warn(`Attempting non-destructive Worker rollback to ${previousVersionId}...`);
    const rollbackRes = runWrangler([
        "rollback",
        previousVersionId,
        "--config",
        opts.config,
        "--yes",
        "--message",
        "Automated rollback after failed post-deployment verification",
    ]);
    if (rollbackRes.status === 0) {
        logger.warn("Rollback completed.");
    }
    else {
        logger.error("Automatic rollback failed; check Cloudflare dashboard deployments.");
    }
}
/**
 * Migration-safe, fail-closed deployment sequence:
 * 1. Apply remote D1 migrations FIRST (only when opts.migrate is true). Abort immediately on failure.
 * 2. Verify complete remote D1 schema & migration history BEFORE deploying. Abort immediately on failure.
 * 3. Deploy Worker ONLY after migration and schema verification succeed.
 * 4. Run post-deployment health checks and roll back Worker if verification fails.
 *
 * @param {DeployOptions} opts
 * @param {{
 *   runWrangler?: (args: string[], capture?: boolean) => { status: number | null; stdout: string; stderr: string };
 *   verifySchema?: typeof runRemoteSqliteMasterVerification;
 *   verifyLive?: typeof verifyDeployment;
 *   logger?: { log: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };
 * }} [deps]
 */
export async function deployAndVerify(opts, deps = {}) {
    const runWrangler = deps.runWrangler ?? defaultRunWrangler;
    const verifySchema = deps.verifySchema ?? runRemoteSqliteMasterVerification;
    const verifyLive = deps.verifyLive ?? verifyDeployment;
    const logger = deps.logger ?? console;
    // Step 1: Apply remote D1 migrations BEFORE deploying (when explicitly requested).
    if (opts.migrate) {
        logger.log("Applying remote D1 migrations (aci-core-db) before Worker deployment...");
        const migrateRes = runWrangler([
            "d1",
            "migrations",
            "apply",
            "aci-core-db",
            "--remote",
            "--config",
            opts.config,
        ]);
        if (migrateRes.status !== 0) {
            logger.error("Remote D1 migration failed. Aborting Worker deployment.");
            return { ok: false, exitCode: migrateRes.status ?? 1, deployed: false, rolledBack: false };
        }
    }
    // Step 2: Verify complete remote D1 schema and migration history BEFORE deploying.
    logger.log("Verifying remote D1 schema and migration history (aci-core-db) before Worker deployment...");
    let schemaReport;
    try {
        schemaReport = verifySchema({
            databaseName: "aci-core-db",
            config: opts.config,
            remote: true,
        });
    }
    catch (err) {
        logger.error(`Remote D1 verification failed: ${err instanceof Error ? err.message : String(err)}. Aborting Worker deployment.`);
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    if (!schemaReport.passed) {
        logger.error(`Remote D1 schema or migration history incomplete; aborting Worker deployment. missingTables=${schemaReport.missingTables.join(",")}, missingIndexes=${schemaReport.missingIndexes.join(",")}, missingMigrations=${schemaReport.missingMigrations.join(",")}`);
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    logger.log(`[VERIFIED] Remote D1 ready before deploy: ${schemaReport.presentTables.length} tables, ${schemaReport.presentIndexes.length} indexes, ${schemaReport.presentMigrations.length} migrations.`);
    // Step 3: Record previous live version and deploy Worker ONLY after D1 verification passed.
    const previousVersionId = opts.rollbackOnFail ? getCurrentLiveVersionId(runWrangler, opts.config) : null;
    if (previousVersionId) {
        logger.log(`Recorded previous live Worker version for safe recovery: ${previousVersionId}`);
    }
    logger.log(`Deploying Worker with config=${opts.config} (requireR2=${opts.requireR2})...`);
    const deployRes = runWrangler(["deploy", "--config", opts.config]);
    if (deployRes.status !== 0) {
        logger.error("Wrangler deploy failed.");
        return { ok: false, exitCode: deployRes.status ?? 1, deployed: false, rolledBack: false };
    }
    // Step 4: Post-deployment health and auth gate checks.
    const report = await verifyLive({
        baseUrl: opts.url,
        strict: opts.strict,
        requireR2: opts.requireR2,
        retries: opts.retries,
        retryDelayMs: opts.retryDelayMs,
    });
    logger.log(`\nACI Post-Deployment Verification -> ${report.baseUrl} (strict=${report.strict}, requireR2=${report.requireR2})`);
    for (const item of report.results) {
        logger.log(`[${item.status}] ${item.name}: ${item.detail}`);
    }
    if (!report.passed) {
        logger.error("\nPost-deployment verification FAILED.");
        rollbackIfConfigured(runWrangler, opts, previousVersionId, logger);
        if (opts.rollbackOnFail && previousVersionId) {
            logger.warn("Re-checking health endpoint after rollback...");
            await verifyLive({
                baseUrl: opts.url,
                strict: false,
                requireR2: false,
                retries: 2,
                retryDelayMs: 1500,
            });
        }
        return {
            ok: false,
            exitCode: 1,
            deployed: true,
            rolledBack: Boolean(opts.rollbackOnFail && previousVersionId),
        };
    }
    logger.log("\nDeployment and post-deployment verification PASSED.");
    return { ok: true, exitCode: 0, deployed: true, rolledBack: false };
}
async function main() {
    const opts = parseDeployArgs(process.argv.slice(2));
    const result = await deployAndVerify(opts);
    if (!result.ok) {
        process.exit(result.exitCode);
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
    });
}
//# sourceMappingURL=deploy-and-verify.mjs.map