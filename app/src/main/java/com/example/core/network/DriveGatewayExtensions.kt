package com.example.core.network

import com.example.core.model.AiConfigInfo
import com.example.core.model.DriveAccessMode
import com.example.core.model.DriveAccountInfo
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveIngestionReport
import com.example.core.model.DriveSlotStatus
import com.example.core.model.DriveSyncReport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.Response
import java.io.IOException

private const val DIRECT_MULTIPART_THRESHOLD_BYTES = 4 * 1024 * 1024
private const val RESUMABLE_CHUNK_SIZE_BYTES = 2 * 1024 * 1024

data class DriveFilesPage(
    val files: List<DriveFileItem>,
    val nextPageToken: String?
)

data class DownloadedDrivePayload(
    val bytes: ByteArray,
    val contentType: String,
    val exported: Boolean
)

private suspend inline fun <T> BackendGateway.executeProtected(
    rawUrl: String,
    timeoutSeconds: Int,
    crossinline block: suspend (AciBackendApi) -> Response<T>
): Result<T> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds))
        val body = response.body()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

private fun DriveFileDto.toModel(): DriveFileItem = DriveFileItem(
    id = id,
    name = name,
    mimeType = mimeType,
    sizeBytes = sizeBytes,
    parents = parents,
    modifiedTime = modifiedTime,
    webViewLink = webViewLink,
    isFolder = isFolder,
    isGoogleWorkspaceDoc = isGoogleWorkspaceDoc,
    exportFormats = exportFormats,
    contentCategory = contentCategory,
    canEdit = canEdit,
    canDelete = canDelete,
    canRename = canRename
)

private fun DriveSlotDto.toModel(): DriveAccountSlot {
    val mappedStatus = when (status?.lowercase()) {
        "linked" -> DriveSlotStatus.Linked
        "token_expired" -> DriveSlotStatus.TokenExpired
        "error" -> DriveSlotStatus.Error
        "oauth_pending" -> DriveSlotStatus.WorkerBrokerRequired
        else -> if (linked) DriveSlotStatus.Linked else DriveSlotStatus.Unlinked
    }
    val mappedMode = when (accessMode?.lowercase()) {
        "readwrite" -> DriveAccessMode.ReadWrite
        "readonly" -> DriveAccessMode.ReadOnly
        else -> if (canWrite) DriveAccessMode.ReadWrite else if (mappedStatus == DriveSlotStatus.Linked) DriveAccessMode.ReadOnly else DriveAccessMode.None
    }
    return DriveAccountSlot(
        slotIndex = slotIndex,
        slotCode = slotCode ?: "DRV-0$slotIndex",
        linkedEmail = linkedEmail,
        displayLabel = displayLabel ?: "Drive Slot $slotIndex",
        status = mappedStatus,
        statusNote = statusNote ?: if (linked) "Linked · ${mappedMode.label}" else "Unlinked · OAuth brokered server-side",
        accessMode = mappedMode,
        canWrite = canWrite,
        lastSyncedAtMillis = lastSyncedAt,
        indexedFileCount = indexedFileCount,
        tokenHealth = tokenHealth,
        lastRefreshedAtMillis = lastRefreshedAt,
        tokenExpiresAtMillis = tokenExpiresAt,
        lastRefreshErrorCode = lastRefreshErrorCode,
        lastRefreshError = lastRefreshError,
        syncStatus = syncStatus,
        syncHasMorePages = syncHasMorePages,
        syncPagesProcessed = syncPagesProcessed,
        syncLastError = syncLastError
    )
}

suspend fun BackendGateway.fetchAiConfig(
    rawUrl: String,
    timeoutSeconds: Int
): Result<AiConfigInfo> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.getAiConfig()
}.map { dto ->
    AiConfigInfo(
        provider = dto.provider,
        configured = dto.configured,
        defaultModel = dto.defaultModel,
        allowedModels = dto.allowedModels.ifEmpty { listOf(dto.defaultModel) },
        streamingSupported = dto.streamingSupported,
        structuredOutputSupported = dto.structuredOutputSupported
    )
}

suspend fun BackendGateway.sendGroundedChatTurn(
    rawUrl: String,
    timeoutSeconds: Int,
    request: ChatTurnRequest
): Result<ChatTurnResponse> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.postChatTurn(request)
}

