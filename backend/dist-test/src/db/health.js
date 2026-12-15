export async function runDatabaseAndStorageHealthCheck(env) {
    let d1Ready = false;
    let d1TableCount = 0;
    let d1Error = null;
    if (!env.DB || typeof env.DB.prepare !== "function") {
        d1Ready = false;
        d1Error = "D1 database binding (DB) is not configured yet in Cloudflare Worker settings.";
    }
    else {
        try {
            const ping = await env.DB.prepare("SELECT 1 AS ok").first();
            const tables = await env.DB.prepare("SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").first();
            d1Ready = ping?.ok === 1;
            d1TableCount = Number(tables?.table_count ?? 0);
        }
        catch (err) {
            d1Ready = false;
            d1Error = err instanceof Error ? err.message : "D1 query failed";
        }
    }
    const hasOriginal = Boolean(env.ORIGINAL_FILES && typeof env.ORIGINAL_FILES.head === "function");
    const hasDerived = Boolean(env.DERIVED_FILES && typeof env.DERIVED_FILES.head === "function");
    const hasCreations = Boolean(env.CREATIONS_BUCKET && typeof env.CREATIONS_BUCKET.head === "function");
    const r2Configured = hasOriginal || hasDerived || hasCreations;
    let originalFilesOk = false;
    let derivedFilesOk = false;
    let creationsBucketOk = false;
    let r2Error = null;
    let r2Status = "unconfigured";
    let r2Note = "Optional Cloudflare R2 storage is not configured; Google Drive is the primary file archive.";
    async function probeBucket(bucket) {
        if (!bucket || typeof bucket.head !== "function") {
            return false;
        }
        // Non-mutating read probe; returns null for missing probe key if bucket binding is healthy.
        await bucket.head("__aci_healthcheck_probe__");
        return true;
    }
    if (r2Configured) {
        try {
            originalFilesOk = await probeBucket(env.ORIGINAL_FILES);
            derivedFilesOk = await probeBucket(env.DERIVED_FILES);
            creationsBucketOk = await probeBucket(env.CREATIONS_BUCKET);
        }
        catch (err) {
            r2Error = err instanceof Error ? err.message : "R2 probe failed";
            r2Status = "error";
            r2Note = "Configured Cloudflare R2 bucket check failed.";
        }
    }
    const r2Ready = r2Configured && originalFilesOk && derivedFilesOk && creationsBucketOk;
    if (r2Configured && !r2Error) {
        if (r2Ready) {
            r2Status = "ok";
            r2Note = "Optional Cloudflare R2 storage buckets are bound and reachable.";
        }
        else {
            r2Status = "partial";
            r2Error =
                "Partial R2 bucket bindings configured; expected ORIGINAL_FILES, DERIVED_FILES, and CREATIONS_BUCKET.";
            r2Note = r2Error;
        }
    }
    return {
        d1Ready,
        d1TableCount,
        d1Error,
        r2Optional: true,
        r2Configured,
        r2Ready,
        r2Status,
        r2Note,
        r2Buckets: {
            originalFiles: originalFilesOk,
            derivedFiles: derivedFilesOk,
            creationsBucket: creationsBucketOk,
        },
        r2Error,
    };
}
//# sourceMappingURL=health.js.map