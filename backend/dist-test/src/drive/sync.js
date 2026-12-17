import { countActiveIndexedFiles, getDriveSlot, getDriveSyncState, markDriveIndexedFileDeleted, updateDriveSlotStatus, upsertDriveIndexedFile, upsertDriveSyncState, } from "../db/drive.js";
import { getDriveChangesStartPageToken, listDriveChangesPage, listDriveFiles, } from "./client.js";
const MAX_SYNC_PAGES_PER_RUN = 10;
export async function synchronizeDriveSlot(env, ownerId, slotIndex, options) {
    const fetchImpl = options?.fetchImpl ?? fetch;
    const now = options?.now ?? Date.now();
    const slot = await getDriveSlot(env.DB, ownerId, slotIndex);
    if (!slot || slot.status === "unlinked") {
        throw new Error(`Drive slot ${slotIndex} is not linked.`);
    }
    const existingState = await getDriveSyncState(env.DB, ownerId, slotIndex);
    const requestedMode = options?.mode ?? "auto";
    const effectiveMode = requestedMode === "full" || !existingState?.start_page_token ? "full" : "incremental";
    await upsertDriveSyncState(env.DB, {
        ownerId,
        slotIndex,
        syncStatus: "syncing",
        lastSyncMode: effectiveMode,
        lastSyncStartedAt: now,
        lastError: null,
        now,
    });
    let filesIndexedOrUpdated = 0;
    let filesRemoved = 0;
    let nextStartToken = existingState?.start_page_token ?? null;
    try {
        if (effectiveMode === "full") {
            // Acquire startPageToken first so concurrent modifications during initial scan are captured on next incremental sync
            const baselineToken = await getDriveChangesStartPageToken(env, ownerId, slotIndex, fetchImpl);
            nextStartToken = baselineToken;
            let pageToken = null;
            for (let page = 0; page < MAX_SYNC_PAGES_PER_RUN; page++) {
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
                        contentCategory: item.contentCategory,
                        now,
                    });
                    filesIndexedOrUpdated++;
                }
                pageToken = listing.nextPageToken;
                if (!pageToken)
                    break;
            }
        }
        else {
            let pageToken = existingState.start_page_token;
            for (let page = 0; page < MAX_SYNC_PAGES_PER_RUN && pageToken; page++) {
                const changesPage = await listDriveChangesPage(env, ownerId, slotIndex, pageToken, fetchImpl);
                for (const change of changesPage.changes) {
                    if (change.removed || change.file?.trashed) {
                        await markDriveIndexedFileDeleted(env.DB, ownerId, slotIndex, change.fileId, now);
                        filesRemoved++;
                    }
                    else if (change.file) {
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
                    }
                }
                if (changesPage.newStartPageToken) {
                    nextStartToken = changesPage.newStartPageToken;
                }
                pageToken = changesPage.nextPageToken;
            }
        }
        const totalActiveIndexed = await countActiveIndexedFiles(env.DB, ownerId, slotIndex);
        const completedAt = Date.now();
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
            filesIndexedOrUpdated,
            filesRemoved,
            totalActiveIndexed,
            startPageToken: nextStartToken,
            syncedAt: completedAt,
        };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Synchronization failed.";
        await upsertDriveSyncState(env.DB, {
            ownerId,
            slotIndex,
            syncStatus: "error",
            lastSyncMode: effectiveMode,
            lastError: message.slice(0, 500),
            now: Date.now(),
        });
        throw err;
    }
}
export async function getDriveSlotSyncReport(env, ownerId, slotIndex) {
    const [state, activeIndexedCount] = await Promise.all([
        getDriveSyncState(env.DB, ownerId, slotIndex),
        countActiveIndexedFiles(env.DB, ownerId, slotIndex),
    ]);
    return {
        slotIndex,
        state,
        activeIndexedCount,
    };
}
//# sourceMappingURL=sync.js.map