suspend fun BackendGateway.fetchDriveSlots(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<DriveAccountSlot>> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.getDriveSlots()
}.map { response ->
    response.slots.map { it.toModel() }.sortedBy { it.slotIndex }
}

suspend fun BackendGateway.startDriveOAuthWithAccessMode(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    accessMode: DriveAccessMode
): Result<String> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.startDriveOAuthWithMode(slotIndex, DriveOAuthStartRequest(accessMode.apiValue))
}.mapCatching { body ->
    if (!body.authorizationUrl.startsWith("https://")) {
        throw IOException("Invalid OAuth authorization URL returned by Worker.")
    }
    body.authorizationUrl
}

suspend fun BackendGateway.refreshDriveSlot(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int
): Result<DriveRefreshResponse> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.refreshDriveSlot(slotIndex)
}

suspend fun BackendGateway.disconnectDriveSlot(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int
): Result<DriveDisconnectResponse> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.disconnectDriveSlot(slotIndex)
}

suspend fun BackendGateway.fetchDriveAccountAbout(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int
): Result<DriveAccountInfo> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.getDriveAccountAbout(slotIndex)
}.map { res ->
    DriveAccountInfo(
        slotIndex = res.slotIndex,
        displayName = res.account.displayName,
        emailAddress = res.account.emailAddress,
        limitBytes = res.account.storageQuota?.limitBytes,
        usageBytes = res.account.storageQuota?.usageBytes,
        usageInDriveBytes = res.account.storageQuota?.usageInDriveBytes
    )
}

suspend fun BackendGateway.listDriveFiles(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    folderId: String? = null,
    query: String? = null,
    pageToken: String? = null,
    pageSize: Int = 30
): Result<DriveFilesPage> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.listDriveFiles(
        slotIndex = slotIndex,
        folderId = folderId,
        query = query?.trim()?.takeIf { it.isNotEmpty() },
        pageSize = pageSize,
        pageToken = pageToken
    )
}.map { res ->
    DriveFilesPage(
        files = res.files.map { it.toModel() },
        nextPageToken = res.nextPageToken
    )
}

suspend fun BackendGateway.createDriveFolder(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    name: String,
    parentId: String? = null
): Result<DriveFileItem> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.createDriveFolder(slotIndex, DriveCreateFolderRequest(name = name.trim(), parentId = parentId))
}.map { it.folder.toModel() }

