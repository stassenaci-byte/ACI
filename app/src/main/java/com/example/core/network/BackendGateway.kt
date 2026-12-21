package com.example.core.network

import com.example.core.model.BackendConnectionState
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.MemoryLayer
import com.example.core.model.MemoryRecord
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.security.OwnerSessionStore
import com.example.core.security.SessionExpiryException
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit

private fun Throwable.findCancellationCause(): CancellationException? {
    var current: Throwable? = this
    val seen = mutableSetOf<Throwable>()
    while (current != null && seen.add(current)) {
        if (current is CancellationException) return current
        current = current.cause
    }
    return null
}

class BackendApiException(
    val httpCode: Int,
    val code: String?,
    val backendMessage: String?,
    val retryAfterSeconds: Long? = null,
    displayMessage: String
) : IllegalStateException(displayMessage)

class BackendGateway(
    internal val sessionStore: OwnerSessionStore? = null,
    private val httpLogger: HttpLoggingInterceptor.Logger? = null,
    internal val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val clientBuilderCustomizer: ((OkHttpClient.Builder) -> Unit)? = null
) {

    private val moshi: Moshi = Moshi.Builder()
        .addLast(KotlinJsonAdapterFactory())
        .build()

    private val errorAdapter by lazy {
        moshi.adapter(BackendErrorResponse::class.java)
    }

    private val _sessionInvalidatedEvents = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val sessionInvalidatedEvents: SharedFlow<String> = _sessionInvalidatedEvents.asSharedFlow()

    fun validateWorkerUrl(rawUrl: String): Result<String> {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) {
            return Result.failure(IllegalArgumentException("Backend URL is empty."))
        }
        val parsed = trimmed.toHttpUrlOrNull()
            ?: return Result.failure(IllegalArgumentException("Enter a valid HTTPS URL (e.g. https://aci.stassenaci.workers.dev)."))
        if (!parsed.isHttps) {
            return Result.failure(IllegalArgumentException("Only HTTPS Worker endpoints are permitted for secure communication."))
        }
        val normalized = trimmed.trimEnd('/') + "/"
        return Result.success(normalized)
    }

    internal fun shouldAttachBearerToken(encodedPath: String): Boolean {
        val normalized = encodedPath.trimEnd('/').ifEmpty { "/" }
        return normalized != "/" &&
            normalized != "/v1/health" &&
            normalized != "/v1/owner/bootstrap" &&
            normalized != "/v1/owner/login"
    }

    internal fun createLoggingInterceptor(
        level: HttpLoggingInterceptor.Level = HttpLoggingInterceptor.Level.BASIC
    ): HttpLoggingInterceptor = HttpLoggingInterceptor(
        httpLogger ?: HttpLoggingInterceptor.Logger.DEFAULT
    ).apply {
        this.level = level
        redactHeader("Authorization")
        redactHeader("Cookie")
    }

    internal fun createApi(normalizedBaseUrl: String, timeoutSeconds: Int): AciBackendApi {
        val logging = createLoggingInterceptor()

        val clientBuilder = OkHttpClient.Builder()
            .connectTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .readTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .writeTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val original = chain.request()
                val attachToken = shouldAttachBearerToken(original.url.encodedPath)
                val token = if (attachToken) sessionStore?.getCachedValidToken() else null
                val request = if (attachToken && !token.isNullOrBlank()) {
                    original.newBuilder()
                        .header("Authorization", "Bearer $token")
                        .build()
                } else {
                    original
                }
                val networkResponse = chain.proceed(request)
                if (networkResponse.request.url.isHttps) {
                    networkResponse.headers.getDate("Date")?.let { serverDate ->
                        sessionStore?.updateServerTimeMillis(serverDate.time)
                    }
                }
                networkResponse
            }
            .addInterceptor(logging)

        clientBuilderCustomizer?.invoke(clientBuilder)
        val client = clientBuilder.build()

        return Retrofit.Builder()
            .baseUrl(normalizedBaseUrl)
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi))
            .build()
            .create(AciBackendApi::class.java)
    }

    internal fun parseBackendApiException(response: Response<*>): BackendApiException {
        val httpCode = response.code()
        val retryAfterSeconds = response.headers()["Retry-After"]?.trim()?.toLongOrNull()
        val rawError = runCatching { response.errorBody()?.string() }.getOrNull()
        val parsed = if (!rawError.isNullOrBlank()) {
            runCatching { errorAdapter.fromJson(rawError) }.getOrNull()
        } else {
            null
        }
        val code = parsed?.code?.trim()?.ifEmpty { null }
            ?: parsed?.error?.trim()?.ifEmpty { null }
        val backendMessage = parsed?.message?.trim()?.ifEmpty { null }
        val displayMessage = formatBackendErrorMessage(
            httpCode = httpCode,
            code = code,
            backendMessage = backendMessage,
            retryAfterSeconds = retryAfterSeconds
        )
        return BackendApiException(
            httpCode = httpCode,
            code = code,
            backendMessage = backendMessage,
            retryAfterSeconds = retryAfterSeconds,
            displayMessage = displayMessage
        )
    }

    private fun formatBackendErrorMessage(
        httpCode: Int,
        code: String?,
        backendMessage: String?,
        retryAfterSeconds: Long?
    ): String {
        return when (code) {
            "INVALID_REQUEST" -> backendMessage ?: "Invalid request payload sent to Worker."
            "INVALID_EMAIL" -> backendMessage ?: "Please provide a valid email address."
            "WEAK_PASSWORD" -> backendMessage ?: "Password must be at least 12 characters."
            "INVALID_CREDENTIALS" -> backendMessage ?: "Invalid email or password."
            "UNAUTHORIZED" -> "Session expired or invalid. Please sign in again."
            "FORBIDDEN" -> backendMessage ?: "Invalid bootstrap secret."
            "OWNER_ALREADY_EXISTS" -> "Owner account is already initialized. Switch to Sign In."
            "RATE_LIMITED" -> if (retryAfterSeconds != null && retryAfterSeconds > 0L) {
                "Too many failed attempts. Try again in ${retryAfterSeconds}s."
            } else {
                backendMessage ?: "Too many failed attempts. Please wait and try again."
            }
            "BOOTSTRAP_NOT_CONFIGURED" -> backendMessage
                ?: "Owner bootstrap is unavailable because ACI_BOOTSTRAP_SECRET is not configured on the Worker."
            "D1_NOT_CONFIGURED" -> backendMessage
                ?: "Cloudflare D1 database binding (DB) is not configured on the Worker."
            "DRIVE_AUTH_EXPIRED" -> backendMessage
                ?: "Google Drive access expired or was revoked. Reconnect this slot in Storage."
            "INSUFFICIENT_DRIVE_SCOPE" -> backendMessage
                ?: "This Drive slot is linked as Read-Only. Re-authorize with Read & Write access to modify Drive files."
            "DRIVE_RATE_LIMITED" -> backendMessage
                ?: "Google Drive API rate limit reached. Please retry shortly."
            "AI_NOT_CONFIGURED" -> backendMessage
                ?: "Gemini AI is not configured on the Cloudflare Worker."
            "AI_RATE_LIMITED", "AI_QUOTA_EXHAUSTED" -> backendMessage
                ?: "Gemini API rate or quota limit reached. Please wait and retry."
            "AI_TIMEOUT" -> backendMessage
                ?: "Gemini inference timed out on the Worker."
            "R2_NOT_CONFIGURED" -> backendMessage
                ?: "Cloudflare R2 storage bucket binding is not configured on the Worker."
            "CHECKSUM_MISMATCH" -> backendMessage
                ?: "Object SHA-256 verification failed; file remains quarantined safely."
            "CONFIRMATION_REQUIRED", "DELETE_CONFIRMATION_REQUIRED" -> backendMessage
                ?: "Explicit deletion confirmation is required."
            "INTERNAL_ERROR" -> backendMessage ?: "Worker encountered an internal error. Please try again."
            else -> backendMessage ?: "HTTP $httpCode: ${responseFallbackMessage(httpCode)}"
        }
    }

    private fun responseFallbackMessage(httpCode: Int): String = when (httpCode) {
        401 -> "Authentication required"
        403 -> "Forbidden"
        409 -> "Conflict"
        429 -> "Rate limited"
        503 -> "Service unavailable"
        else -> "Request failed"
    }

    private fun extractSentBearerToken(response: Response<*>): String? {
        val raw = response.raw()
        val authHeader = raw.request.header("Authorization")
            ?: raw.priorResponse?.request?.header("Authorization")
            ?: return null
        if (!authHeader.startsWith("Bearer ", ignoreCase = true)) return null
        return authHeader.substring(7).trim().takeIf { it.isNotEmpty() }
    }

    internal suspend fun handleProtectedFailure(response: Response<*>): BackendApiException {
        val parsed = parseBackendApiException(response)
        if (response.code() == 401) {
            if (parsed.code == "DRIVE_AUTH_EXPIRED") {
                return parsed
            }
            val sentToken = extractSentBearerToken(response)
            val cleared = if (sentToken != null && sessionStore != null) {
                sessionStore.clearSessionIfMatches(sentToken)
            } else {
                false
            }
            val notice = "Session expired or revoked. Please sign in again."
            if (cleared) {
                _sessionInvalidatedEvents.tryEmit(notice)
            }
            return BackendApiException(
                httpCode = 401,
                code = parsed.code ?: "UNAUTHORIZED",
                backendMessage = parsed.backendMessage,
                retryAfterSeconds = parsed.retryAfterSeconds,
                displayMessage = notice
            )
        }
        return parsed
    }

    suspend fun probeHealth(rawUrl: String, timeoutSeconds: Int): BackendConnectionState =
        withContext(ioDispatcher) {
            val validation = validateWorkerUrl(rawUrl)
            if (validation.isFailure) {
                return@withContext if (rawUrl.isBlank()) {
                    BackendConnectionState.NotConfigured
                } else {
                    BackendConnectionState.Error(
                        endpointUrl = rawUrl.trim(),
                        httpCode = null,
                        summary = "Invalid endpoint URL",
                        detail = validation.exceptionOrNull()?.message ?: "Malformed URL",
                        retryable = false
                    )
                }
            }

            val normalizedUrl = validation.getOrThrow()
            val startNs = System.nanoTime()
            try {
                val response = createApi(normalizedUrl, timeoutSeconds).getHealth()
                val latency = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(1L)
                if (response.isSuccessful) {
                    val body = response.body()
                    BackendConnectionState.Connected(
                        endpointUrl = normalizedUrl.trimEnd('/'),
                        latencyMs = latency,
                        workerVersion = body?.version,
                        d1Ready = body?.d1Ready,
                        r2Ready = body?.r2Ready,
                        checkedAtMillis = System.currentTimeMillis(),
                        googleOAuthReady = body?.checks?.secrets?.googleOAuthConfigured,
                        tokenEncryptionReady = body?.checks?.secrets?.tokenEncryptionConfigured
                    )
                } else {
                    val err = parseBackendApiException(response)
                    BackendConnectionState.Error(
                        endpointUrl = normalizedUrl.trimEnd('/'),
                        httpCode = response.code(),
                        summary = "Worker returned HTTP ${response.code()}",
                        detail = err.message ?: response.message().ifBlank { "Endpoint did not accept /v1/health probe." },
                        retryable = response.code() >= 500 || response.code() == 429
                    )
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (io: IOException) {
                io.findCancellationCause()?.let { throw it }
                BackendConnectionState.Error(
                    endpointUrl = normalizedUrl.trimEnd('/'),
                    httpCode = null,
                    summary = "Connection failed",
                    detail = io.localizedMessage ?: io.javaClass.simpleName,
                    retryable = true
                )
            } catch (ex: Exception) {
                BackendConnectionState.Error(
                    endpointUrl = normalizedUrl.trimEnd('/'),
                    httpCode = null,
                    summary = "Unexpected response error",
                    detail = ex.localizedMessage ?: ex.javaClass.simpleName,
                    retryable = true
                )
            }
        }

    suspend fun bootstrapOwner(
        rawUrl: String,
        timeoutSeconds: Int,
        email: String,
        displayName: String?,
        password: String,
        bootstrapSecret: String,
        deviceLabel: String? = null
    ): Result<OwnerSessionRecord> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).bootstrapOwner(
                OwnerBootstrapRequest(
                    email = email.trim(),
                    password = password,
                    bootstrapSecret = bootstrapSecret,
                    displayName = displayName?.trim()?.takeIf { it.isNotEmpty() },
                    deviceLabel = deviceLabel?.trim()?.takeIf { it.isNotEmpty() }
                )
            )
            val body = response.body()
            if (response.isSuccessful && body != null && body.sessionToken.isNotBlank()) {
                val record = OwnerSessionRecord(
                    sessionToken = body.sessionToken,
                    expiresAtMillis = body.expiresAt,
                    owner = OwnerProfile(
                        id = body.owner.id,
                        email = body.owner.email,
                        displayName = body.owner.displayName
                    )
                )
                ensureActive()
                sessionStore?.saveSession(record)
                Result.success(record)
            } else {
                Result.failure(parseBackendApiException(response))
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (expiryEx: SessionExpiryException) {
            Result.failure(
                BackendApiException(
                    httpCode = 401,
                    code = "SESSION_EXPIRY_UNVERIFIED",
                    backendMessage = null,
                    displayMessage = expiryEx.message
                        ?: "Unable to verify session expiry against device clock."
                )
            )
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun loginOwner(
        rawUrl: String,
        timeoutSeconds: Int,
        email: String,
        password: String,
        deviceLabel: String? = null
    ): Result<OwnerSessionRecord> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).loginOwner(
                OwnerLoginRequest(
                    email = email.trim(),
                    password = password,
                    deviceLabel = deviceLabel?.trim()?.takeIf { it.isNotEmpty() }
                )
            )
            val body = response.body()
            if (response.isSuccessful && body != null && body.sessionToken.isNotBlank()) {
                val record = OwnerSessionRecord(
                    sessionToken = body.sessionToken,
                    expiresAtMillis = body.expiresAt,
                    owner = OwnerProfile(
                        id = body.owner.id,
                        email = body.owner.email,
                        displayName = body.owner.displayName
                    )
                )
                ensureActive()
                sessionStore?.saveSession(record)
                Result.success(record)
            } else {
                Result.failure(parseBackendApiException(response))
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (expiryEx: SessionExpiryException) {
            Result.failure(
                BackendApiException(
                    httpCode = 401,
                    code = "SESSION_EXPIRY_UNVERIFIED",
                    backendMessage = null,
                    displayMessage = expiryEx.message
                        ?: "Unable to verify session expiry against device clock."
                )
            )
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun verifyOwnerSession(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<OwnerSessionStatusResponse> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        val normalizedUrl = validation.getOrThrow()
        sessionStore?.hydrateCacheIfNeeded()
        if (sessionStore != null && sessionStore.getCachedValidToken().isNullOrBlank()) {
            if (!sessionStore.hasUnverifiedStoredSession()) {
                return@withContext Result.failure(
                    BackendApiException(
                        httpCode = 401,
                        code = "UNAUTHORIZED",
                        backendMessage = null,
                        displayMessage = "No active owner session. Please sign in."
                    )
                )
            }
            // Cold-start stored session could not be verified locally without server time.
            // Query public /v1/health (no Bearer token) to sync HTTPS Date safely before authorizing.
            try {
                createApi(normalizedUrl, timeoutSeconds).getHealth()
            } catch (ce: CancellationException) {
                throw ce
            } catch (ex: Exception) {
                return@withContext Result.failure(ex)
            }
            sessionStore.hydrateCacheIfNeeded()
            if (sessionStore.getCachedValidToken().isNullOrBlank()) {
                val isUnverifiedExpiry = !sessionStore.hasTrustedServerTime()
                return@withContext Result.failure(
                    BackendApiException(
                        httpCode = 401,
                        code = if (isUnverifiedExpiry) "SESSION_EXPIRY_UNVERIFIED" else "UNAUTHORIZED",
                        backendMessage = null,
                        displayMessage = if (isUnverifiedExpiry) {
                            "Unable to verify session expiry against server clock."
                        } else {
                            "Session expired. Please sign in again."
                        }
                    )
                )
            }
        }
        try {
            val response = createApi(normalizedUrl, timeoutSeconds).getOwnerSession()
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

    suspend fun logoutOwner(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<OwnerLogoutResponse> = withContext(ioDispatcher) {
        sessionStore?.hydrateCacheIfNeeded()
        val hadToken = sessionStore?.getCachedValidToken().isNullOrBlank().not()
        val validation = validateWorkerUrl(rawUrl)

        return@withContext try {
            if (validation.isSuccess && (hadToken || sessionStore == null)) {
                val response = createApi(validation.getOrThrow(), timeoutSeconds).logoutOwner()
                val body = response.body()
                if (response.isSuccessful && body != null) {
                    Result.success(body)
                } else {
                    Result.failure(parseBackendApiException(response))
                }
            } else {
                Result.success(OwnerLogoutResponse(revoked = true))
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            ex.findCancellationCause()?.let { throw it }
            Result.failure(ex)
        } finally {
            sessionStore?.clearSession()
        }
    }

    suspend fun sendChatTurn(
        rawUrl: String,
        timeoutSeconds: Int,
        prompt: String,
        attachedFileNames: List<String>
    ): Result<ChatTurnResponse> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds)
                .postChatTurn(ChatTurnRequest(prompt = prompt, attachedFileNames = attachedFileNames))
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

    suspend fun fetchCreations(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<List<CreationArtifact>> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).getCreations()
            val body = response.body()
            if (response.isSuccessful && body != null) {
                val mapped = body.items.map { dto ->
                    val cat = when (dto.category.lowercase()) {
                        "document", "documents" -> CreationCategory.Document
                        "code", "system", "systems" -> CreationCategory.Code
                        "media", "image", "audio", "video" -> CreationCategory.Media
                        else -> CreationCategory.Document
                    }
                    CreationArtifact(
                        id = dto.id,
                        title = dto.title,
                        category = cat,
                        summary = dto.summary,
                        r2Key = dto.r2Key,
                        updatedAtMillis = dto.updatedAtMillis
                    )
                }
                Result.success(mapped)
            } else {
                Result.failure(handleProtectedFailure(response))
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun fetchMemorySummary(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<MemoryCountsResponse> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).getMemorySummary()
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

    suspend fun listMemoryRecords(
        rawUrl: String,
        timeoutSeconds: Int,
        query: String = "",
        layer: MemoryLayer? = null
    ): Result<List<MemoryRecord>> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds)
                .listMemoryRecords(query.trim().ifEmpty { null }, layer?.toApiValue(), 100)
            val body = response.body()
            if (response.isSuccessful && body != null) {
                Result.success(body.records.map { it.toMemoryRecord() })
            } else Result.failure(handleProtectedFailure(response))
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun createMemoryRecord(
        rawUrl: String,
        timeoutSeconds: Int,
        layer: MemoryLayer,
        title: String,
        contentSummary: String
    ): Result<MemoryRecord> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val request = MemoryRecordMutationRequest(layer.toApiValue(), title, contentSummary)
            val response = createApi(validation.getOrThrow(), timeoutSeconds).createMemoryRecord(request)
            val body = response.body()
            if (response.isSuccessful && body != null) Result.success(body.record.toMemoryRecord())
            else Result.failure(handleProtectedFailure(response))
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun updateMemoryRecord(
        rawUrl: String,
        timeoutSeconds: Int,
        id: String,
        layer: MemoryLayer,
        title: String,
        contentSummary: String
    ): Result<MemoryRecord> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val request = MemoryRecordMutationRequest(layer.toApiValue(), title, contentSummary)
            val response = createApi(validation.getOrThrow(), timeoutSeconds).updateMemoryRecord(id, request)
            val body = response.body()
            if (response.isSuccessful && body != null) Result.success(body.record.toMemoryRecord())
            else Result.failure(handleProtectedFailure(response))
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun deleteMemoryRecord(
        rawUrl: String,
        timeoutSeconds: Int,
        id: String
    ): Result<Unit> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).deleteMemoryRecord(id)
            val body = response.body()
            if (response.isSuccessful && body?.deleted == true) Result.success(Unit)
            else if (!response.isSuccessful) Result.failure(handleProtectedFailure(response))
            else Result.failure(IllegalStateException("Worker did not confirm memory deletion."))
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    private fun MemoryLayer.toApiValue(): String = when (this) {
        MemoryLayer.Working -> "working"
        MemoryLayer.Episodic -> "episodic"
        MemoryLayer.Semantic -> "semantic"
        MemoryLayer.Procedural -> "procedural"
    }

    private fun MemoryRecordDto.toMemoryRecord(): MemoryRecord = MemoryRecord(
        id = id,
        layer = when (layer) {
            "working" -> MemoryLayer.Working
            "episodic" -> MemoryLayer.Episodic
            "semantic" -> MemoryLayer.Semantic
            "procedural" -> MemoryLayer.Procedural
            else -> MemoryLayer.Semantic
        },
        title = title,
        contentSummary = contentSummary,
        createdAtMillis = createdAt,
        updatedAtMillis = updatedAt
    )

    suspend fun startDriveOAuth(
        rawUrl: String,
        timeoutSeconds: Int,
        slotIndex: Int
    ): Result<String> = withContext(ioDispatcher) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        sessionStore?.hydrateCacheIfNeeded()
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).startDriveOAuth(slotIndex)
            val body = response.body()
            if (response.isSuccessful && body != null && body.authorizationUrl.startsWith("https://")) {
                Result.success(body.authorizationUrl)
            } else {
                Result.failure(handleProtectedFailure(response))
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }
}
