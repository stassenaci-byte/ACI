package com.example.core.network

import com.example.core.model.RemoteFileItem
import com.example.core.model.StorageAuditEntry
import com.example.core.model.StorageAuditSummary
import com.example.core.model.StorageBucketHealthSummary
import com.example.core.model.StorageHealthSummary
import com.example.core.model.StorageMaintenanceSummary
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.Response
import java.io.IOException

data class DownloadedR2Payload(
    val fileName: String,
    val contentType: String,
    val bytes: ByteArray,
    val sha256Hex: String? = null
)

private suspend inline fun <T> BackendGateway.executeStorageProtected(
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
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30)))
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

private fun RemoteFileDto.toModel(): RemoteFileItem = RemoteFileItem(
    id = id,
    sourceType = sourceType,
    r2Bucket = r2Bucket,
    r2Key = r2Key,
    originalFilename = originalFilename,
    mimeType = mimeType,
    sizeBytes = sizeBytes,
    sha256Hex = sha256Hex,
    processingStatus = processingStatus,
    processingError = processingError,
    createdAtMillis = createdAt,
    updatedAtMillis = updatedAt
)

private fun StorageHealthResponse.toModel(): StorageHealthSummary {
    val orderedBuckets = listOf("ORIGINAL_FILES", "DERIVED_FILES", "CREATIONS_BUCKET").map { name ->
        val dto = buckets[name]
        StorageBucketHealthSummary(
            name = name,
            bound = dto?.bound ?: false,
            reachable = dto?.reachable ?: false,
            objectCount = dto?.objectCount ?: 0,
            totalBytes = dto?.totalBytes ?: 0L,
            error = dto?.error
        )
    }
    return StorageHealthSummary(
        checkedAtMillis = checkedAt,
        healthStatus = healthStatus,
        buckets = orderedBuckets,
        totalFiles = d1Summary.totalFiles,
        ingestedOrIndexedCount = d1Summary.ingestedOrIndexed,
        pendingCount = d1Summary.pendingCount,
        stalePendingCount = d1Summary.stalePendingCount,
        failedCount = d1Summary.failedCount,
        quarantinedCount = d1Summary.quarantinedCount,
        totalCreations = d1Summary.totalCreations,
        missingCreationArtifacts = d1Summary.missingCreationArtifacts,
        missingR2Count = anomalies.missingR2FileIds.size,
        orphanedR2Count = anomalies.orphanedR2Keys.size,
        expiredTempCount = anomalies.expiredTempKeys.size,
        duplicateGroupCount = anomalies.duplicateGroups.size,
        staleDriveSyncSlotCount = anomalies.staleDriveSyncSlots.size,
        staleLockedJobCount = anomalies.staleLockedJobIds.size,
        warnings = warnings
    )
}

private fun extractFilenameFromContentDisposition(header: String?, fallback: String): String {
    if (header.isNullOrBlank()) return fallback
    val match = Regex("""filename="?([^";]+)"?""", RegexOption.IGNORE_CASE).find(header)
    return match?.groupValues?.getOrNull(1)?.trim()?.takeIf { it.isNotEmpty() } ?: fallback
}

suspend fun BackendGateway.fetchRemoteFiles(
    rawUrl: String,
    timeoutSeconds: Int,
    bucket: String? = null
): Result<List<RemoteFileItem>> = executeStorageProtected(rawUrl, timeoutSeconds) { api ->
    api.listRemoteFiles(bucket = bucket)
}.map { response ->
    response.items.map { it.toModel() }
}

