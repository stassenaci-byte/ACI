import {
  deleteFileRecordsByKeys,
  getFileForOwner,
  listFilesForOwner,
  updateFileProcessingState,
  type FileMetadataDto,
} from "../db/files.js";
import {
  completeJobAttempt,
  enqueueJobIdempotent,
  failJobAttempt,
  listJobsForOwner,
  startJobAttempt,
} from "../db/jobs.js";
import {
  insertKnowledgeRecord,
  listKnowledgeRecordsForOwner,
  upsertProceduralPolicy,
} from "../db/knowledge.js";
import type { Env } from "../env.js";
import {
  assertOwnerScopedKey,
  cleanupExpiredTempObjects,
  computeSha256Hex,
  getOwnerObject,
  headOwnerObject,
  isR2BucketBound,
  isTempObjectExpired,
  putOwnerObject,
  type R2BucketName,
} from "./r2.js";

const QUARANTINE_PREFIX = "[QUARANTINED]";
const STALE_PENDING_THRESHOLD_MS = 15 * 60 * 1000;

export interface DuplicateGroupReport {
  sha256_hex: string;
  file_count: number;
  reclaimable_bytes: number;
  files: Array<{
    id: string;
    r2_bucket: R2BucketName;
    r2_key: string;
    original_filename: string;
    size_bytes: number;
    created_at: number;
  }>;
}

export interface StorageHealthReport {
  checked_at: number;
  health_status: "healthy" | "degraded" | "attention_required";
  buckets: Record<
    R2BucketName,
    {
      bound: boolean;
      reachable: boolean;
      object_count: number;
      total_bytes: number;
      error: string | null;
    }
  >;
  d1_summary: {
    total_files: number;
    ingested_or_indexed: number;
    pending_count: number;
    stale_pending_count: number;
    failed_count: number;
    quarantined_count: number;
    total_creations: number;
    missing_creation_artifacts: number;
  };
  anomalies: {
    missing_r2_file_ids: string[];
    orphaned_r2_keys: Array<{ bucket: R2BucketName; key: string; size_bytes: number }>;
    expired_temp_keys: string[];
    duplicate_groups: DuplicateGroupReport[];
    stale_drive_sync_slots: number[];
    expired_drive_upload_session_ids: string[];
    stale_locked_job_ids: string[];
    retry_scheduled_job_count: number;
    failed_exhausted_job_count: number;
  };
  warnings: string[];
}

export interface StorageMaintenanceResult {
  job_id: string;
  execution_id: string;
  ran_at: number;
  actions: {
    cleaned_expired_temp_count: number;
    cleaned_d1_temp_rows: number;
    recovered_file_ids: string[];
    stale_pending_marked_failed_ids: string[];
    quarantined_file_ids: string[];
    rebuilt_derived_file_ids: string[];
    expired_drive_upload_sessions_closed: number;
    stale_drive_sync_slots_reset: number;
    reclaimed_stale_job_ids: string[];
    orphaned_r2_preserved_count: number;
    duplicate_groups_detected: number;
  };
  warnings: string[];
  episodic_record_id: string;
  procedural_policies_updated: string[];
  post_check_health: StorageHealthReport;
}

const ALL_BUCKETS: R2BucketName[] = ["ORIGINAL_FILES", "DERIVED_FILES", "CREATIONS_BUCKET"];

function isQuarantined(file: FileMetadataDto): boolean {
  return (
    file.processing_status === "failed" &&
    Boolean(file.processing_error?.startsWith(QUARANTINE_PREFIX))
  );
}

async function listOwnerBucketObjects(
  env: Env,
  ownerId: string,
  bucketName: R2BucketName
): Promise<{
  bound: boolean;
  reachable: boolean;
  objects: R2Object[];
  error: string | null;
}> {
  if (!isR2BucketBound(env, bucketName)) {
    return {
      bound: false,
      reachable: false,
      objects: [],
      error: `${bucketName} binding is not attached in this environment.`,
    };
  }
  const bucket = env[bucketName]!;
  const prefix = `owners/${ownerId}/`;
  const collected: R2Object[] = [];
  let cursor: string | undefined;

  try {
    for (let page = 0; page < 10; page++) {
      const res = await bucket.list({ prefix, limit: 200, cursor });
      for (const obj of res.objects) {
        assertOwnerScopedKey(ownerId, obj.key);
        collected.push(obj);
      }
      if (!res.truncated || !res.cursor) break;
      cursor = res.cursor;
    }
    return {
      bound: true,
      reachable: true,
      objects: collected,
      error: null,
    };
  } catch {
    return {
      bound: true,
      reachable: false,
      objects: [],
      error: `Cloudflare R2 list failed for ${bucketName}.`,
    };
  }
}

