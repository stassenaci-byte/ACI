import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
export const TEST_WORKER_NAME = "aci-test";
export const TEST_D1_DATABASE_NAME = "aci-test-db";
export const TEST_D1_DATABASE_ID = "4a51965d-eae0-4413-b360-a07f778849f9";
export const EXPECTED_TEST_OAUTH_REDIRECT_URI = "https://aci-test.stassenaci.workers.dev/v1/drive/oauth/callback";
export const EXPECTED_TEST_WORKER_URL = "https://aci-test.stassenaci.workers.dev";
export const UNCONFIRMED_DB_NAME_PLACEHOLDER = "CONFIRM_TEST_D1_DATABASE_NAME";
export const TEST_R2_BUCKETS = {
    ORIGINAL_FILES: "aci-test-original-files",
    DERIVED_FILES: "aci-test-derived-files",
    CREATIONS_BUCKET: "aci-test-creations",
};
export const FORBIDDEN_PRODUCTION_IDENTIFIERS = [
    "aci-core-db",
    "7a4cdb16-fc7b-42cf-b7a9-f904aaf4a34c",
    "https://aci.stassenaci.workers.dev",
    "aci.stassenaci.workers.dev",
    "aci-original-files",
    "aci-derived-files",
    "aci-creations",
];
const FORBIDDEN_EMBEDDED_SECRETS = [
    "TOKEN_ENCRYPTION_KEY",
    "GOOGLE_OAUTH_CLIENT_ID",
    "GOOGLE_OAUTH_CLIENT_SECRET",
    "ACI_BOOTSTRAP_SECRET",
    "GEMINI_API_KEY",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
];
/**
 * Checks whether a D1 database name is an unconfirmed placeholder rather than a real DB name.
 *
 * @param {string | null | undefined} value
 * @returns {boolean}
 */
export function isPlaceholderDbName(value) {
    if (!value || typeof value !== "string")
        return true;
    const trimmed = value.trim();
    if (trimmed.length === 0)
        return true;
    return (trimmed === UNCONFIRMED_DB_NAME_PLACEHOLDER ||
        /^CONFIRM_/i.test(trimmed) ||
        /^REPLACE_/i.test(trimmed) ||
        /^TODO_/i.test(trimmed) ||
        /^<.*>$/.test(trimmed));
}
/**
 * Strips inline TOML comments outside quoted strings and parses a quoted string literal.
 *
 * @param {string} rawLine
 * @returns {string}
 */
function stripTomlComment(rawLine) {
    let inDoubleQuote = false;
    let inSingleQuote = false;
    let escaped = false;
    for (let i = 0; i < rawLine.length; i++) {
        const ch = rawLine[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === "\\" && inDoubleQuote) {
            escaped = true;
            continue;
        }
        if (ch === '"' && !inSingleQuote) {
            inDoubleQuote = !inDoubleQuote;
        }
        else if (ch === "'" && !inDoubleQuote) {
            inSingleQuote = !inSingleQuote;
        }
        else if (ch === "#" && !inDoubleQuote && !inSingleQuote) {
            return rawLine.slice(0, i);
        }
    }
    return rawLine;
}
/**
 * @param {string} rawValue
 * @returns {string | boolean | number}
 */
function parseTomlValue(rawValue) {
    const trimmed = rawValue.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)) {
        return trimmed.slice(1, -1);
    }
    if (trimmed === "true")
        return true;
    if (trimmed === "false")
        return false;
    if (/^-?\d+(\.\d+)?$/.test(trimmed))
        return Number(trimmed);
    return trimmed;
}
/**
 * Lightweight, Node 20-compatible TOML parser covering Wrangler worker configs.
 *
 * @param {string} tomlText
 */
