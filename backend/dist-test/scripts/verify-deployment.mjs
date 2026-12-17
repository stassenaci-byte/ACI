import { pathToFileURL } from "node:url";
const DEFAULT_WORKER_URL = "https://aci.stassenaci.workers.dev";
const PROTECTED_ROUTES = [
    ["GET", "/v1/owner/session"],
    ["GET", "/v1/drive/slots"],
    ["POST", "/v1/drive/slots/1/oauth/start"],
    ["GET", "/v1/creations"],
    ["GET", "/v1/memory/summary"],
    ["GET", "/v1/files"],
    ["GET", "/v1/jobs"],
    ["POST", "/v1/chat/turns"],
    ["POST", "/v1/files/presign"],
];
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function safeReadJson(res) {
    const text = await res.text();
    try {
        return { ok: true, data: JSON.parse(text), raw: text };
    }
    catch {
        return { ok: false, data: null, raw: text };
    }
}
function record(results, status, name, detail) {
    results.push({ status, name, detail });
}
export async function verifyDeployment(options = {}) {
    const baseUrl = (options.baseUrl ?? process.env.ACI_WORKER_URL ?? DEFAULT_WORKER_URL).replace(/\/+$/, "");
    const strict = options.strict ?? true;
    const requireR2 = options.requireR2 ?? false;
    const expectedVersion = options.expectedVersion ?? null;
    const retries = Number.isFinite(options.retries) ? options.retries : 3;
    const retryDelayMs = Number.isFinite(options.retryDelayMs) ? options.retryDelayMs : 2000;
    const bearerToken = options.bearerToken ?? process.env.ACI_BEARER_TOKEN ?? null;
    const fetchImpl = options.fetchImpl ?? fetch;
    const results = [];
    // 1. Root discovery endpoint (with retry for edge propagation after deploy)
    let rootRes = null;
    let rootParsed = null;
    for (let attempt = 1; attempt <= Math.max(1, retries); attempt++) {
        try {
            rootRes = await fetchImpl(`${baseUrl}/`, { method: "GET" });
            rootParsed = await safeReadJson(rootRes);
            if (rootRes.status === 200 && rootParsed.ok)
                break;
        }
        catch (err) {
            if (attempt === retries) {
                record(results, "FAILED", "Root discovery GET /", err instanceof Error ? err.message : String(err));
                return { baseUrl, strict, passed: false, results };
            }
        }
        if (attempt < retries)
            await sleep(retryDelayMs);
    }
    if (rootRes &&
        rootRes.status === 200 &&
        rootParsed?.ok &&
        rootParsed.data?.service === "aci" &&
        rootParsed.data?.health_endpoint === "/v1/health") {
        const versionNote = rootParsed.data.version ?? "unknown";
        if (expectedVersion && versionNote !== expectedVersion) {
            record(results, "FAILED", "Deployed Worker version", `Expected version "${expectedVersion}" but live Worker reported "${versionNote}".`);
        }
        else {
            record(results, "VERIFIED", "Root discovery GET /", `HTTP 200, service="aci", version="${versionNote}"`);
        }
    }
    else {
        record(results, "FAILED", "Root discovery GET /", `Expected HTTP 200 JSON from ACI Worker at ${baseUrl}, got HTTP ${rootRes?.status ?? "error"}: ${rootParsed?.raw?.slice(0, 140) ?? ""}`);
    }
    // 2. GET /v1/health + security headers + D1/R2/Secrets inspection
    let d1Ready = false;
    let r2Ready = false;
    let healthRes = null;
    let healthParsed = null;
    try {
        healthRes = await fetchImpl(`${baseUrl}/v1/health`, { method: "GET" });
        healthParsed = await safeReadJson(healthRes);
    }
    catch (err) {
        record(results, "FAILED", "Health endpoint GET /v1/health", err instanceof Error ? err.message : String(err));
    }
    if (healthRes && healthParsed?.ok && healthParsed.data) {
        const body = healthParsed.data;
        const xcto = healthRes.headers.get("x-content-type-options");
        const xfo = healthRes.headers.get("x-frame-options");
        const cacheCtrl = healthRes.headers.get("cache-control");
        if (xcto === "nosniff" && xfo === "DENY" && cacheCtrl === "no-store") {
            record(results, "VERIFIED", "Security headers on /v1/health", "nosniff, DENY, no-store present");
        }
        else {
            record(results, "FAILED", "Security headers on /v1/health", `Unexpected headers: x-content-type-options=${xcto}, x-frame-options=${xfo}, cache-control=${cacheCtrl}`);
        }
        const rawText = healthParsed.raw;
        const hasSecretLeak = /"(TOKEN_ENCRYPTION_KEY|GOOGLE_OAUTH_CLIENT_SECRET|ACI_BOOTSTRAP_SECRET|GEMINI_API_KEY|refresh_token|access_token)"\s*:/i.test(rawText);
        if (!hasSecretLeak) {
            record(results, "VERIFIED", "No secret leakage in /v1/health", "No secret keys or token values exposed");
        }
        else {
            record(results, "FAILED", "No secret leakage in /v1/health", "Unexpected sensitive field present in payload");
        }
        d1Ready = body.d1_ready === true;
        r2Ready = body.r2_ready === true;
        const r2Configured = body.checks?.r2?.configured === true || r2Ready;
        const tableCount = Number(body.checks?.d1?.table_count ?? 0);
        if (healthRes.status === 200 &&
            body.status === "ok" &&
            d1Ready &&
            (!requireR2 || r2Ready) &&
            (!r2Configured || r2Ready)) {
            record(results, "VERIFIED", "Health endpoint GET /v1/health", `HTTP 200 ok (version=${body.version}, environment=${body.environment}, r2_configured=${r2Configured})`);
        }
        else if (!strict && healthRes.status === 503 && body.status === "degraded") {
            record(results, "VERIFIED", "Health endpoint GET /v1/health (degraded mode allowed)", `HTTP 503 degraded reported honestly (d1_ready=${d1Ready}, r2_ready=${r2Ready})`);
        }
        else {
            record(results, "FAILED", "Health endpoint GET /v1/health", `HTTP ${healthRes.status} status="${body.status}" (d1_ready=${d1Ready}, r2_ready=${r2Ready}, r2_configured=${r2Configured})`);
        }
        // D1 check (mandatory)
        if (d1Ready && tableCount >= 12) {
            record(results, "VERIFIED", "D1 connection & schema", `Ready with ${tableCount} tables`);
        }
        else if (d1Ready) {
            record(results, "FAILED", "D1 connection & schema", `D1 connected but expected >= 12 schema tables from 0001_initial_schema.sql, found ${tableCount}`);
        }
        else {
            record(results, strict ? "FAILED" : "NOT TESTED", "D1 connection & schema", body.checks?.d1?.error ?? "D1 database binding (DB) is not ready");
        }
        // R2 checks (3 buckets — optional unless --require-r2 or R2 bindings are attached)
        const buckets = body.checks?.r2?.buckets ?? {};
        const isTestEnv = body.environment === "test";
        const bucketEntries = [
            [
                `ORIGINAL_FILES (${isTestEnv ? "aci-test-original-files" : "aci-original-files"})`,
                buckets.originalFiles === true,
            ],
            [
                `DERIVED_FILES (${isTestEnv ? "aci-test-derived-files" : "aci-derived-files"})`,
                buckets.derivedFiles === true,
            ],
            [
                `CREATIONS_BUCKET (${isTestEnv ? "aci-test-creations" : "aci-creations"})`,
                buckets.creationsBucket === true,
            ],
        ];
        for (const [label, ok] of bucketEntries) {
            if (ok) {
                record(results, "VERIFIED", `R2 bucket ${label}`, "Bound and reachable via non-mutating head probe");
            }
            else if (!requireR2 && !r2Configured) {
                record(results, "NOT TESTED", `R2 bucket ${label}`, body.checks?.r2?.note ??
                    "Optional R2 storage is unconfigured (Google Drive is primary archive)");
            }
            else {
                record(results, strict || r2Configured ? "FAILED" : "NOT TESTED", `R2 bucket ${label}`, body.checks?.r2?.error ?? "Bucket binding not ready");
            }
        }
        // Secrets configuration flags
        const sec = body.checks?.secrets ?? {};
        const missingSecrets = [];
        if (!sec.token_encryption_configured)
            missingSecrets.push("TOKEN_ENCRYPTION_KEY");
        if (!sec.google_oauth_configured)
            missingSecrets.push("GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI");
        if (!sec.bootstrap_secret_configured)
            missingSecrets.push("ACI_BOOTSTRAP_SECRET");
        if (missingSecrets.length === 0) {
            record(results, "VERIFIED", "Cloudflare Worker secrets flags", "All required secret flags report configured");
        }
        else {
            record(results, strict ? "FAILED" : "NOT TESTED", "Cloudflare Worker secrets flags", `Missing configured secrets: ${missingSecrets.join(", ")}`);
        }
        if (sec.gemini_configured === true) {
            record(results, "VERIFIED", "Gemini secret flag (GEMINI_API_KEY)", `Configured (model=${body.checks?.ai?.model ?? "default"})`);
        }
        else {
            record(results, "NOT TESTED", "Gemini secret flag (GEMINI_API_KEY)", "GEMINI_API_KEY not reported configured in /v1/health");
        }
    }
    else if (healthRes) {
        record(results, "FAILED", "Health endpoint GET /v1/health", `Expected JSON from /v1/health, got HTTP ${healthRes.status}: ${healthParsed?.raw?.slice(0, 140) ?? ""}`);
    }
    // 3. Method not allowed & 404 routing checks
    try {
        const res405 = await fetchImpl(`${baseUrl}/v1/health`, { method: "POST" });
        const json405 = await safeReadJson(res405);
        if (res405.status === 405 && json405.data?.code === "METHOD_NOT_ALLOWED") {
            record(results, "VERIFIED", "Method enforcement POST /v1/health", "HTTP 405 METHOD_NOT_ALLOWED");
        }
        else {
            record(results, "FAILED", "Method enforcement POST /v1/health", `Expected 405, got HTTP ${res405.status}`);
        }
        const res404 = await fetchImpl(`${baseUrl}/v1/nonexistent-health-probe`, { method: "GET" });
        const json404 = await safeReadJson(res404);
        if (res404.status === 404 && json404.data?.code === "NOT_FOUND") {
            record(results, "VERIFIED", "Unknown route handling GET /v1/nonexistent-health-probe", "HTTP 404 NOT_FOUND");
        }
        else {
            record(results, "FAILED", "Unknown route handling", `Expected 404, got HTTP ${res404.status}`);
        }
    }
    catch (err) {
        record(results, "FAILED", "Negative routing checks", err instanceof Error ? err.message : String(err));
    }
    // 4. Protected routes & auth gate checks
    let authCheckedCount = 0;
    let guardedCount = 0;
    let routeFailures = [];
    for (const [method, path] of PROTECTED_ROUTES) {
        try {
            const res = await fetchImpl(`${baseUrl}${path}`, { method });
            const parsed = await safeReadJson(res);
            if (d1Ready) {
                if (res.status === 401) {
                    authCheckedCount++;
                }
                else {
                    routeFailures.push(`${method} ${path} -> HTTP ${res.status} (expected 401)`);
                }
            }
            else {
                if (!strict && res.status === 503 && parsed.data?.code === "D1_NOT_CONFIGURED") {
                    guardedCount++;
                }
                else {
                    routeFailures.push(`${method} ${path} -> HTTP ${res.status} (expected ${strict ? "401" : "503 D1_NOT_CONFIGURED"})`);
                }
            }
        }
        catch (err) {
            routeFailures.push(`${method} ${path} -> ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    if (routeFailures.length > 0) {
        record(results, "FAILED", "Protected API routes", routeFailures.join("; "));
    }
    else if (d1Ready) {
        record(results, "VERIFIED", "Protected API auth enforcement", `All ${authCheckedCount} routes returned HTTP 401`);
    }
    else {
        record(results, "VERIFIED", "Unbound-DB route guard", `All ${guardedCount} D1-backed routes safely returned HTTP 503 D1_NOT_CONFIGURED`);
        record(results, "NOT TESTED", "Authenticated API auth enforcement (401/200/501)", "Deferred until D1 binding (DB) is attached and schema is applied");
    }
    // 5. Optional authenticated probe when ACI_BEARER_TOKEN is provided
    if (bearerToken && d1Ready) {
        try {
            const headers = { Authorization: `Bearer ${bearerToken}` };
            const slotsRes = await fetchImpl(`${baseUrl}/v1/drive/slots`, { method: "GET", headers });
            const slotsJson = await safeReadJson(slotsRes);
            const hasRawTokens = /"(encrypted_refresh_token|refresh_token|access_token)"/i.test(slotsJson.raw);
            if (slotsRes.status === 200 && Array.isArray(slotsJson.data?.slots) && !hasRawTokens) {
                record(results, "VERIFIED", "Authenticated GET /v1/drive/slots", `${slotsJson.data.slots.length} slots, no tokens exposed`);
            }
            else {
                record(results, "FAILED", "Authenticated GET /v1/drive/slots", `HTTP ${slotsRes.status}`);
            }
            const chatRes = await fetchImpl(`${baseUrl}/v1/chat/turns`, {
                method: "POST",
                headers: { ...headers, "Content-Type": "application/json" },
                body: JSON.stringify({ prompt: "" }),
            });
            if (chatRes.status === 400 || chatRes.status === 503 || chatRes.status === 200) {
                record(results, "VERIFIED", "Authenticated Gemini route POST /v1/chat/turns", `HTTP ${chatRes.status}`);
            }
            else {
                record(results, "FAILED", "Authenticated Gemini route POST /v1/chat/turns", `Unexpected HTTP ${chatRes.status}`);
            }
        }
        catch (err) {
            record(results, "FAILED", "Authenticated smoke probes", err instanceof Error ? err.message : String(err));
        }
    }
    else {
        record(results, "NOT TESTED", "Authenticated owner session smoke test", d1Ready ? "No ACI_BEARER_TOKEN supplied" : "D1 is not attached yet");
    }
    const passed = results.every((r) => r.status !== "FAILED");
    return { baseUrl, strict, requireR2, passed, results };
}
function parseCliArgs(argv) {
    const args = {
        baseUrl: process.env.ACI_WORKER_URL ?? DEFAULT_WORKER_URL,
        strict: true,
        requireR2: false,
        expectedVersion: null,
        retries: 3,
        retryDelayMs: 2000,
        json: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token === "--url" && argv[i + 1]) {
            args.baseUrl = argv[++i];
        }
        else if (token === "--allow-degraded") {
            args.strict = false;
        }
        else if (token === "--strict") {
            args.strict = true;
        }
        else if (token === "--require-r2") {
            args.requireR2 = true;
        }
        else if (token === "--optional-r2") {
            args.requireR2 = false;
        }
        else if (token === "--expected-version" && argv[i + 1]) {
            args.expectedVersion = argv[++i];
        }
        else if (token === "--retries" && argv[i + 1]) {
            args.retries = Number(argv[++i]);
        }
        else if (token === "--retry-delay-ms" && argv[i + 1]) {
            args.retryDelayMs = Number(argv[++i]);
        }
        else if (token === "--json") {
            args.json = true;
        }
    }
    return args;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const cliArgs = parseCliArgs(process.argv.slice(2));
    verifyDeployment(cliArgs).then((report) => {
        if (cliArgs.json) {
            console.log(JSON.stringify(report, null, 2));
        }
        else {
            console.log(`ACI Post-Deployment Verification -> ${report.baseUrl} (strict=${report.strict}, requireR2=${report.requireR2})`);
            for (const item of report.results) {
                console.log(`[${item.status}] ${item.name}: ${item.detail}`);
            }
            console.log(`Overall: ${report.passed ? "PASSED" : "FAILED"}`);
        }
        if (!report.passed) {
            process.exitCode = 1;
        }
    });
}
//# sourceMappingURL=verify-deployment.mjs.map