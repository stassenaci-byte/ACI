import type { Env } from "../env.js";

export type R2HealthStatus = "unconfigured" | "ok" | "partial" | "error";

export interface HealthCheckReport {
  d1Ready: boolean;
  d1TableCount: number;
  d1Error: string | null;
  r2Optional: boolean;
  r2Configured: boolean;
  r2Ready: boolean;
  r2Status: R2HealthStatus;
  r2Note: string;
  r2Buckets: {
    originalFiles: boolean;
    derivedFiles: boolean;
    creationsBucket: boolean;
  };
  r2Error: string | null;
}

export async function runDatabaseAndStorageHealthCheck(env: Env): Promise<HealthCheckReport> {
  let d1Ready = false;
  let d1TableCount = 0;
  let d1Error: string | null = null;

  if (!env.DB || typeof env.DB.prepare !== "function") {
    d1Ready = false;
    d1Error = "D1 database binding (DB) is not configured yet in Cloudflare Worker settings.";
  } else {
    try {
      const ping = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
      const tables = await env.DB.prepare(
        "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      ).first<{ table_count: number }>();

      d1Ready = ping?.ok === 1;
      d1TableCount = Number(tables?.table_count ?? 0);
    } catch (err) {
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
  let r2Error: string | null = null;
  let r2Status: R2HealthStatus = "unconfigured";
  let r2Note =
    "Optional Cloudflare R2 storage is not configured; persistent text memory uses D1 and file archives remain device-local unless an optional storage provider is configured.";

  async function probeBucket(bucket: R2Bucket | undefined): Promise<boolean> {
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
    } catch (err) {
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
    } else {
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
