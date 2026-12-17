import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { EXPECTED_TEST_WORKER_URL, TEST_D1_DATABASE_ID, TEST_D1_DATABASE_NAME, TEST_WORKER_NAME, validateTestConfig, } from "./validate-test-config.mjs";
import { runRemoteSqliteMasterVerification } from "./verify-d1-schema.mjs";
import { verifyDeployment } from "./verify-deployment.mjs";
/**
 * @typedef {{
 *   config: string;
 *   db: string;
 *   url: string;
 *   strict: boolean;
 *   requireR2?: boolean;
 *   migrate: boolean;
 *   dryRun: boolean;
 *   rollbackOnFail: boolean;
 *   retries: number;
 *   retryDelayMs: number;
 * }} TestDeployOptions
 */
/**
 * Parses CLI flags for isolated test Worker deployment.
 * Never falls back to production config, production D1 database, or production URL.
 *
 * @param {string[]} argv
 * @returns {TestDeployOptions}
 */
export function parseTestDeployArgs(argv) {
    const opts = {
        config: "wrangler.test.toml",
        db: "",
        url: process.env.ACI_TEST_WORKER_URL ?? EXPECTED_TEST_WORKER_URL,
        strict: true,
        migrate: false,
        dryRun: false,
        rollbackOnFail: true,
        retries: 4,
        retryDelayMs: 3000,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--config" && argv[i + 1]) {
            opts.config = argv[++i] ?? "";
        }
        else if (arg === "--db" && argv[i + 1]) {
            opts.db = argv[++i] ?? "";
        }
        else if (arg === "--url" && argv[i + 1]) {
            opts.url = argv[++i] ?? "";
        }
        else if (arg === "--strict") {
            opts.strict = true;
        }
        else if (arg === "--require-r2") {
            opts.requireR2 = true;
        }
        else if (arg === "--no-require-r2") {
            opts.requireR2 = false;
        }
        else if (arg === "--allow-degraded") {
            opts.strict = false;
        }
        else if (arg === "--migrate") {
            opts.migrate = true;
        }
        else if (arg === "--dry-run") {
            opts.dryRun = true;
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
 * Isolated test deployment pipeline for Worker "aci-test":
 * 1. Validate wrangler.test.toml, test Worker name, test D1 ID, test URL, and absence of production bindings.
 * 2. If --dry-run, run only `wrangler deploy --config <test-config> --dry-run` (zero remote mutations).
 * 3. Otherwise require confirmed test database name ("aci-test-db"), optionally apply remote migrations FIRST,
 *    verify complete 0001+0002+0003 schema via verify-d1-schema, deploy ONLY aci-test, and run live checks.
 *
 * @param {TestDeployOptions} opts
 * @param {{
 *   validateConfig?: typeof validateTestConfig;
 *   runWrangler?: (args: string[], capture?: boolean) => { status: number | null; stdout: string; stderr: string };
 *   verifySchema?: (opts?: { databaseName?: string; config?: string; remote?: boolean }) => ReturnType<typeof runRemoteSqliteMasterVerification>;
 *   verifyLive?: (opts?: { baseUrl?: string; strict?: boolean; requireR2?: boolean; retries?: number; retryDelayMs?: number }) => ReturnType<typeof verifyDeployment>;
 *   logger?: { log: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };
 *   expectedEntryPath?: string;
 * }} [deps]
 */
export async function deployTestAndVerify(opts, deps = {}) {
    const validateConfig = deps.validateConfig ?? validateTestConfig;
    const runWrangler = deps.runWrangler ?? defaultRunWrangler;
    const verifySchema = deps.verifySchema ?? runRemoteSqliteMasterVerification;
    const verifyLive = deps.verifyLive ?? verifyDeployment;
    const logger = deps.logger ?? console;
    const configCheck = validateConfig({
        configPath: opts.config,
        dbName: opts.db || undefined,
        targetUrl: opts.url,
        requireConfirmedDbName: !opts.dryRun,
        expectedEntryPath: deps.expectedEntryPath,
    });
    if (!configCheck.passed) {
        for (const err of configCheck.errors) {
            logger.error(`[SAFETY ABORT] ${err}`);
        }
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    if (opts.dryRun) {
        logger.log(`Running isolated Wrangler dry-run for ${opts.config}...`);
        const dryRes = runWrangler(["deploy", "--config", opts.config, "--dry-run"]);
        return {
            ok: dryRes.status === 0,
            exitCode: dryRes.status ?? 1,
            deployed: false,
            rolledBack: false,
        };
    }
    const confirmedDbName = configCheck.databaseName;
    const confirmedUrl = configCheck.normalizedUrl;
    if (confirmedDbName !== TEST_D1_DATABASE_NAME ||
        configCheck.databaseId !== TEST_D1_DATABASE_ID ||
        configCheck.workerName !== TEST_WORKER_NAME ||
        confirmedUrl !== EXPECTED_TEST_WORKER_URL) {
        logger.error(`[SAFETY ABORT] Isolated test target mismatch: expected worker=${TEST_WORKER_NAME}, db=${TEST_D1_DATABASE_NAME} (${TEST_D1_DATABASE_ID}), url=${EXPECTED_TEST_WORKER_URL}.`);
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    if (opts.migrate) {
        logger.log(`Applying remote D1 migrations (${confirmedDbName}) BEFORE aci-test deploy...`);
        const migrateRes = runWrangler([
            "d1",
            "migrations",
            "apply",
            confirmedDbName,
            "--remote",
            "--config",
            opts.config,
        ]);
        if (migrateRes.status !== 0) {
            logger.error("Remote test D1 migration failed. Aborting aci-test deployment.");
            return { ok: false, exitCode: migrateRes.status ?? 1, deployed: false, rolledBack: false };
        }
    }
    logger.log(`Verifying remote test D1 schema (${confirmedDbName}) BEFORE aci-test deploy...`);
    let schemaReport;
    try {
        schemaReport = verifySchema({
            databaseName: confirmedDbName,
            config: opts.config,
            remote: true,
        });
    }
    catch (err) {
        logger.error(`Remote test D1 verification failed: ${err instanceof Error ? err.message : String(err)}. Aborting deploy.`);
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    if (!schemaReport.passed) {
        logger.error(`Remote test D1 schema incomplete; aborting deploy. missingTables=${schemaReport.missingTables.join(",")}, missingIndexes=${schemaReport.missingIndexes.join(",")}, missingMigrations=${schemaReport.missingMigrations.join(",")}`);
        return { ok: false, exitCode: 1, deployed: false, rolledBack: false };
    }
    const previousVersionId = opts.rollbackOnFail
        ? getCurrentLiveVersionId(runWrangler, opts.config)
        : null;
    logger.log(`Deploying isolated test Worker aci-test via ${opts.config}...`);
    const deployRes = runWrangler(["deploy", "--config", opts.config]);
    if (deployRes.status !== 0) {
        logger.error("Wrangler deploy for aci-test failed.");
        return { ok: false, exitCode: deployRes.status ?? 1, deployed: false, rolledBack: false };
    }
    const report = await verifyLive({
        baseUrl: confirmedUrl,
        strict: opts.strict,
        requireR2: opts.requireR2 ?? configCheck.r2Configured === true,
        retries: opts.retries,
        retryDelayMs: opts.retryDelayMs,
    });
    for (const item of report.results) {
        logger.log(`[${item.status}] ${item.name}: ${item.detail}`);
    }
    if (!report.passed) {
        logger.error("Post-deployment verification for aci-test FAILED.");
        let rolledBack = false;
        if (opts.rollbackOnFail && previousVersionId) {
            const rollbackRes = runWrangler([
                "rollback",
                previousVersionId,
                "--config",
                opts.config,
                "--yes",
                "--message",
                "Automated rollback of aci-test after failed post-deployment verification",
            ]);
            rolledBack = rollbackRes.status === 0;
        }
        return { ok: false, exitCode: 1, deployed: true, rolledBack };
    }
    logger.log("Isolated aci-test deployment and post-deployment verification PASSED.");
    return { ok: true, exitCode: 0, deployed: true, rolledBack: false };
}
async function main() {
    const opts = parseTestDeployArgs(process.argv.slice(2));
    const result = await deployTestAndVerify(opts);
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
//# sourceMappingURL=deploy-test-and-verify.mjs.map