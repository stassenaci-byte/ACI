import type { Env } from "../env.js";
import {
  countActiveIndexedFiles,
  getDriveSlot,
  getDriveSyncCheckpoint,
  getDriveSyncState,
  listDriveSlotsForOwner,
  markDriveIndexedFileDeleted,
  updateDriveSlotStatus,
  upsertDriveIndexedFile,
  upsertDriveSyncCheckpoint,
  upsertDriveSyncState,
  type DriveSyncCheckpointRow,
  type DriveSyncStateRow,
} from "../db/drive.js";
import {
  getDriveChangesStartPageToken,
  listDriveChangesPage,
  listDriveFiles,
} from "./client.js";

export interface DriveSyncResult {
  slotIndex: number;
  mode: "full" | "incremental";
  status: "completed" | "partial";
  hasMorePages: boolean;
  pagesProcessedThisRun: number;
  totalPagesProcessedThisCycle: number;
  resumedFromCheckpoint: boolean;
  nextPendingPageToken: string | null;
  filesIndexedOrUpdated: number;
  filesRemoved: number;
  totalActiveIndexed: number;
  startPageToken: string | null;
  syncedAt: number;
}

const DEFAULT_MAX_SYNC_PAGES_PER_RUN = 10;
const MIN_SYNC_PAGES_PER_RUN = 1;
const MAX_SYNC_PAGES_HARD_CAP = 50;

