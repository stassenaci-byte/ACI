package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.HTTP
import retrofit2.http.Header
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

@JsonClass(generateAdapter = true)
data class HealthResponse(
    val status: String = "ok",
    val version: String? = null,
    @Json(name = "d1_ready") val d1Ready: Boolean? = null,
    @Json(name = "r2_ready") val r2Ready: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class AiConfigResponse(
    val provider: String = "gemini",
    val configured: Boolean = false,
    @Json(name = "default_model") val defaultModel: String = "gemini-2.5-flash",
    @Json(name = "allowed_models") val allowedModels: List<String> = emptyList(),
    @Json(name = "streaming_supported") val streamingSupported: Boolean = true,
    @Json(name = "structured_output_supported") val structuredOutputSupported: Boolean = true
)

@JsonClass(generateAdapter = true)
data class ChatDriveContextDto(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "file_ids") val fileIds: List<String> = emptyList(),
    @Json(name = "search_query") val searchQuery: String? = null,
    @Json(name = "max_files") val maxFiles: Int? = null,
    @Json(name = "include_multimodal") val includeMultimodal: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class ChatSaveToDriveDto(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String? = "text/markdown",
    @Json(name = "parent_id") val parentId: String? = null
)

@JsonClass(generateAdapter = true)
data class ChatSaveAsCreationDto(
    val title: String,
    val category: String = "document"
)

@JsonClass(generateAdapter = true)
data class ChatTurnRequest(
    val prompt: String,
    @Json(name = "attached_file_names") val attachedFileNames: List<String> = emptyList(),
    @Json(name = "conversation_id") val conversationId: String? = null,
    val model: String? = null,
    @Json(name = "system_instruction") val systemInstruction: String? = null,
    @Json(name = "response_mode") val responseMode: String? = null,
    @Json(name = "drive_context") val driveContext: ChatDriveContextDto? = null,
    @Json(name = "save_as_creation") val saveAsCreation: ChatSaveAsCreationDto? = null,
    @Json(name = "save_to_drive") val saveToDrive: ChatSaveToDriveDto? = null
)

@JsonClass(generateAdapter = true)
data class ChatUsageDto(
    @Json(name = "prompt_tokens") val promptTokens: Int = 0,
    @Json(name = "candidates_tokens") val candidatesTokens: Int = 0,
    @Json(name = "total_tokens") val totalTokens: Int = 0
)

@JsonClass(generateAdapter = true)
data class ChatTurnSourceDto(
    @Json(name = "source_type") val sourceType: String,
    @Json(name = "drive_slot_index") val driveSlotIndex: Int? = null,
    @Json(name = "drive_file_id") val driveFileId: String? = null,
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String? = null,
    @Json(name = "grounding_mode") val groundingMode: String = "",
    @Json(name = "excerpt_preview") val excerptPreview: String? = null
)

@JsonClass(generateAdapter = true)
data class SavedDriveFileSummaryDto(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "file_id") val fileId: String,
    val name: String,
    @Json(name = "web_view_link") val webViewLink: String? = null
)

@JsonClass(generateAdapter = true)
data class ChatTurnResponse(
    @Json(name = "turn_id") val turnId: String,
    val reply: String,
    @Json(name = "conversation_id") val conversationId: String? = null,
    val provider: String? = null,
    val model: String? = null,
    @Json(name = "finish_reason") val finishReason: String? = null,
    val usage: ChatUsageDto? = null,
    @Json(name = "latency_ms") val latencyMs: Long? = null,
    val sources: List<ChatTurnSourceDto> = emptyList(),
    val warnings: List<String> = emptyList(),
    @Json(name = "saved_drive_file") val savedDriveFile: SavedDriveFileSummaryDto? = null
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
    @Json(name = "slot_code") val slotCode: String? = null,
    @Json(name = "linked_email") val linkedEmail: String? = null,
    @Json(name = "display_label") val displayLabel: String? = null,
    val linked: Boolean = false,
    val status: String? = null,
    @Json(name = "status_note") val statusNote: String? = null,
    @Json(name = "access_mode") val accessMode: String? = null,
    @Json(name = "can_write") val canWrite: Boolean = false,
    @Json(name = "last_synced_at") val lastSyncedAt: Long? = null,
    @Json(name = "indexed_file_count") val indexedFileCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class DriveSlotsResponse(
    val slots: List<DriveSlotDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class DriveOAuthStartRequest(
    @Json(name = "access_mode") val accessMode: String = "readonly"
)

@JsonClass(generateAdapter = true)
data class OAuthStartResponse(
    @Json(name = "authorization_url") val authorizationUrl: String,
    @Json(name = "slot_index") val slotIndex: Int? = null,
    @Json(name = "access_mode") val accessMode: String? = null
)

@JsonClass(generateAdapter = true)
data class DriveDisconnectResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val status: String,
    val disconnected: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveRefreshResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val status: String,
    @Json(name = "access_mode") val accessMode: String? = null
)

@JsonClass(generateAdapter = true)
data class DriveStorageQuotaDto(
    val limitBytes: Long? = null,
    val usageBytes: Long? = null,
    val usageInDriveBytes: Long? = null,
    val usageInDriveTrashBytes: Long? = null
)

@JsonClass(generateAdapter = true)
data class DriveAccountDetailsDto(
    val displayName: String? = null,
    val emailAddress: String? = null,
    val photoLink: String? = null,
    val storageQuota: DriveStorageQuotaDto? = null
)

@JsonClass(generateAdapter = true)
data class DriveAccountAboutResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val account: DriveAccountDetailsDto
)