suspend fun BackendGateway.uploadDriveFile(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    fileName: String,
    mimeType: String,
    bytes: ByteArray,
    parentId: String? = null
): Result<DriveFileItem> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    val api = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30))
    val cleanMime = mimeType.ifBlank { "application/octet-stream" }

    try {
        if (bytes.size <= DIRECT_MULTIPART_THRESHOLD_BYTES) {
            val fileBody = bytes.toRequestBody(cleanMime.toMediaTypeOrNull())
            val filePart = MultipartBody.Part.createFormData("file", fileName, fileBody)
            val textPlain = "text/plain".toMediaTypeOrNull()
            val response = api.uploadDriveFileMultipart(
                slotIndex = slotIndex,
                file = filePart,
                fileName = fileName.toRequestBody(textPlain),
                mimeType = cleanMime.toRequestBody(textPlain),
                parentId = parentId?.takeIf { it.isNotBlank() && it != "root" }?.toRequestBody(textPlain)
            )
            val body = response.body()
            if (response.isSuccessful && body != null) {
                Result.success(body.file.toModel())
            } else {
                Result.failure(handleProtectedFailure(response))
            }
        } else {
            val startRes = api.startDriveResumableUpload(
                slotIndex = slotIndex,
                request = DriveStartResumableUploadRequest(
                    fileName = fileName,
                    mimeType = cleanMime,
                    totalSizeBytes = bytes.size.toLong(),
                    parentId = parentId?.takeIf { it.isNotBlank() && it != "root" }
                )
            )
            val startBody = startRes.body()
            if (!startRes.isSuccessful || startBody == null) {
                return@withContext Result.failure(handleProtectedFailure(startRes))
            }

            val total = bytes.size
            var offset = 0
            var finalFile: DriveFileDto? = null
            val mediaType = cleanMime.toMediaTypeOrNull()

            while (offset < total) {
                val endExclusive = minOf(total, offset + RESUMABLE_CHUNK_SIZE_BYTES)
                val endInclusive = endExclusive - 1
                val chunkBytes = bytes.copyOfRange(offset, endExclusive)
                val chunkRes = api.uploadDriveResumableChunk(
                    slotIndex = slotIndex,
                    sessionId = startBody.uploadSessionId,
                    contentRange = "bytes $offset-$endInclusive/$total",
                    chunk = chunkBytes.toRequestBody(mediaType)
                )
                val chunkBody = chunkRes.body()
                if (!chunkRes.isSuccessful || chunkBody == null) {
                    return@withContext Result.failure(handleProtectedFailure(chunkRes))
                }
                if (chunkBody.completed && chunkBody.file != null) {
                    finalFile = chunkBody.file
                }
                offset = endExclusive
            }

            if (finalFile != null) {
                Result.success(finalFile.toModel())
            } else {
                Result.failure(IOException("Resumable upload finished without Drive file metadata."))
            }
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.downloadDriveFile(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    fileId: String,
    exportMimeType: String? = null
): Result<DownloadedDrivePayload> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30))
            .downloadDriveFile(slotIndex, fileId, exportMimeType)
        val body = response.body()
        if (response.isSuccessful && body != null) {
            val bytes = body.use { it.bytes() }
            val contentType = response.headers()["Content-Type"] ?: "application/octet-stream"
            val exported = response.headers()["X-ACI-Exported"].equals("true", ignoreCase = true)
            Result.success(DownloadedDrivePayload(bytes = bytes, contentType = contentType, exported = exported))
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.updateDriveFile(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    fileId: String,
    newName: String? = null,
    addParentId: String? = null,
    removeParentId: String? = null
): Result<DriveFileItem> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.updateDriveFile(
        slotIndex = slotIndex,
        fileId = fileId,
        request = DriveUpdateFileRequest(
            name = newName?.trim(),
            addParentId = addParentId,
            removeParentId = removeParentId
        )
    )
}.map { it.file.toModel() }

suspend fun BackendGateway.deleteDriveFile(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    fileId: String,
    permanent: Boolean = false
): Result<DriveDeleteFileResponse> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.deleteDriveFile(
        slotIndex = slotIndex,
        fileId = fileId,
        request = DriveDeleteFileRequest(
            confirm = true,
            confirmFileId = fileId,
            permanent = permanent
        )
    )
}

suspend fun BackendGateway.ingestDriveFile(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    fileId: String,
    persistKnowledge: Boolean = false
): Result<DriveIngestionReport> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.ingestDriveFile(
        slotIndex = slotIndex,
        fileId = fileId,
        request = DriveIngestRequest(persistKnowledge = persistKnowledge)
    )
}.map { res ->
    val dto = res.ingestion
    DriveIngestionReport(
        fileId = dto.fileId,
        fileName = dto.fileName,
        mimeType = dto.mimeType,
        contentCategory = dto.contentCategory,
        sizeBytes = dto.sizeBytes,
        extractionStatus = dto.extractionStatus,
        intelligenceStatus = dto.intelligenceStatus,
        textExcerpt = dto.textExcerpt,
        limitationsNote = dto.limitationsNote,
        archiveEntryCount = dto.archiveEntries.size
    )
}

suspend fun BackendGateway.syncDriveSlot(
    rawUrl: String,
    timeoutSeconds: Int,
    slotIndex: Int,
    mode: String = "auto"
): Result<DriveSyncReport> = executeProtected(rawUrl, timeoutSeconds) { api ->
    api.syncDriveSlot(slotIndex, DriveSyncRequest(mode = mode))
}.map { res ->
    DriveSyncReport(
        slotIndex = res.slotIndex,
        mode = res.mode,
        filesIndexedOrUpdated = res.filesIndexedOrUpdated,
        filesRemoved = res.filesRemoved,
        totalActiveIndexed = res.totalActiveIndexed,
        syncedAtMillis = res.syncedAt,
        syncStatus = res.syncStatus,
        hasMorePages = res.hasMorePages,
        pagesProcessed = res.pagesProcessed,
        totalPagesProcessed = res.totalPagesProcessed,
        resumedFromCheckpoint = res.resumedFromCheckpoint
    )
}