export async function inspectOwnerStorageHealth(
  env: Env,
  ownerId: string,
  options: { now?: number; stalePendingMs?: number } = {}
): Promise<StorageHealthReport> {
  const now = options.now ?? Date.now();
  const stalePendingMs = options.stalePendingMs ?? STALE_PENDING_THRESHOLD_MS;
  const warnings: string[] = [];

  const files = await listFilesForOwner(env.DB, ownerId, { limit: 200 });
  const creationsRes = await env.DB
    .prepare(
      `SELECT id, r2_bucket, r2_key
       FROM creations
       WHERE owner_id = ?
       LIMIT 200`
    )
    .bind(ownerId)
    .all<{ id: string; r2_bucket: string | null; r2_key: string | null }>();
  const creationVersionsRes = await env.DB
    .prepare(
      `SELECT cv.creation_id, cv.r2_bucket, cv.r2_key
       FROM creation_versions cv
       INNER JOIN creations c ON c.id = cv.creation_id
       WHERE c.owner_id = ?
       LIMIT 500`
    )
    .bind(ownerId)
    .all<{ creation_id: string; r2_bucket: string; r2_key: string }>();

  const driveSyncRes = await env.DB
    .prepare(
      `SELECT slot_index, sync_status, updated_at
       FROM drive_sync_state
       WHERE owner_id = ?`
    )
    .bind(ownerId)
    .all<{ slot_index: number; sync_status: string; updated_at: number }>();

  const expiredUploadRes = await env.DB
    .prepare(
      `SELECT id
       FROM drive_upload_sessions
       WHERE owner_id = ? AND status = 'active' AND expires_at <= ?`
    )
    .bind(ownerId, now)
    .all<{ id: string }>();

  const jobs = await listJobsForOwner(env.DB, ownerId, 100);

  const bucketsReport: StorageHealthReport["buckets"] = {
    ORIGINAL_FILES: { bound: false, reachable: false, object_count: 0, total_bytes: 0, error: null },
    DERIVED_FILES: { bound: false, reachable: false, object_count: 0, total_bytes: 0, error: null },
    CREATIONS_BUCKET: { bound: false, reachable: false, object_count: 0, total_bytes: 0, error: null },
  };

  const r2KeysByBucket = new Map<R2BucketName, Map<string, R2Object>>();
  const expiredTempKeys: string[] = [];

  for (const bucketName of ALL_BUCKETS) {
    const listed = await listOwnerBucketObjects(env, ownerId, bucketName);
    const totalBytes = listed.objects.reduce((sum, o) => sum + Number(o.size ?? 0), 0);
    bucketsReport[bucketName] = {
      bound: listed.bound,
      reachable: listed.reachable,
      object_count: listed.objects.length,
      total_bytes: totalBytes,
      error: listed.error,
    };
    if (listed.bound && !listed.reachable && listed.error) {
      warnings.push(listed.error);
    }

    const keyMap = new Map<string, R2Object>();
    for (const obj of listed.objects) {
      keyMap.set(obj.key, obj);
      if (bucketName === "DERIVED_FILES" && obj.key.startsWith(`owners/${ownerId}/temp/`)) {
        if (isTempObjectExpired(obj.customMetadata, now)) {
          expiredTempKeys.push(obj.key);
        }
      }
    }
    r2KeysByBucket.set(bucketName, keyMap);
  }

  if (ALL_BUCKETS.every((b) => !bucketsReport[b].bound)) {
    warnings.push(
      "Optional Cloudflare R2 buckets are not bound on this Worker; D1 metadata, Google Drive, quarantine, and audit checks remain active."
    );
  }

  // Known D1 keys per bucket
  const d1KeysByBucket = new Map<R2BucketName, Set<string>>([
    ["ORIGINAL_FILES", new Set()],
    ["DERIVED_FILES", new Set()],
    ["CREATIONS_BUCKET", new Set()],
  ]);
  for (const file of files) {
    d1KeysByBucket.get(file.r2_bucket)?.add(file.r2_key);
  }
  for (const c of creationsRes.results) {
    if (c.r2_key) d1KeysByBucket.get("CREATIONS_BUCKET")?.add(c.r2_key);
  }
  for (const cv of creationVersionsRes.results) {
    if (cv.r2_key) d1KeysByBucket.get("CREATIONS_BUCKET")?.add(cv.r2_key);
  }

  const missingR2FileIds: string[] = [];
  for (const file of files) {
    const bucketInfo = bucketsReport[file.r2_bucket];
    if (bucketInfo.bound && bucketInfo.reachable) {
      const present = r2KeysByBucket.get(file.r2_bucket)?.has(file.r2_key) ?? false;
      if (!present && file.processing_status !== "pending") {
        missingR2FileIds.push(file.id);
      }
    }
  }

  const orphanedR2Keys: Array<{ bucket: R2BucketName; key: string; size_bytes: number }> = [];
  for (const bucketName of ALL_BUCKETS) {
    const bucketInfo = bucketsReport[bucketName];
    if (!bucketInfo.bound || !bucketInfo.reachable) continue;
    const knownKeys = d1KeysByBucket.get(bucketName)!;
    for (const [key, obj] of r2KeysByBucket.get(bucketName)!.entries()) {
      if (bucketName === "DERIVED_FILES" && key.startsWith(`owners/${ownerId}/temp/`)) {
        continue;
      }
      if (!knownKeys.has(key)) {
        orphanedR2Keys.push({ bucket: bucketName, key, size_bytes: Number(obj.size ?? 0) });
      }
    }
  }

  let missingCreationArtifacts = 0;
  const creationsInfo = bucketsReport.CREATIONS_BUCKET;
  if (creationsInfo.bound && creationsInfo.reachable) {
    const creationKeys = r2KeysByBucket.get("CREATIONS_BUCKET")!;
    for (const c of creationsRes.results) {
      if (c.r2_key && !creationKeys.has(c.r2_key)) {
        missingCreationArtifacts += 1;
      }
    }
  }

  // Detect SHA-256 duplicates safely without removing anything
  const shaGroups = new Map<string, FileMetadataDto[]>();
  for (const file of files) {
    if (file.sha256_hex && file.processing_status !== "failed") {
      const list = shaGroups.get(file.sha256_hex) ?? [];
      list.push(file);
      shaGroups.set(file.sha256_hex, list);
    }
  }
  const duplicateGroups: DuplicateGroupReport[] = [];
  for (const [sha, group] of shaGroups.entries()) {
    if (group.length > 1) {
      const sorted = [...group].sort((a, b) => a.created_at - b.created_at);
      const reclaimable = sorted.slice(1).reduce((sum, item) => sum + item.size_bytes, 0);
      duplicateGroups.push({
        sha256_hex: sha,
        file_count: sorted.length,
        reclaimable_bytes: reclaimable,
        files: sorted.map((f) => ({
          id: f.id,
          r2_bucket: f.r2_bucket,
          r2_key: f.r2_key,
          original_filename: f.original_filename,
          size_bytes: f.size_bytes,
          created_at: f.created_at,
        })),
      });
    }
  }

  const staleDriveSyncSlots = driveSyncRes.results
    .filter((s) => s.sync_status === "error" || (s.sync_status === "syncing" && s.updated_at <= now - stalePendingMs))
    .map((s) => s.slot_index);

  const staleLockedJobIds = jobs
    .filter((j) => j.status === "running" && j.lockedUntil !== null && j.lockedUntil <= now)
    .map((j) => j.id);
  const retryScheduledCount = jobs.filter((j) => j.status === "retry_scheduled").length;
  const failedExhaustedCount = jobs.filter((j) => j.status === "failed_exhausted").length;

  const pendingFiles = files.filter((f) => f.processing_status === "pending");
  const stalePendingFiles = pendingFiles.filter((f) => f.created_at <= now - stalePendingMs);
  const failedFiles = files.filter((f) => f.processing_status === "failed");
  const quarantinedCount = failedFiles.filter(isQuarantined).length;
  const ingestedOrIndexed = files.filter(
    (f) => f.processing_status === "ingested" || f.processing_status === "indexed"
  ).length;

  const anyBoundBucketFailed = ALL_BUCKETS.some(
    (b) => bucketsReport[b].bound && !bucketsReport[b].reachable
  );
  const anyAttention =
    missingR2FileIds.length > 0 ||
    orphanedR2Keys.length > 0 ||
    expiredTempKeys.length > 0 ||
    stalePendingFiles.length > 0 ||
    quarantinedCount > 0 ||
    missingCreationArtifacts > 0 ||
    staleDriveSyncSlots.length > 0 ||
    expiredUploadRes.results.length > 0 ||
    staleLockedJobIds.length > 0;

  const healthStatus: StorageHealthReport["health_status"] = anyBoundBucketFailed
    ? "degraded"
    : anyAttention
      ? "attention_required"
      : "healthy";

  return {
    checked_at: now,
    health_status: healthStatus,
    buckets: bucketsReport,
    d1_summary: {
      total_files: files.length,
      ingested_or_indexed: ingestedOrIndexed,
      pending_count: pendingFiles.length,
      stale_pending_count: stalePendingFiles.length,
      failed_count: failedFiles.length,
      quarantined_count: quarantinedCount,
      total_creations: creationsRes.results.length,
      missing_creation_artifacts: missingCreationArtifacts,
    },
    anomalies: {
      missing_r2_file_ids: missingR2FileIds,
      orphaned_r2_keys: orphanedR2Keys,
      expired_temp_keys: expiredTempKeys,
      duplicate_groups: duplicateGroups,
      stale_drive_sync_slots: staleDriveSyncSlots,
      expired_drive_upload_session_ids: expiredUploadRes.results.map((r) => r.id),
      stale_locked_job_ids: staleLockedJobIds,
      retry_scheduled_job_count: retryScheduledCount,
      failed_exhausted_job_count: failedExhaustedCount,
    },
    warnings,
  };
}