export function parseWranglerTestToml(tomlText) {
    /** @type {Record<string, unknown>} */
    const top = {};
    /** @type {Record<string, unknown>} */
    const vars = {};
    /** @type {Array<Record<string, unknown>>} */
    const d1Databases = [];
    /** @type {Array<Record<string, unknown>>} */
    const r2Buckets = [];
    /** @type {string[]} */
    const sections = [];
    /** @type {"top" | "vars" | "d1" | "r2" | "other"} */
    let currentSectionType = "top";
    /** @type {Record<string, unknown>} */
    let currentTarget = top;
    for (const rawLine of tomlText.split(/\r?\n/)) {
        const cleaned = stripTomlComment(rawLine).trim();
        if (!cleaned)
            continue;
        if (cleaned.startsWith("[[") && cleaned.endsWith("]]")) {
            const name = cleaned.slice(2, -2).trim();
            sections.push(`[[${name}]]`);
            if (name === "d1_databases") {
                /** @type {Record<string, unknown>} */
                const entry = {};
                d1Databases.push(entry);
                currentSectionType = "d1";
                currentTarget = entry;
            }
            else if (name === "r2_buckets") {
                /** @type {Record<string, unknown>} */
                const entry = {};
                r2Buckets.push(entry);
                currentSectionType = "r2";
                currentTarget = entry;
            }
            else {
                currentSectionType = "other";
                currentTarget = {};
            }
            continue;
        }
        if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
            const name = cleaned.slice(1, -1).trim();
            sections.push(`[${name}]`);
            if (name === "vars") {
                currentSectionType = "vars";
                currentTarget = vars;
            }
            else {
                currentSectionType = "other";
                currentTarget = {};
            }
            continue;
        }
        const eqIdx = cleaned.indexOf("=");
        if (eqIdx > 0) {
            const key = cleaned.slice(0, eqIdx).trim();
            const value = parseTomlValue(cleaned.slice(eqIdx + 1));
            if (currentSectionType !== "other") {
                currentTarget[key] = value;
            }
        }
    }
    return {
        top,
        vars,
        d1Databases,
        r2Buckets,
        sections,
    };
}
/**
 * Validates that a target URL is safe for test deployment/verification and cannot hit production.
 *
 * @param {string | null | undefined} targetUrl
 * @param {string[]} errors
 * @returns {string | null}
 */
export function validateTestTargetUrl(targetUrl, errors) {
    if (!targetUrl || typeof targetUrl !== "string" || targetUrl.trim().length === 0) {
        errors.push("Missing test Worker URL (--url). Never fall back to production.");
        return null;
    }
    let parsed;
    try {
        parsed = new URL(targetUrl.trim());
    }
    catch {
        errors.push(`Invalid test Worker URL "${targetUrl}".`);
        return null;
    }
    if (parsed.protocol !== "https:") {
        errors.push(`Test Worker URL must use https:// (got "${targetUrl}").`);
    }
    const host = parsed.hostname.toLowerCase();
    if (host === "aci.stassenaci.workers.dev" || host.startsWith("aci.")) {
        errors.push(`Production URL/hostname is forbidden for test deployment ("${targetUrl}").`);
    }
    if (host !== "aci-test.stassenaci.workers.dev") {
        errors.push(`Test Worker URL must target https://aci-test.stassenaci.workers.dev (got "${targetUrl}").`);
    }
    return parsed.origin;
}
/**
 * Fail-closed validation of the isolated test Wrangler configuration and target parameters.
 *
 * @param {{
 *   configPath: string;
 *   dbName?: string | null;
 *   targetUrl?: string | null;
 *   requireConfirmedDbName?: boolean;
 *   expectedEntryPath?: string;
 * }} options
 */
