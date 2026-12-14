package com.example.core.network

import android.os.SystemClock
import com.example.core.model.BackendConnectionState
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit

class BackendGateway {

    private val moshi: Moshi = Moshi.Builder()
        .addLast(KotlinJsonAdapterFactory())
        .build()

    fun validateWorkerUrl(rawUrl: String): Result<String> {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) {
            return Result.failure(IllegalArgumentException("Backend URL is empty."))
        }
        val parsed = trimmed.toHttpUrlOrNull()
            ?: return Result.failure(IllegalArgumentException("Enter a valid HTTPS URL (e.g. https://aci-worker.example.workers.dev)."))
        if (!parsed.isHttps) {
            return Result.failure(IllegalArgumentException("Only HTTPS Worker endpoints are permitted for secure communication."))
        }
        val normalized = trimmed.trimEnd('/') + "/"
        return Result.success(normalized)
    }

    private fun createApi(normalizedBaseUrl: String, timeoutSeconds: Int): AciBackendApi {
        val logging = HttpLoggingInterceptor().apply {
            level = HttpLoggingInterceptor.Level.BASIC
        }
        val client = OkHttpClient.Builder()
            .connectTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .readTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .writeTimeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            .addInterceptor(logging)
            .build()

        return Retrofit.Builder()
            .baseUrl(normalizedBaseUrl)
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi))
            .build()
            .create(AciBackendApi::class.java)
    }

    suspend fun probeHealth(rawUrl: String, timeoutSeconds: Int): BackendConnectionState =
        withContext(Dispatchers.IO) {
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
            val startMs = SystemClock.elapsedRealtime()
            try {
                val response = createApi(normalizedUrl, timeoutSeconds).getHealth()
                val latency = (SystemClock.elapsedRealtime() - startMs).coerceAtLeast(1L)
                if (response.isSuccessful) {
                    val body = response.body()
                    BackendConnectionState.Connected(
                        endpointUrl = normalizedUrl.trimEnd('/'),
                        latencyMs = latency,
                        workerVersion = body?.version,
                        d1Ready = body?.d1Ready,
                        r2Ready = body?.r2Ready,
                        checkedAtMillis = System.currentTimeMillis()
                    )
                } else {
                    BackendConnectionState.Error(
                        endpointUrl = normalizedUrl.trimEnd('/'),
                        httpCode = response.code(),
                        summary = "Worker returned HTTP ${response.code()}",
                        detail = response.message().ifBlank { "Endpoint did not accept /v1/health probe." },
                        retryable = response.code() >= 500 || response.code() == 429
                    )
                }
            } catch (io: IOException) {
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

    suspend fun sendChatTurn(
        rawUrl: String,
        timeoutSeconds: Int,
        prompt: String,
        attachedFileNames: List<String>
    ): Result<ChatTurnResponse> = withContext(Dispatchers.IO) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds)
                .postChatTurn(ChatTurnRequest(prompt = prompt, attachedFileNames = attachedFileNames))
            val body = response.body()
            if (response.isSuccessful && body != null) {
                Result.success(body)
            } else {
                Result.failure(
                    IllegalStateException("HTTP ${response.code()}: ${response.message().ifBlank { "Request failed" }}")
                )
            }
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun fetchCreations(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<List<CreationArtifact>> = withContext(Dispatchers.IO) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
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
                Result.failure(IllegalStateException("HTTP ${response.code()}: ${response.message()}"))
            }
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun fetchMemorySummary(
        rawUrl: String,
        timeoutSeconds: Int
    ): Result<MemoryCountsResponse> = withContext(Dispatchers.IO) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).getMemorySummary()
            val body = response.body()
            if (response.isSuccessful && body != null) {
                Result.success(body)
            } else {
                Result.failure(IllegalStateException("HTTP ${response.code()}: ${response.message()}"))
            }
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }

    suspend fun startDriveOAuth(
        rawUrl: String,
        timeoutSeconds: Int,
        slotIndex: Int
    ): Result<String> = withContext(Dispatchers.IO) {
        val validation = validateWorkerUrl(rawUrl)
        if (validation.isFailure) {
            return@withContext Result.failure(
                validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
            )
        }
        try {
            val response = createApi(validation.getOrThrow(), timeoutSeconds).startDriveOAuth(slotIndex)
            val body = response.body()
            if (response.isSuccessful && body != null && body.authorizationUrl.startsWith("https://")) {
                Result.success(body.authorizationUrl)
            } else {
                Result.failure(IllegalStateException("HTTP ${response.code()}: OAuth broker endpoint unavailable"))
            }
        } catch (ex: Exception) {
            Result.failure(ex)
        }
    }
}