export async function runAutonomousStorageMaintenance(
  env: Env,
  ownerId: string,
  options: { now?: number; idempotencyKey?: string; stalePendingMs?: number } = {}
): Promise<StorageMaintenanceResult> {
  const now = options.now ?? Date.now();
  const stalePendingMs = options.stalePendingMs ?? STALE_PENDING_THRESHOLD_MS;
  const idempotencyKey = options.idempotencyKey?.trim() || `storage-maint-${now}-${crypto.randomUUID()}`;

  const { job } = await enqueueJobIdempotent(env.DB, {
    ownerId,
    jobType: "storage_maintenance",
    idempotencyKey,
    payload: { started_at: now },
    maxAttempts: 3,
    now,
  });

  const { executionId } = await startJobAttempt(env.DB, ownerId, job.id, 60_000, now);

  const warnings: string[] = [];
  const proceduralPoliciesUpdated: string[] = [];
  let cleanedExpiredTempCount = 0;
  let cleanedD1TempRows = 0;
  const recoveredFileIds: string[] = [];
  const stalePendingMarkedFailedIds: string[] = [];
  const quarantinedFileIds: string[] = [];
  const rebuiltDerivedFileIds: string[] = [];
  const reclaimedStaleJobIds: string[] = [];

  try {
    // 1. Reclaim ONLY expired temporary artifacts in DERIVED_FILES (never auto-delete personal originals)
    if (isR2BucketBound(env, "DERIVED_FILES")) {
      try {
        const tempCleanup = await cleanupExpiredTempObjects(env, { ownerId, now });
        cleanedExpiredTempCount = tempCleanup.deletedKeys.length;
        if (tempCleanup.deletedKeys.length > 0) {
          cleanedD1TempRows = await deleteFileRecordsByKeys(
            env.DB,
            ownerId,
            "DERIVED_FILES",
            tempCleanup.deletedKeys
          );
        }
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : "Failed temporary artifact cleanup in DERIVED_FILES.");
        await upsertProceduralPolicy(env.DB, {
          ownerId,
          title: "Storage Policy: R2 Write/Delete Outage Backoff",
          contentSummary:
            "DERIVED_FILES cleanup encountered a transient R2 failure. Deferred temp removal and preserved D1 metadata for retry.",
          now,
        });
        proceduralPoliciesUpdated.push("Storage Policy: R2 Write/Delete Outage Backoff");
      }
    }

    // 2. Inspect owner files for recoverable objects, stale pending uploads, and D1-R2 drift
    const allFiles = await listFilesForOwner(env.DB, ownerId, { limit: 200 });
    const ingestedOriginals = allFiles.filter(
      (f) => f.r2_bucket === "ORIGINAL_FILES" && (f.processing_status === "ingested" || f.processing_status === "indexed")
    );

    for (const file of allFiles) {
      if (!isR2BucketBound(env, file.r2_bucket)) continue;
      let head: R2Object | null = null;
      try {
        head = await headOwnerObject(env, {
          bucketName: file.r2_bucket,
          ownerId,
          r2Key: file.r2_key,
        });
      } catch (err) {
        warnings.push(
          err instanceof Error
            ? `${file.r2_bucket} head failed for ${file.id}: ${err.message}`
            : `R2 head failed for ${file.id}`
        );
        continue;
      }

      if (file.processing_status === "pending") {
        if (head) {
          await updateFileProcessingState(env.DB, {
            ownerId,
            fileId: file.id,
            status: "ingested",
            processingError: null,
            sizeBytes: Number(head.size ?? file.size_bytes),
            sha256Hex: head.customMetadata?.sha256_hex ?? file.sha256_hex,
            now,
          });
          recoveredFileIds.push(file.id);
        } else if (file.created_at <= now - stalePendingMs) {
          await updateFileProcessingState(env.DB, {
            ownerId,
            fileId: file.id,
            status: "failed",
            processingError: "[STALE_UPLOAD] Presigned upload timed out before R2 object was uploaded.",
            now,
          });
          stalePendingMarkedFailedIds.push(file.id);
        }
        continue;
      }

      if (file.processing_status === "failed") {
        // Recover unquarantined failed files if R2 object actually exists cleanly
        if (!isQuarantined(file) && head) {
          await updateFileProcessingState(env.DB, {
            ownerId,
            fileId: file.id,
            status: "ingested",
            processingError: null,
            sizeBytes: Number(head.size ?? file.size_bytes),
            sha256Hex: head.customMetadata?.sha256_hex ?? file.sha256_hex,
            now,
          });
          recoveredFileIds.push(file.id);
        }
        continue;
      }

      // Active ingested/indexed file whose R2 object vanished -> attempt derived rebuild or safe quarantine
      if (!head) {
        let rebuilt = false;
        if (file.source_type === "derived" && file.r2_bucket === "DERIVED_FILES" && file.drive_file_id) {
          const matchingOriginal = ingestedOriginals.find((o) => o.drive_file_id === file.drive_file_id);
          if (matchingOriginal && isR2BucketBound(env, "ORIGINAL_FILES")) {
            try {
              const origObj = await getOwnerObject(env, {
                bucketName: "ORIGINAL_FILES",
                ownerId,
                r2Key: matchingOriginal.r2_key,
              });
              const text = await origObj.text();
              const rebuiltSummary = `Rebuilt derived index summary for ${matchingOriginal.original_filename}:\n\n${text.slice(0, 4000)}`;
              const stored = await putOwnerObject(env, {
                bucketName: "DERIVED_FILES",
                ownerId,
                r2Key: file.r2_key,
                body: rebuiltSummary,
                contentType: file.mime_type || "text/plain; charset=utf-8",
                customMetadata: {
                  rebuilt_from_file_id: matchingOriginal.id,
                  rebuilt_at: String(now),
                },
              });
              await updateFileProcessingState(env.DB, {
                ownerId,
                fileId: file.id,
                status: "ingested",
                processingError: null,
                sizeBytes: stored.sizeBytes,
                sha256Hex: stored.sha256Hex,
                now,
              });
              rebuiltDerivedFileIds.push(file.id);
              rebuilt = true;
            } catch {
              rebuilt = false;
            }
          }
        }

        if (!rebuilt) {
          await updateFileProcessingState(env.DB, {
            ownerId,
            fileId: file.id,
            status: "failed",
            processingError:
              `${QUARANTINE_PREFIX} R2 object missing during storage audit; D1 metadata preserved for owner review.`,
            now,
          });
          quarantinedFileIds.push(file.id);
        }
      }
    }

    // 3. Close expired resumable Drive upload sessions & recover stuck Drive sync locks
    const expiredUploadsRes = await env.DB
      .prepare(
        `UPDATE drive_upload_sessions
         SET status = 'failed', updated_at = ?
         WHERE owner_id = ? AND status = 'active' AND expires_at <= ?`
      )
      .bind(now, ownerId, now)
      .run();
    const expiredDriveSessionsClosed = Number(expiredUploadsRes.meta.changes ?? 0);

    const staleSyncRes = await env.DB
      .prepare(
        `UPDATE drive_sync_state
         SET sync_status = 'error',
             last_error = COALESCE(last_error, 'Sync lock expired; reset safely by Autonomous Storage Manager.'),
             updated_at = ?
         WHERE owner_id = ? AND sync_status = 'syncing' AND updated_at <= ?`
      )
      .bind(now, ownerId, now - stalePendingMs)
      .run();
    const staleDriveSyncReset = Number(staleSyncRes.meta.changes ?? 0);

    // 4. Reclaim stale-locked background jobs (excluding this job)
    const staleJobsRes = await env.DB
      .prepare(
        `SELECT id
         FROM background_jobs
         WHERE owner_id = ? AND id != ? AND status = 'running' AND locked_until IS NOT NULL AND locked_until <= ?`
      )
      .bind(ownerId, job.id, now)
      .all<{ id: string }>();

    for (const staleJob of staleJobsRes.results) {
      await env.DB
        .prepare(
          `UPDATE background_jobs
           SET status = 'retry_scheduled',
               locked_until = NULL,
               next_retry_at = ?,
               last_error = 'Worker lease expired; reclaimed by Autonomous Storage Manager.',
               updated_at = ?
           WHERE id = ? AND owner_id = ?`
        )
        .bind(now + 5_000, now, staleJob.id, ownerId)
        .run();
      reclaimedStaleJobIds.push(staleJob.id);
    }

    // 5. Run post-maintenance inspection & record episodic + procedural memory
    const postHealth = await inspectOwnerStorageHealth(env, ownerId, { now, stalePendingMs });
    warnings.push(...postHealth.warnings);

    if (quarantinedFileIds.length > 0 || postHealth.anomalies.orphaned_r2_keys.length > 0) {
      const policyTitle = "Storage Policy: Quarantine Drift Without Auto-Deleting Originals";
      await upsertProceduralPolicy(env.DB, {
        ownerId,
        title: policyTitle,
        contentSummary: `Detected missing R2 pointers (${quarantinedFileIds.length} quarantined) or unreferenced R2 objects (${postHealth.anomalies.orphaned_r2_keys.length} preserved). Never auto-deletes personal originals; awaits explicit owner review.`,
        now,
      });
      proceduralPoliciesUpdated.push(policyTitle);
    }

    if (postHealth.anomalies.duplicate_groups.length > 0) {
      const dupTitle = "Storage Policy: Preserve Duplicates Until Confirmed";
      await upsertProceduralPolicy(env.DB, {
        ownerId,
        title: dupTitle,
        contentSummary: `Identified ${postHealth.anomalies.duplicate_groups.length} SHA-256 duplicate group(s). Preserved all copies safely for user confirmation.`,
        now,
      });
      proceduralPoliciesUpdated.push(dupTitle);
    }

    const summaryText =
      `Health=${postHealth.health_status}; cleaned_temp=${cleanedExpiredTempCount}; recovered=${recoveredFileIds.length}; ` +
      `rebuilt_derived=${rebuiltDerivedFileIds.length}; quarantined=${quarantinedFileIds.length}; stale_pending=${stalePendingMarkedFailedIds.length}; ` +
      `reclaimed_jobs=${reclaimedStaleJobIds.length}; orphans_preserved=${postHealth.anomalies.orphaned_r2_keys.length}; ` +
      `duplicates=${postHealth.anomalies.duplicate_groups.length}.`;

    const episodic = await insertKnowledgeRecord(env.DB, {
      ownerId,
      layer: "episodic",
      title: `Autonomous Storage Audit (${new Date(now).toISOString()})`,
      contentSummary: summaryText,
      now,
    });

    await completeJobAttempt(env.DB, ownerId, job.id, executionId, summaryText, now);

    return {
      job_id: job.id,
      execution_id: executionId,
      ran_at: now,
      actions: {
        cleaned_expired_temp_count: cleanedExpiredTempCount,
        cleaned_d1_temp_rows: cleanedD1TempRows,
        recovered_file_ids: recoveredFileIds,
        stale_pending_marked_failed_ids: stalePendingMarkedFailedIds,
        quarantined_file_ids: quarantinedFileIds,
        rebuilt_derived_file_ids: rebuiltDerivedFileIds,
        expired_drive_upload_sessions_closed: expiredDriveSessionsClosed,
        stale_drive_sync_slots_reset: staleDriveSyncReset,
        reclaimed_stale_job_ids: reclaimedStaleJobIds,
        orphaned_r2_preserved_count: postHealth.anomalies.orphaned_r2_keys.length,
        duplicate_groups_detected: postHealth.anomalies.duplicate_groups.length,
      },
      warnings: Array.from(new Set(warnings)),
      episodic_record_id: episodic.id,
      procedural_policies_updated: proceduralPoliciesUpdated,
      post_check_health: postHealth,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Storage maintenance failed unexpectedly.";
    await failJobAttempt(env.DB, ownerId, job.id, executionId, message, 30_000, now);
    throw err;
  }
}