export async function synchronizeDriveSlot(
  env: Env,
  ownerId: string,
  slotIndex: number,
  options?: {
    mode?: "auto" | "full" | "incremental";
    maxPagesPerRun?: number;
    fetchImpl?: typeof fetch;
    now?: number;
  }
): Promise<DriveSyncResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? Date.now();
  const maxPages = Math.min(
    MAX_SYNC_PAGES_HARD_CAP,
    Math.max(MIN_SYNC_PAGES_PER_RUN, Math.floor(options?.maxPagesPerRun ?? DEFAULT_MAX_SYNC_PAGES_PER_RUN))
  );

  const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
  if (!slot || slot.status === "unlinked") {
    throw new Error(`Drive slot ${slotIndex} is not linked.`);
  }

  const [existingState, existingCheckpoint] = await Promise.all([
    getDriveSyncState(env.DB, ownerId, slotIndex),
    getDriveSyncCheckpoint(env.DB, ownerId, slotIndex),
  ]);
  const requestedMode = options?.mode ?? "auto";

  const canResumeFull =
    requestedMode !== "full" &&
    requestedMode !== "incremental" &&
    existingCheckpoint?.sync_phase === "full_resuming" &&
    Boolean(existingCheckpoint.pending_list_page_token);

  const canResumeIncremental =
    requestedMode !== "full" &&
    existingCheckpoint?.sync_phase === "incremental_resuming" &&
    Boolean(existingCheckpoint.pending_changes_page_token);

  const resumedFromCheckpoint = canResumeFull || canResumeIncremental;
  const effectiveMode: "full" | "incremental" = canResumeFull
    ? "full"
    : canResumeIncremental
      ? "incremental"
      : requestedMode === "full" || !existingState?.start_page_token
        ? "full"
        : "incremental";

  await upsertDriveSyncState(env.DB, {
    ownerId,
    slotIndex,
    syncStatus: "syncing",
    lastSyncMode: effectiveMode,
    lastSyncStartedAt: resumedFromCheckpoint ? existingState?.last_sync_started_at ?? now : now,
    lastError: null,
    now,
  });

  let filesIndexedOrUpdated = 0;
  let filesRemoved = 0;
  let pagesProcessedThisRun = 0;
  let totalPagesThisCycle = resumedFromCheckpoint
    ? existingCheckpoint?.pages_processed_this_cycle ?? 0
    : 0;
  let totalFilesThisCycle = resumedFromCheckpoint
    ? existingCheckpoint?.files_processed_this_cycle ?? 0
    : 0;

  let pendingListPageToken: string | null = canResumeFull
    ? existingCheckpoint!.pending_list_page_token
    : null;
  let pendingChangesPageToken: string | null = canResumeIncremental
    ? existingCheckpoint!.pending_changes_page_token
    : null;
  let pendingBaselineStartToken: string | null = resumedFromCheckpoint
    ? existingCheckpoint?.pending_baseline_start_token ?? existingState?.start_page_token ?? null
    : null;
  let hasMorePages = false;
  let nextStartToken: string | null = existingState?.start_page_token ?? null;

  try {
    if (effectiveMode === "full") {
      if (!canResumeFull || !pendingBaselineStartToken) {
        // Acquire baseline changes token BEFORE scanning so edits made during scan are captured next sync.
        pendingBaselineStartToken = await getDriveChangesStartPageToken(
          env,
          ownerId,
          slotIndex,
          fetchImpl
        );
        await upsertDriveSyncCheckpoint(env.DB, {
          ownerId,
          slotIndex,
          syncPhase: "full_resuming",
          pendingListPageToken,
          pendingChangesPageToken: null,
          pendingBaselineStartToken,
          pagesProcessedThisCycle: totalPagesThisCycle,
          filesProcessedThisCycle: totalFilesThisCycle,
          lastRunHadMorePages: true,
          lastSyncSummaryStatus: "partial",
          now,
        });
      }

      let pageToken: string | null = pendingListPageToken;
      for (let page = 0; page < maxPages; page++) {
        const listing = await listDriveFiles(env, ownerId, slotIndex, {
          pageSize: 100,
          pageToken,
          includeTrashed: false,
          fetchImpl,
        });

        for (const item of listing.files) {
          await upsertDriveIndexedFile(env.DB, {
            ownerId,
            slotIndex,
            driveFileId: item.id,
            name: item.name,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
            parentIds: item.parents,
            modifiedTime: item.modifiedTime,
            md5Checksum: item.md5Checksum,
            sha256Checksum: item.sha256Checksum,
            webViewLink: item.webViewLink,
            isFolder: item.isFolder,
            trashed: item.trashed,
            deletedAt: null,
            contentCategory: item.contentCategory,
            now,
          });
          filesIndexedOrUpdated++;
          totalFilesThisCycle++;
        }

        pagesProcessedThisRun++;
        totalPagesThisCycle++;
        pageToken = listing.nextPageToken;
        pendingListPageToken = pageToken;

        // Persist checkpoint immediately after each page so timeouts/restarts resume safely.
        await upsertDriveSyncCheckpoint(env.DB, {
          ownerId,
          slotIndex,
          syncPhase: pageToken ? "full_resuming" : "completed",
          pendingListPageToken: pageToken,
          pendingChangesPageToken: null,
          pendingBaselineStartToken: pageToken ? pendingBaselineStartToken : null,
          pagesProcessedThisCycle: totalPagesThisCycle,
          filesProcessedThisCycle: totalFilesThisCycle,
          lastRunHadMorePages: Boolean(pageToken),
          lastSyncSummaryStatus: pageToken ? "partial" : "completed",
          now: Date.now(),
        });

        if (!pageToken) break;
      }

      hasMorePages = Boolean(pendingListPageToken);
      if (!hasMorePages) {
        nextStartToken = pendingBaselineStartToken ?? nextStartToken;
      }
    } else {
      let pageToken: string | null =
        pendingChangesPageToken ?? existingState?.start_page_token ?? null;
      if (!pageToken) {
        throw new Error(`Drive slot ${slotIndex} has no change page token for incremental sync.`);
      }
      if (!canResumeIncremental) {
        pendingBaselineStartToken = null;
      }

      for (let page = 0; page < maxPages && pageToken; page++) {
        const changesPage = await listDriveChangesPage(
          env,
          ownerId,
          slotIndex,
          pageToken,
          fetchImpl
        );

        for (const change of changesPage.changes) {
          if (change.removed || change.file?.trashed) {
            await markDriveIndexedFileDeleted(env.DB, ownerId, slotIndex, change.fileId, now);
            filesRemoved++;
          } else if (change.file) {
            const item = change.file;
            await upsertDriveIndexedFile(env.DB, {
              ownerId,
              slotIndex,
              driveFileId: item.id,
              name: item.name,
              mimeType: item.mimeType,
              sizeBytes: item.sizeBytes,
              parentIds: item.parents,
              modifiedTime: item.modifiedTime,
              md5Checksum: item.md5Checksum,
              sha256Checksum: item.sha256Checksum,
              webViewLink: item.webViewLink,
              isFolder: item.isFolder,
              trashed: item.trashed,
              deletedAt: null,
              contentCategory: item.contentCategory,
              now,
            });
            filesIndexedOrUpdated++;
            totalFilesThisCycle++;
          }
        }

        if (changesPage.newStartPageToken) {
          pendingBaselineStartToken = changesPage.newStartPageToken;
        }
        pagesProcessedThisRun++;
        totalPagesThisCycle++;
        pageToken = changesPage.nextPageToken;
        pendingChangesPageToken = pageToken;

        await upsertDriveSyncCheckpoint(env.DB, {
          ownerId,
          slotIndex,
          syncPhase: pageToken ? "incremental_resuming" : "completed",
          pendingListPageToken: null,
          pendingChangesPageToken: pageToken,
          pendingBaselineStartToken: pageToken ? pendingBaselineStartToken : null,
          pagesProcessedThisCycle: totalPagesThisCycle,
          filesProcessedThisCycle: totalFilesThisCycle,
          lastRunHadMorePages: Boolean(pageToken),
          lastSyncSummaryStatus: pageToken ? "partial" : "completed",
          now: Date.now(),
        });
      }

      hasMorePages = Boolean(pendingChangesPageToken);
      if (!hasMorePages) {
        nextStartToken = pendingBaselineStartToken ?? nextStartToken;
      }
    }

    const totalActiveIndexed = await countActiveIndexedFiles(env.DB, ownerId, slotIndex);
    const completedAt = Date.now();

    if (hasMorePages) {
      // Keep drive_sync_state.sync_status='syncing' (compatible with existing CHECK constraint)
      // and DO NOT advance start_page_token until all pages are processed.
      await upsertDriveSyncState(env.DB, {
        ownerId,
        slotIndex,
        syncStatus: "syncing",
        lastSyncMode: effectiveMode,
        indexedFileCount: totalActiveIndexed,
        lastError: null,
        now: completedAt,
      });

      await updateDriveSlotStatus(env.DB, {
        slotId: slot.id,
        status: "linked",
        statusNote: `Sync partial · ${totalActiveIndexed} file(s) indexed (${totalPagesThisCycle} page(s) done, more pending)`,
        now: completedAt,
      });

      return {
        slotIndex,
        mode: effectiveMode,
        status: "partial",
        hasMorePages: true,
        pagesProcessedThisRun,
        totalPagesProcessedThisCycle: totalPagesThisCycle,
        resumedFromCheckpoint,
        nextPendingPageToken:
          effectiveMode === "full" ? pendingListPageToken : pendingChangesPageToken,
        filesIndexedOrUpdated,
        filesRemoved,
        totalActiveIndexed,
        startPageToken: existingState?.start_page_token ?? null,
        syncedAt: completedAt,
      };
    }

    await upsertDriveSyncState(env.DB, {
      ownerId,
      slotIndex,
      startPageToken: nextStartToken,
      syncStatus: "completed",
      lastSyncMode: effectiveMode,
      lastSyncCompletedAt: completedAt,
      indexedFileCount: totalActiveIndexed,
      lastError: null,
      now: completedAt,
    });

    await updateDriveSlotStatus(env.DB, {
      slotId: slot.id,
      status: "linked",
      statusNote: `Synced · ${totalActiveIndexed} file(s) indexed (${effectiveMode})`,
      lastSyncedAt: completedAt,
      now: completedAt,
    });

    return {
      slotIndex,
      mode: effectiveMode,
      status: "completed",
      hasMorePages: false,
      pagesProcessedThisRun,
      totalPagesProcessedThisCycle: totalPagesThisCycle,
      resumedFromCheckpoint,
      nextPendingPageToken: null,
      filesIndexedOrUpdated,
      filesRemoved,
      totalActiveIndexed,
      startPageToken: nextStartToken,
      syncedAt: completedAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Synchronization failed.";
    const failedAt = Date.now();
    const canResumeLater = Boolean(pendingListPageToken || pendingChangesPageToken);

    await upsertDriveSyncCheckpoint(env.DB, {
      ownerId,
      slotIndex,
      syncPhase: canResumeLater
        ? effectiveMode === "full"
          ? "full_resuming"
          : "incremental_resuming"
        : "error",
      pendingListPageToken,
      pendingChangesPageToken,
      pendingBaselineStartToken,
      pagesProcessedThisCycle: totalPagesThisCycle,
      filesProcessedThisCycle: totalFilesThisCycle,
      lastRunHadMorePages: canResumeLater,
      lastSyncSummaryStatus: "error",
      now: failedAt,
    });

    await upsertDriveSyncState(env.DB, {
      ownerId,
      slotIndex,
      syncStatus: "error",
      lastSyncMode: effectiveMode,
      lastError: message.slice(0, 500),
      now: failedAt,
    });
    throw err;
  }
}

