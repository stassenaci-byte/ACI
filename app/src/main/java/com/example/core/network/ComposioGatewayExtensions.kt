package com.example.core.network

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import retrofit2.Response
import java.security.MessageDigest

private suspend inline fun <T> BackendGateway.executeComposioProtected(
    rawUrl: String,
    timeoutSeconds: Int = 45,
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

suspend fun BackendGateway.fetchComposioStatus(
    rawUrl: String
): Result<ComposioStatusResponseDto> =
    executeComposioProtected(rawUrl) { it.getComposioStatus() }

suspend fun BackendGateway.syncComposioCatalog(
    rawUrl: String,
    request: ComposioSyncRequestDto = ComposioSyncRequestDto()
): Result<ComposioSyncResponseDto> =
    executeComposioProtected(rawUrl, timeoutSeconds = 90) { it.syncComposioCatalog(request) }

suspend fun BackendGateway.fetchComposioToolkits(
    rawUrl: String,
    search: String? = null,
    limit: Int = 30,
    offset: Int = 0
): Result<ComposioToolkitsPageResponseDto> =
    executeComposioProtected(rawUrl) {
        it.listComposioToolkits(
            search = search?.takeIf { s -> s.isNotBlank() },
            limit = limit,
            offset = offset
        )
    }

suspend fun BackendGateway.fetchComposioToolkitDetail(
    rawUrl: String,
    slug: String,
    search: String? = null,
    limit: Int = 40,
    offset: Int = 0
): Result<ComposioToolkitDetailResponseDto> =
    executeComposioProtected(rawUrl) {
        it.getComposioToolkitDetail(
            slug = slug,
            search = search?.takeIf { s -> s.isNotBlank() },
            limit = limit,
            offset = offset
        )
    }

suspend fun BackendGateway.fetchComposioToolSchemaRaw(
    rawUrl: String,
    slug: String
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 30).getComposioToolRaw(slug)
        val body = response.body()?.string()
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

suspend fun BackendGateway.discoverComposio(
    rawUrl: String,
    query: String,
    limit: Int = 12
): Result<ComposioDiscoverResponseDto> =
    executeComposioProtected(rawUrl) {
        it.discoverComposioCapabilities(ComposioDiscoverRequestDto(query = query, limit = limit))
    }

suspend fun BackendGateway.fetchComposioAccounts(
    rawUrl: String
): Result<ComposioAccountsListResponseDto> =
    executeComposioProtected(rawUrl) { it.listComposioAccounts() }

suspend fun BackendGateway.refreshComposioAccounts(
    rawUrl: String
): Result<ComposioAccountsListResponseDto> =
    executeComposioProtected(rawUrl) { it.refreshComposioAccounts() }

suspend fun BackendGateway.initiateComposioAccount(
    rawUrl: String,
    toolkitSlug: String,
    displayLabel: String? = null
): Result<ComposioInitiateAccountResponseDto> =
    executeComposioProtected(rawUrl) {
        it.initiateComposioAccount(
            ComposioInitiateAccountRequestDto(
                toolkitSlug = toolkitSlug,
                displayLabel = displayLabel?.takeIf { s -> s.isNotBlank() },
                ownerConfirmed = true
            )
        )
    }

suspend fun BackendGateway.disconnectComposioAccount(
    rawUrl: String,
    accountId: String
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 30).disconnectComposioAccount(accountId)
        val body = response.body()?.string()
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

suspend fun BackendGateway.uploadComposioFile(
    rawUrl: String,
    toolkitSlug: String,
    toolSlug: String,
    connectedAccountId: String?,
    fileName: String,
    mimeType: String,
    bytes: ByteArray
): Result<ComposioFileUploadResponseDto> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    if (bytes.isEmpty() || bytes.size > 20 * 1024 * 1024) {
        return@withContext Result.failure(
            IllegalArgumentException("Composio file uploads must be between 1 byte and 20 MiB.")
        )
    }
    val md5 = MessageDigest.getInstance("MD5").digest(bytes)
        .joinToString("") { "%02x".format(it) }
    val mediaType = mimeType.takeIf { it.isNotBlank() }?.toMediaType() ?: "application/octet-stream".toMediaType()
    val textType = "text/plain".toMediaType()
    val filePart = MultipartBody.Part.createFormData(
        "file",
        fileName.substringAfterLast('/').substringAfterLast('\\\\').take(255),
        bytes.toRequestBody(mediaType)
    )
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 90).uploadComposioFile(
            toolkitSlug.trim().toRequestBody(textType),
            toolSlug.trim().uppercase().toRequestBody(textType),
            connectedAccountId?.takeIf { it.isNotBlank() }?.toRequestBody(textType),
            md5.toRequestBody(textType),
            filePart
        )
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

suspend fun BackendGateway.executeComposioActionRaw(
    rawUrl: String,
    toolSlug: String,
    argumentsJson: String,
    ownerApproved: Boolean,
    connectedAccountId: String? = null
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    val argsObject = try {
        val trimmed = argumentsJson.trim()
        if (trimmed.isEmpty()) JSONObject() else JSONObject(trimmed)
    } catch (_: Exception) {
        return@withContext Result.failure(
            IllegalArgumentException("Action arguments must be a valid JSON object.")
        )
    }
    val payload = JSONObject().apply {
        put("tool_slug", toolSlug.trim().uppercase())
        put("arguments", argsObject)
        put("owner_approved", ownerApproved)
        put("session_mode", true)
        if (!connectedAccountId.isNullOrBlank()) {
            put("connected_account_id", connectedAccountId.trim())
        }
    }
    val requestBody = payload.toString().toRequestBody("application/json".toMediaType())
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 60).executeComposioActionRaw(requestBody)
        val body = response.body()?.string()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            val errText = response.errorBody()?.string()?.take(600)
            if (response.code() == 401) {
                Result.failure(handleProtectedFailure(response))
            } else {
                Result.failure(
                    BackendApiException(
                        httpCode = response.code(),
                        code = "COMPOSIO_EXECUTION_${response.code()}",
                        backendMessage = errText,
                        displayMessage = errText ?: "Execution failed (HTTP ${response.code()})."
                    )
                )
            }
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.fetchComposioAudit(
    rawUrl: String,
    limit: Int = 30
): Result<ComposioAuditListResponseDto> =
    executeComposioProtected(rawUrl) { it.listComposioAudit(limit = limit) }
