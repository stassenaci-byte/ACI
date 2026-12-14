import type { Env } from "../env.js";

export interface HealthCheckReport {
  d1Ready: boolean;
  d1TableCount: number;
  d1Error: string | null;
  r2Ready: boolean;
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

  let originalFilesOk = false;
  let derivedFilesOk = false;
  let creationsBucketOk = false;
  let r2Error: string | null = null;

  async function probeBucket(bucket: R2Bucket | undefined): Promise<boolean> {
    if (!bucket || typeof bucket.head !== "function") {
      return false;
    }
    // Non-mutating read probe; returns null for missing probe key if bucket binding is healthy.
    await bucket.head("__aci_healthcheck_probe__");
    return true;
  }

  try {
    originalFilesOk = await probeBucket(env.ORIGINAL_FILES);
    derivedFilesOk = await probeBucket(env.DERIVED_FILES);
    creationsBucketOk = await probeBucket(env.CREATIONS_BUCKET);
  } catch (err) {
    r2Error = err instanceof Error ? err.message : "R2 probe failed";
  }

  const r2Ready = originalFilesOk && derivedFilesOk && creationsBucketOk;
  if (!r2Ready && !r2Error) {
    r2Error = "One or more R2 bucket bindings (ORIGINAL_FILES, DERIVED_FILES, CREATIONS_BUCKET) are not configured yet.";
  }

  return {
    d1Ready,
    d1TableCount,
    d1Error,
    r2Ready,
    r2Buckets: {
      originalFiles: originalFilesOk,
      derivedFiles: derivedFilesOk,
      creationsBucket: creationsBucketOk,
    },
    r2Error,
  };
}
