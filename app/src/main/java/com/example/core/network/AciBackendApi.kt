package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path

@JsonClass(generateAdapter = true)
data class HealthResponse(
    val status: String = "ok",
    val version: String? = null,
    @Json(name = "d1_ready") val d1Ready: Boolean? = null,
    @Json(name = "r2_ready") val r2Ready: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class ChatTurnRequest(
    val prompt: String,
    @Json(name = "attached_file_names") val attachedFileNames: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ChatTurnResponse(
    @Json(name = "turn_id") val turnId: String,
    val reply: String
)

@JsonClass(generateAdapter = true)
data class CreationDto(
    val id: String,
    val title: String,
    val category: String,
    val summary: String,
    @Json(name = "r2_key") val r2Key: String? = null,
    @Json(name = "updated_at") val updatedAtMillis: Long = 0L
)

@JsonClass(generateAdapter = true)
data class CreationsResponse(
    val items: List<CreationDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class MemoryCountsResponse(
    val episodic: Int = 0,
    val semantic: Int = 0,
    val procedural: Int = 0
)

@JsonClass(generateAdapter = true)
data class DriveSlotDto(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "linked_email") val linkedEmail: String? = null,
    @Json(name = "display_label") val displayLabel: String? = null,
    val linked: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveSlotsResponse(
    val slots: List<DriveSlotDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class OAuthStartResponse(
    @Json(name = "authorization_url") val authorizationUrl: String
)

@JsonClass(generateAdapter = true)
data class PresignUploadRequest(
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String,
    @Json(name = "size_bytes") val sizeBytes: Long
)

@JsonClass(generateAdapter = true)
data class PresignUploadResponse(
    @Json(name = "upload_url") val uploadUrl: String,
    @Json(name = "r2_key") val r2Key: String
)

@JsonClass(generateAdapter = true)
data class OwnerBootstrapRequest(
    val email: String,
    val password: String,
    @Json(name = "bootstrap_secret") val bootstrapSecret: String,
    @Json(name = "display_name") val displayName: String? = null,
    @Json(name = "device_label") val deviceLabel: String? = null
)

@JsonClass(generateAdapter = true)
data class OwnerLoginRequest(
    val email: String,
    val password: String,
    @Json(name = "device_label") val deviceLabel: String? = null
)

@JsonClass(generateAdapter = true)
data class OwnerDto(
    val id: String,
    val email: String,
    @Json(name = "display_name") val displayName: String
)

@JsonClass(generateAdapter = true)
data class OwnerAuthResponse(
    val owner: OwnerDto,
    @Json(name = "session_token") val sessionToken: String,
    @Json(name = "expires_at") val expiresAt: Long
)

@JsonClass(generateAdapter = true)
data class OwnerSessionStatusResponse(
    val owner: OwnerDto,
    @Json(name = "session_id") val sessionId: String
)

@JsonClass(generateAdapter = true)
data class OwnerLogoutResponse(
    val revoked: Boolean = false
)

@JsonClass(generateAdapter = true)
data class BackendErrorResponse(
    val error: String? = null,
    val code: String? = null,
    val message: String? = null
)

/**
 * Retrofit contract for ACI's Cloudflare Workers + D1 + R2 backend.
 * Authentication and OAuth token exchanges are brokered server-side by the Worker;
 * no secrets or client credentials are embedded in the Android client.
 */
interface AciBackendApi {
    @GET("v1/health")
    suspend fun getHealth(): Response<HealthResponse>

    @POST("v1/owner/bootstrap")
    suspend fun bootstrapOwner(@Body request: OwnerBootstrapRequest): Response<OwnerAuthResponse>

    @POST("v1/owner/login")
    suspend fun loginOwner(@Body request: OwnerLoginRequest): Response<OwnerAuthResponse>

    @GET("v1/owner/session")
    suspend fun getOwnerSession(): Response<OwnerSessionStatusResponse>

    @POST("v1/owner/logout")
    suspend fun logoutOwner(): Response<OwnerLogoutResponse>

    @POST("v1/chat/turns")
    suspend fun postChatTurn(@Body request: ChatTurnRequest): Response<ChatTurnResponse>

    @GET("v1/creations")
    suspend fun getCreations(): Response<CreationsResponse>

    @GET("v1/memory/summary")
    suspend fun getMemorySummary(): Response<MemoryCountsResponse>

    @GET("v1/drive/slots")
    suspend fun getDriveSlots(): Response<DriveSlotsResponse>

    @POST("v1/drive/slots/{slotIndex}/oauth/start")
    suspend fun startDriveOAuth(@Path("slotIndex") slotIndex: Int): Response<OAuthStartResponse>

    @POST("v1/files/presign")
    suspend fun presignUpload(@Body request: PresignUploadRequest): Response<PresignUploadResponse>
}