@JsonClass(generateAdapter = true)
data class DriveFileDto(
    val id: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long = 0L,
    val parents: List<String> = emptyList(),
    val modifiedTime: String? = null,
    val webViewLink: String? = null,
    val isFolder: Boolean = false,
    val isGoogleWorkspaceDoc: Boolean = false,
    val exportFormats: List<String> = emptyList(),
    val contentCategory: String = "binary_other",
    val canEdit: Boolean = false,
    val canDelete: Boolean = false,
    val canRename: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveFileListResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val files: List<DriveFileDto> = emptyList(),
    @Json(name = "next_page_token") val nextPageToken: String? = null,
    @Json(name = "incomplete_search") val incompleteSearch: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveCreateFolderRequest(
    val name: String,
    @Json(name = "parent_id") val parentId: String? = null
)

@JsonClass(generateAdapter = true)
data class DriveFolderResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val folder: DriveFileDto
)

@JsonClass(generateAdapter = true)
data class DriveFileMutationResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val file: DriveFileDto
)

@JsonClass(generateAdapter = true)
data class DriveStartResumableUploadRequest(
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String,
    @Json(name = "total_size_bytes") val totalSizeBytes: Long,
    @Json(name = "parent_id") val parentId: String? = null
)

@JsonClass(generateAdapter = true)
data class DriveStartResumableUploadResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "upload_session_id") val uploadSessionId: String,
    @Json(name = "total_size_bytes") val totalSizeBytes: Long,
    @Json(name = "expires_at") val expiresAt: Long
)

@JsonClass(generateAdapter = true)
data class DriveResumableChunkResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val completed: Boolean = false,
    @Json(name = "bytes_uploaded") val bytesUploaded: Long = 0L,
    val file: DriveFileDto? = null
)

@JsonClass(generateAdapter = true)
data class DriveUpdateFileRequest(
    val name: String? = null,
    val description: String? = null,
    @Json(name = "add_parent_id") val addParentId: String? = null,
    @Json(name = "remove_parent_id") val removeParentId: String? = null
)

@JsonClass(generateAdapter = true)
data class DriveDeleteFileRequest(
    val confirm: Boolean = true,
    @Json(name = "confirm_file_id") val confirmFileId: String,
    val permanent: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveDeleteFileResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    @Json(name = "file_id") val fileId: String,
    val deleted: Boolean = false,
    val mode: String = "trashed"
)

@JsonClass(generateAdapter = true)
data class DriveSyncRequest(
    val mode: String = "auto"
)

@JsonClass(generateAdapter = true)
data class DriveSyncResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val mode: String,
    @Json(name = "files_indexed_or_updated") val filesIndexedOrUpdated: Int = 0,
    @Json(name = "files_removed") val filesRemoved: Int = 0,
    @Json(name = "total_active_indexed") val totalActiveIndexed: Int = 0,
    @Json(name = "synced_at") val syncedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class DriveIngestRequest(
    @Json(name = "persist_knowledge") val persistKnowledge: Boolean = false,
    @Json(name = "include_multimodal_inline") val includeMultimodalInline: Boolean = false
)

@JsonClass(generateAdapter = true)
data class DriveIngestionSummaryDto(
    @Json(name = "file_id") val fileId: String,
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String,
    @Json(name = "content_category") val contentCategory: String,
    @Json(name = "size_bytes") val sizeBytes: Long,
    @Json(name = "extraction_status") val extractionStatus: String,
    @Json(name = "intelligence_status") val intelligenceStatus: String,
    @Json(name = "text_excerpt") val textExcerpt: String? = null,
    @Json(name = "limitations_note") val limitationsNote: String? = null,
    @Json(name = "archive_entries") val archiveEntries: List<Map<String, Any>> = emptyList()
)