export async function getDriveSlotSyncReport(
  env: Env,
  ownerId: string,
  slotIndex: number
): Promise<{
  slotIndex: number;
  state: DriveSyncStateRow | null;
  checkpoint: DriveSyncCheckpointRow | null;
  activeIndexedCount: number;
}> {
  const [state, checkpoint, activeIndexedCount] = await Promise.all([
    getDriveSyncState(env.DB, ownerId, slotIndex),
    getDriveSyncCheckpoint(env.DB, ownerId, slotIndex),
    countActiveIndexedFiles(env.DB, ownerId, slotIndex),
  ]);
  return {
    slotIndex,
    state,
    checkpoint,
    activeIndexedCount,
  };
}

export interface DriveSyncResumeSummary {
  status: "completed" | "idle";
  checked: number;
  resumed: number;
  completed: number;
  stillPartial: number;
  failed: number;
}

export async function resumePendingDriveSyncs(
  env: Env,
  ownerId: string,
  options?: {
    fetchImpl?: typeof fetch;
    maxPagesPerRun?: number;
    shouldContinue?: () => boolean;
  }
): Promise<DriveSyncResumeSummary> {
  const slots = await listDriveSlotsForOwner(env.DB, ownerId);
  let checked = 0;
  let resumed = 0;
  let completed = 0;
  let stillPartial = 0;
  let failed = 0;

  for (const s of slots) {
    if (options?.shouldContinue && !options.shouldContinue()) break;
    if (s.status !== "linked") continue;
    checked++;

    const checkpoint = await getDriveSyncCheckpoint(env.DB, ownerId, s.slot_index);
    const needsResume =
      checkpoint &&
      ((checkpoint.sync_phase === "full_resuming" && Boolean(checkpoint.pending_list_page_token)) ||
        (checkpoint.sync_phase === "incremental_resuming" &&
          Boolean(checkpoint.pending_changes_page_token)));

    if (!needsResume) continue;

    resumed++;
    try {
      const result = await synchronizeDriveSlot(env, ownerId, s.slot_index, {
        mode: "auto",
        maxPagesPerRun: options?.maxPagesPerRun ?? 5,
        fetchImpl: options?.fetchImpl,
      });
      if (result.hasMorePages) {
        stillPartial++;
      } else {
        completed++;
      }
    } catch {
      failed++;
    }
  }

  return {
    status: resumed > 0 ? "completed" : "idle",
    checked,
    resumed,
    completed,
    stillPartial,
    failed,
  };
}