export async function quarantineOwnerFile(
  env: Env,
  ownerId: string,
  fileId: string,
  reason: string,
  now = Date.now()
): Promise<FileMetadataDto | null> {
  const existing = await getFileForOwner(env.DB, ownerId, fileId);
  if (!existing) return null;

  const cleanReason = reason.trim().slice(0, 350) || "Quarantined by owner storage policy.";
  const updated = await updateFileProcessingState(env.DB, {
    ownerId,
    fileId,
    status: "failed",
    processingError: `${QUARANTINE_PREFIX} ${cleanReason}`,
    now,
  });

  await insertKnowledgeRecord(env.DB, {
    ownerId,
    layer: "episodic",
    title: `Quarantined File: ${existing.original_filename}`,
    contentSummary: `File ${existing.id} (${existing.r2_bucket}/${existing.r2_key}) marked quarantined without deleting underlying object: ${cleanReason}`,
    now,
  });

  return updated;
}

export async function restoreOwnerFile(
  env: Env,
  ownerId: string,
  fileId: string,
  now = Date.now()
): Promise<{ ok: true; file: FileMetadataDto } | { ok: false; code: string; status: number; message: string }> {
  const existing = await getFileForOwner(env.DB, ownerId, fileId);
  if (!existing) {
    return { ok: false, code: "FILE_NOT_FOUND", status: 404, message: "File metadata record was not found." };
  }

  if (!isR2BucketBound(env, existing.r2_bucket)) {
    return {
      ok: false,
      code: "R2_NOT_CONFIGURED",
      status: 503,
      message: `Cloudflare R2 bucket (${existing.r2_bucket}) is not bound; cannot verify object integrity for restore.`,
    };
  }

  const obj = await getOwnerObject(env, {
    bucketName: existing.r2_bucket,
    ownerId,
    r2Key: existing.r2_key,
  });
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const actualSha = await computeSha256Hex(bytes);

  if (existing.sha256_hex && existing.sha256_hex !== actualSha) {
    await updateFileProcessingState(env.DB, {
      ownerId,
      fileId,
      status: "failed",
      processingError: `${QUARANTINE_PREFIX} Checksum mismatch on restore (expected ${existing.sha256_hex.slice(0, 12)}, got ${actualSha.slice(0, 12)}).`,
      now,
    });
    return {
      ok: false,
      code: "CHECKSUM_MISMATCH",
      status: 409,
      message: "Object SHA-256 verification failed; file remains quarantined safely.",
    };
  }

  const restored = await updateFileProcessingState(env.DB, {
    ownerId,
    fileId,
    status: "ingested",
    processingError: null,
    sizeBytes: bytes.byteLength,
    sha256Hex: actualSha,
    now,
  });

  await insertKnowledgeRecord(env.DB, {
    ownerId,
    layer: "episodic",
    title: `Restored File: ${existing.original_filename}`,
    contentSummary: `Verified SHA-256 (${actualSha.slice(0, 12)}...) and restored ${existing.id} to ingested status.`,
    now,
  });

  return { ok: true, file: restored ?? existing };
}

export async function getOwnerStorageAudit(
  env: Env,
  ownerId: string,
  limit = 20
): Promise<{
  episodic_events: Awaited<ReturnType<typeof listKnowledgeRecordsForOwner>>;
  procedural_policies: Awaited<ReturnType<typeof listKnowledgeRecordsForOwner>>;
  recent_maintenance_jobs: Awaited<ReturnType<typeof listJobsForOwner>>;
}> {
  const [episodic, procedural, jobs] = await Promise.all([
    listKnowledgeRecordsForOwner(env.DB, ownerId, { layer: "episodic", limit }),
    listKnowledgeRecordsForOwner(env.DB, ownerId, { layer: "procedural", limit }),
    listJobsForOwner(env.DB, ownerId, limit),
  ]);

  return {
    episodic_events: episodic,
    procedural_policies: procedural,
    recent_maintenance_jobs: jobs.filter((j) => j.jobType === "storage_maintenance"),
  };
}