@JsonClass(generateAdapter = true)
data class DriveIngestResponse(
    @Json(name = "slot_index") val slotIndex: Int,
    val ingestion: DriveIngestionSummaryDto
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
 * Retrofit contract for ACI's Cloudflare Workers + D1 + R2 + Google Connector backend.
 * Authentication, Google OAuth tokens, and Gemini API keys remain strictly server-side.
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

    @GET("v1/ai/config")
    suspend fun getAiConfig(): Response<AiConfigResponse>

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

    @POST("v1/drive/slots/{slotIndex}/oauth/start")
    suspend fun startDriveOAuthWithMode(
        @Path("slotIndex") slotIndex: Int,
        @Body request: DriveOAuthStartRequest
    ): Response<OAuthStartResponse>

    @POST("v1/drive/slots/{slotIndex}/refresh")
    suspend fun refreshDriveSlot(@Path("slotIndex") slotIndex: Int): Response<DriveRefreshResponse>

    @POST("v1/drive/slots/{slotIndex}/disconnect")
    suspend fun disconnectDriveSlot(@Path("slotIndex") slotIndex: Int): Response<DriveDisconnectResponse>

    @GET("v1/drive/slots/{slotIndex}/account")
    suspend fun getDriveAccountAbout(@Path("slotIndex") slotIndex: Int): Response<DriveAccountAboutResponse>

    @GET("v1/drive/slots/{slotIndex}/files")
    suspend fun listDriveFiles(
        @Path("slotIndex") slotIndex: Int,
        @Query("folder_id") folderId: String? = null,
        @Query("q") query: String? = null,
        @Query("mime_type") mimeType: String? = null,
        @Query("page_size") pageSize: Int = 30,
        @Query("page_token") pageToken: String? = null
    ): Response<DriveFileListResponse>

    @POST("v1/drive/slots/{slotIndex}/files/folders")
    suspend fun createDriveFolder(
        @Path("slotIndex") slotIndex: Int,
        @Body request: DriveCreateFolderRequest
    ): Response<DriveFolderResponse>

    @Multipart
    @POST("v1/drive/slots/{slotIndex}/files/upload")
    suspend fun uploadDriveFileMultipart(
        @Path("slotIndex") slotIndex: Int,
        @Part file: MultipartBody.Part,
        @Part("file_name") fileName: RequestBody,
        @Part("mime_type") mimeType: RequestBody,
        @Part("parent_id") parentId: RequestBody? = null
    ): Response<DriveFileMutationResponse>

    @POST("v1/drive/slots/{slotIndex}/files/upload/resumable/start")
    suspend fun startDriveResumableUpload(
        @Path("slotIndex") slotIndex: Int,
        @Body request: DriveStartResumableUploadRequest
    ): Response<DriveStartResumableUploadResponse>

    @PUT("v1/drive/slots/{slotIndex}/files/upload/resumable/{sessionId}")
    suspend fun uploadDriveResumableChunk(
        @Path("slotIndex") slotIndex: Int,
        @Path("sessionId") sessionId: String,
        @Header("Content-Range") contentRange: String,
        @Body chunk: RequestBody
    ): Response<DriveResumableChunkResponse>

    @Streaming
    @GET("v1/drive/slots/{slotIndex}/files/{fileId}/download")
    suspend fun downloadDriveFile(
        @Path("slotIndex") slotIndex: Int,
        @Path("fileId") fileId: String,
        @Query("export_mime_type") exportMimeType: String? = null
    ): Response<ResponseBody>

    @PATCH("v1/drive/slots/{slotIndex}/files/{fileId}")
    suspend fun updateDriveFile(
        @Path("slotIndex") slotIndex: Int,
        @Path("fileId") fileId: String,
        @Body request: DriveUpdateFileRequest
    ): Response<DriveFileMutationResponse>

    @HTTP(method = "DELETE", path = "v1/drive/slots/{slotIndex}/files/{fileId}", hasBody = true)
    suspend fun deleteDriveFile(
        @Path("slotIndex") slotIndex: Int,
        @Path("fileId") fileId: String,
        @Body request: DriveDeleteFileRequest
    ): Response<DriveDeleteFileResponse>

    @POST("v1/drive/slots/{slotIndex}/files/{fileId}/ingest")
    suspend fun ingestDriveFile(
        @Path("slotIndex") slotIndex: Int,
        @Path("fileId") fileId: String,
        @Body request: DriveIngestRequest
    ): Response<DriveIngestResponse>

    @POST("v1/drive/slots/{slotIndex}/sync")
    suspend fun syncDriveSlot(
        @Path("slotIndex") slotIndex: Int,
        @Body request: DriveSyncRequest
    ): Response<DriveSyncResponse>

    @POST("v1/files/presign")
    suspend fun presignUpload(@Body request: PresignUploadRequest): Response<PresignUploadResponse>
}