suspend fun BackendGateway.uploadFileToR2(
    rawUrl: String,
    timeoutSeconds: Int,
    fileName: String,
    mimeType: String,
    bytes: ByteArray,
    bucket: String = "ORIGINAL_FILES"
): Result<RemoteFileItem> = withContext(ioDispatcher) {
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
        val presignRes = api.presignUpload(
            PresignUploadRequest(
                fileName = fileName,
                mimeType = cleanMime,
                sizeBytes = bytes.size.toLong(),
                bucket = bucket
            )
        )
        val presignBody = presignRes.body()
        if (!presignRes.isSuccessful || presignBody == null || presignBody.uploadUrl.isBlank()) {
            return@withContext Result.failure(handleProtectedFailure(presignRes))
        }

        val body = bytes.toRequestBody(cleanMime.toMediaTypeOrNull())
        val putRes = api.putPresignedUpload(
            uploadUrl = presignBody.uploadUrl,
            contentType = cleanMime,
            body = body
        )
        val putBody = putRes.body()
        if (putRes.isSuccessful && putBody != null) {
            Result.success(putBody.file.toModel())
        } else {
            Result.failure(handleProtectedFailure(putRes))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.downloadRemoteFile(
    rawUrl: String,
    timeoutSeconds: Int,
    fileId: String,
    fallbackFileName: String
): Result<DownloadedR2Payload> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30))
            .downloadRemoteFile(fileId)
        val body = response.body()
        if (response.isSuccessful && body != null) {
            val bytes = body.use { it.bytes() }
            val contentType = response.headers()["Content-Type"] ?: "application/octet-stream"
            val name = extractFilenameFromContentDisposition(
                response.headers()["Content-Disposition"],
                fallbackFileName
            )
            Result.success(
                DownloadedR2Payload(
                    fileName = name,
                    contentType = contentType,
                    bytes = bytes,
                    sha256Hex = response.headers()["X-ACI-SHA256"]
                )
            )
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.deleteRemoteFile(
    rawUrl: String,
    timeoutSeconds: Int,
    fileId: String
): Result<RemoteFileDeleteResponse> = executeStorageProtected(rawUrl, timeoutSeconds) { api ->
    api.deleteRemoteFile(
        fileId = fileId,
        request = RemoteFileDeleteRequest(confirm = true, confirmFileId = fileId)
    )
}.mapCatching { body ->
    if (!body.deleted) {
        throw IOException("Worker did not confirm R2 file deletion.")
    }
    body
}

suspend fun BackendGateway.downloadCreationArtifact(
    rawUrl: String,
    timeoutSeconds: Int,
    creationId: String,
    fallbackTitle: String
): Result<DownloadedR2Payload> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30))
            .downloadCreationArtifact(creationId = creationId)
        val body = response.body()
        if (response.isSuccessful && body != null) {
            val bytes = body.use { it.bytes() }
            val contentType = response.headers()["Content-Type"] ?: "text/markdown"
            val safeFallback = fallbackTitle.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .ifBlank { creationId } + ".md"
            val name = extractFilenameFromContentDisposition(
                response.headers()["Content-Disposition"],
                safeFallback
            )
            Result.success(
                DownloadedR2Payload(
                    fileName = name,
                    contentType = contentType,
                    bytes = bytes,
                    sha256Hex = response.headers()["X-ACI-SHA256"]
                )
            )
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.fetchStorageStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<StorageHealthSummary> = executeStorageProtected(rawUrl, timeoutSeconds) { api ->
    api.getStorageStatus()
}.map { it.toModel() }

suspend fun BackendGateway.runStorageMaintenance(
    rawUrl: String,
    timeoutSeconds: Int
): Result<StorageMaintenanceSummary> = executeStorageProtected(rawUrl, timeoutSeconds) { api ->
    api.runStorageMaintenance()
}.map { res ->
    StorageMaintenanceSummary(
        jobId = res.jobId,
        executionId = res.executionId,
        ranAtMillis = res.ranAt,
        cleanedExpiredTempCount = res.actions.cleanedExpiredTempCount,
        recoveredCount = res.actions.recoveredFileIds.size,
        quarantinedCount = res.actions.quarantinedFileIds.size,
        rebuiltDerivedCount = res.actions.rebuiltDerivedFileIds.size,
        reclaimedStaleJobsCount = res.actions.reclaimedStaleJobIds.size,
        orphanedPreservedCount = res.actions.orphanedR2PreservedCount,
        warnings = res.warnings,
        proceduralPoliciesUpdated = res.proceduralPoliciesUpdated,
        postCheckHealth = res.postCheckHealth.toModel()
    )
}

suspend fun BackendGateway.fetchStorageAudit(
    rawUrl: String,
    timeoutSeconds: Int
): Result<StorageAuditSummary> = executeStorageProtected(rawUrl, timeoutSeconds) { api ->
    api.getStorageAudit()
}.map { res ->
    StorageAuditSummary(
        episodicEvents = res.episodicEvents.map {
            StorageAuditEntry(
                id = it.id,
                layer = it.layer,
                title = it.title,
                contentSummary = it.contentSummary,
                createdAtMillis = it.createdAt
            )
        },
        proceduralPolicies = res.proceduralPolicies.map {
            StorageAuditEntry(
                id = it.id,
                layer = it.layer,
                title = it.title,
                contentSummary = it.contentSummary,
                createdAtMillis = it.createdAt
            )
        },
        maintenanceJobCount = res.recentMaintenanceJobs.size
    )
}