export function validateTestConfig(options) {
    /** @type {string[]} */
    const errors = [];
    /** @type {string[]} */
    const warnings = [];
    const resolvedConfig = resolve(options.configPath);
    const configFileName = basename(resolvedConfig);
    if (configFileName === "wrangler.toml" ||
        configFileName === "wrangler.storage.toml") {
        errors.push(`Refusing to use production Wrangler config "${configFileName}". Use wrangler.test.toml.`);
    }
    if (!existsSync(resolvedConfig)) {
        errors.push(`Test Wrangler config not found: ${resolvedConfig}`);
        return {
            passed: false,
            errors,
            warnings,
            configPath: resolvedConfig,
            workerName: null,
            databaseId: null,
            databaseName: null,
            normalizedUrl: null,
            dbNameConfirmed: false,
            r2Configured: false,
            r2Buckets: {},
        };
    }
    const rawText = readFileSync(resolvedConfig, "utf8");
    const parsed = parseWranglerTestToml(rawText);
    for (const forbidden of FORBIDDEN_PRODUCTION_IDENTIFIERS) {
        if (rawText.includes(forbidden)) {
            errors.push(`Forbidden production identifier "${forbidden}" detected in ${configFileName}.`);
        }
    }
    for (const secretKey of FORBIDDEN_EMBEDDED_SECRETS) {
        if (new RegExp(`^\\s*${secretKey}\\s*=`, "m").test(rawText)) {
            errors.push(`Embedded secret "${secretKey}" must not be defined in ${configFileName}.`);
        }
    }
    for (const sec of parsed.sections) {
        if (/^\[env\b/i.test(sec) || /^\[\[env\b/i.test(sec)) {
            errors.push(`Environment override section ${sec} is disallowed in isolated ${configFileName}.`);
        }
    }
    const workerName = typeof parsed.top.name === "string" ? parsed.top.name.trim() : "";
    if (workerName !== TEST_WORKER_NAME) {
        errors.push(`Worker name must be "${TEST_WORKER_NAME}" (got "${workerName || "<missing>"}").`);
    }
    const mainRel = typeof parsed.top.main === "string" ? parsed.top.main.trim() : "";
    if (!mainRel) {
        errors.push(`Missing "main" entry point in ${configFileName}.`);
    }
    else {
        const resolvedEntry = resolve(dirname(resolvedConfig), mainRel);
        const expectedEntry = options.expectedEntryPath
            ? resolve(options.expectedEntryPath)
            : resolve(dirname(resolvedConfig), "src/index.ts");
        if (resolvedEntry !== expectedEntry || !existsSync(resolvedEntry)) {
            errors.push(`Worker entry point "${mainRel}" must resolve to existing backend/src/index.ts (resolved "${resolvedEntry}").`);
        }
    }
    const envName = typeof parsed.vars.ACI_ENVIRONMENT === "string" ? parsed.vars.ACI_ENVIRONMENT.trim() : "";
    if (envName !== "test") {
        errors.push(`ACI_ENVIRONMENT must be "test" (got "${envName || "<missing>"}").`);
    }
    const version = typeof parsed.vars.ACI_VERSION === "string" ? parsed.vars.ACI_VERSION.trim() : "";
    if (!version) {
        errors.push("ACI_VERSION must be configured in [vars].");
    }
    const redirectUri = typeof parsed.vars.GOOGLE_OAUTH_REDIRECT_URI === "string"
        ? parsed.vars.GOOGLE_OAUTH_REDIRECT_URI.trim()
        : "";
    if (redirectUri !== EXPECTED_TEST_OAUTH_REDIRECT_URI) {
        errors.push(`GOOGLE_OAUTH_REDIRECT_URI must be "${EXPECTED_TEST_OAUTH_REDIRECT_URI}" (got "${redirectUri || "<missing>"}").`);
    }
    /** @type {Record<string, string>} */
    const validatedR2Buckets = {};
    const expectedR2Entries = Object.entries(TEST_R2_BUCKETS);
    if (parsed.r2Buckets.length === 0) {
        warnings.push(`Optional R2 bindings are disabled in ${configFileName}; Worker will deploy in D1 + Drive mode without R2.`);
    }
    else {
        if (parsed.r2Buckets.length !== expectedR2Entries.length) {
            errors.push(`When R2 is enabled in ${configFileName}, expected all ${expectedR2Entries.length} isolated [[r2_buckets]] bindings (ORIGINAL_FILES, DERIVED_FILES, CREATIONS_BUCKET), found ${parsed.r2Buckets.length}.`);
        }
        for (const r2Entry of parsed.r2Buckets) {
            const binding = typeof r2Entry.binding === "string" ? r2Entry.binding.trim() : "";
            const bucketName = typeof r2Entry.bucket_name === "string" ? r2Entry.bucket_name.trim() : "";
            const expectedBucket = TEST_R2_BUCKETS[ /** @type {keyof typeof TEST_R2_BUCKETS} */(binding)];
            if (!expectedBucket) {
                errors.push(`Unexpected R2 binding "${binding || "<missing>"}" in ${configFileName}. Allowed bindings: ${Object.keys(TEST_R2_BUCKETS).join(", ")}.`);
                continue;
            }
            if (validatedR2Buckets[binding]) {
                errors.push(`Duplicate R2 binding "${binding}" in ${configFileName}.`);
                continue;
            }
            if (bucketName !== expectedBucket) {
                errors.push(`Test R2 bucket for binding "${binding}" must be "${expectedBucket}" (got "${bucketName || "<missing>"}").`);
                continue;
            }
            validatedR2Buckets[binding] = bucketName;
        }
        for (const [binding, expectedBucket] of expectedR2Entries) {
            if (!validatedR2Buckets[binding]) {
                errors.push(`Missing required isolated R2 binding "${binding}" -> "${expectedBucket}" in ${configFileName}.`);
            }
        }
    }
    if (parsed.d1Databases.length !== 1) {
        errors.push(`Expected exactly one [[d1_databases]] binding in ${configFileName}, found ${parsed.d1Databases.length}.`);
    }
    const d1 = parsed.d1Databases[0] ?? {};
    const d1Binding = typeof d1.binding === "string" ? d1.binding.trim() : "";
    const d1Id = typeof d1.database_id === "string" ? d1.database_id.trim() : "";
    const configDbName = typeof d1.database_name === "string" ? d1.database_name.trim() : "";
    const migrationsDir = typeof d1.migrations_dir === "string" ? d1.migrations_dir.trim() : "";
    if (d1Binding !== "DB") {
        errors.push(`D1 binding must be "DB" (got "${d1Binding || "<missing>"}").`);
    }
    if (d1Id !== TEST_D1_DATABASE_ID) {
        errors.push(`D1 database_id must be "${TEST_D1_DATABASE_ID}" (got "${d1Id || "<missing>"}").`);
    }
    if (!migrationsDir) {
        errors.push(`D1 migrations_dir must be set in ${configFileName}.`);
    }
    else {
        const resolvedMigrationsDir = resolve(dirname(resolvedConfig), migrationsDir);
        if (!existsSync(resolvedMigrationsDir)) {
            errors.push(`D1 migrations_dir does not exist: ${resolvedMigrationsDir}`);
        }
    }
    const effectiveDbName = typeof options.dbName === "string" && options.dbName.trim().length > 0
        ? options.dbName.trim()
        : configDbName;
    if (options.dbName && configDbName && !isPlaceholderDbName(configDbName) && options.dbName.trim() !== configDbName) {
        errors.push(`CLI --db "${options.dbName.trim()}" does not match wrangler.test.toml database_name "${configDbName}".`);
    }
    if (effectiveDbName === "aci-core-db") {
        errors.push('Production D1 database name "aci-core-db" is strictly forbidden in test deployment.');
    }
    const dbNameConfirmed = !isPlaceholderDbName(effectiveDbName);
    if (!dbNameConfirmed) {
        if (options.requireConfirmedDbName) {
            errors.push(`Test D1 database_name for ID ${TEST_D1_DATABASE_ID} is not confirmed yet (currently "${effectiveDbName || "<empty>"}"). Confirm the exact name ("${TEST_D1_DATABASE_NAME}") before remote operations.`);
        }
        else {
            warnings.push(`Pending Cloudflare Dashboard confirmation: exact D1 database_name for ID ${TEST_D1_DATABASE_ID} (currently "${effectiveDbName}").`);
        }
    }
    else if (effectiveDbName !== TEST_D1_DATABASE_NAME) {
        errors.push(`Test D1 database_name must be "${TEST_D1_DATABASE_NAME}" for ID ${TEST_D1_DATABASE_ID} (got "${effectiveDbName}").`);
    }
    const normalizedUrl = options.targetUrl !== undefined
        ? validateTestTargetUrl(options.targetUrl, errors)
        : EXPECTED_TEST_WORKER_URL;
    return {
        passed: errors.length === 0,
        errors,
        warnings,
        configPath: resolvedConfig,
        workerName: workerName || null,
        databaseId: d1Id || null,
        databaseName: effectiveDbName || null,
        normalizedUrl,
        dbNameConfirmed,
        r2Configured: Object.keys(validatedR2Buckets).length === expectedR2Entries.length,
        r2Buckets: validatedR2Buckets,
    };
}
/**
 * @param {string[]} argv
 */
function parseCliArgs(argv) {
    const opts = {
        configPath: "wrangler.test.toml",
        /** @type {string | undefined} */
        dbName: undefined,
        targetUrl: EXPECTED_TEST_WORKER_URL,
        requireConfirmedDbName: false,
        json: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--config" && argv[i + 1])
            opts.configPath = argv[++i] ?? opts.configPath;
        else if (arg === "--db" && argv[i + 1])
            opts.dbName = argv[++i];
        else if (arg === "--url" && argv[i + 1])
            opts.targetUrl = argv[++i] ?? opts.targetUrl;
        else if (arg === "--strict-db-name")
            opts.requireConfirmedDbName = true;
        else if (arg === "--json")
            opts.json = true;
    }
    return opts;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = validateTestConfig(opts);
    if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
    }
    else {
        console.log(`Test Config Validation (${result.configPath}): worker=${result.workerName}, d1_id=${result.databaseId}, db_name=${result.databaseName}, url=${result.normalizedUrl}`);
        for (const w of result.warnings) {
            console.warn(`[WARN] ${w}`);
        }
        for (const e of result.errors) {
            console.error(`[FAIL] ${e}`);
        }
        if (result.passed) {
            console.log("[PASS] Isolated test configuration passed all safety checks.");
        }
    }
    if (!result.passed) {
        process.exitCode = 1;
    }
}
//# sourceMappingURL=validate-test-config.mjs.map