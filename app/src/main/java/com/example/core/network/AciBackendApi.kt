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
import retrofit2.http.Url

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
    @Json(name = "default_model") val defaultModel: String = "gemini-3.5-flash-lite",
    @Json(name = "allowed_models") val allowedModels: List<String> = emptyList(),
    @Json(name = "streaming_supported") val streamingSupported: Boolean = true,
    @Json(name = "structured_output_supported") val structuredOutputSupported: Boolean = true,
    val openai: AiOpenAiConfigDto? = null,
    @Json(name = "ai_settings") val aiSettings: AiSpendingSettingsDto? = null,
    @Json(name = "usage_today") val usageToday: AiUsageTotalsDto? = null,
    val providers: List<AiProviderDescriptorDto> = emptyList()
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
    @Json(name = "client_message_id") val clientMessageId: String? = null,
    @Json(name = "auto_retrieve_memory") val autoRetrieveMemory: Boolean = true,
    val model: String? = null,
    @Json(name = "preferred_provider") val preferredProvider: String? = null,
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
data class SelfEvaluationDto(
    val id: String = "",
    @Json(name = "overall_score") val overallScore: Int = 0,
    @Json(name = "completeness_score") val completenessScore: Int = 0,
    @Json(name = "evidence_score") val evidenceScore: Int = 0,
    @Json(name = "risk_score") val riskScore: Int = 0,
    val verdict: String = "acceptable",
    val flags: List<String> = emptyList(),
    val issues: List<String> = emptyList(),
    @Json(name = "linked_proposal_id") val linkedProposalId: String? = null
)

@JsonClass(generateAdapter = true)
data class ChatRetrievedImageDto(
    val id: String,
    val title: String,
    @Json(name = "thumbnail_url") val thumbnailUrl: String,
    @Json(name = "original_url") val originalUrl: String,
    @Json(name = "source_page_url") val sourcePageUrl: String,
    @Json(name = "source_name") val sourceName: String = "",
    val provider: String = "",
    val creator: String? = null,
    val license: String = "",
    val attribution: String = "",
    val width: Int? = null,
    val height: Int? = null,
    @Json(name = "commercial_friendly") val commercialFriendly: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ChatToolInvocationDto(
    val tool: String,
    val status: String,
    val summary: String,
    @Json(name = "error_code") val errorCode: String? = null
)

@JsonClass(generateAdapter = true)
data class ChatTurnResponse(
    @Json(name = "turn_id") val turnId: String,
    val reply: String,
    @Json(name = "conversation_id") val conversationId: String? = null,
    @Json(name = "client_message_id") val clientMessageId: String? = null,
    val deduplicated: Boolean = false,
    val provider: String? = null,
    val model: String? = null,
    @Json(name = "finish_reason") val finishReason: String? = null,
    val usage: ChatUsageDto? = null,
    @Json(name = "latency_ms") val latencyMs: Long? = null,
    val sources: List<ChatTurnSourceDto> = emptyList(),
    val warnings: List<String> = emptyList(),
    @Json(name = "saved_drive_file") val savedDriveFile: SavedDriveFileSummaryDto? = null,
    @Json(name = "self_evaluation") val selfEvaluation: SelfEvaluationDto? = null,
    @Json(name = "retrieved_memory_count") val retrievedMemoryCount: Int = 0,
    @Json(name = "quarantined_memory_count") val quarantinedMemoryCount: Int = 0,
    @Json(name = "retrieved_images") val retrievedImages: List<ChatRetrievedImageDto> = emptyList(),
    @Json(name = "tool_invocations") val toolInvocations: List<ChatToolInvocationDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ConversationSummaryDto(
    val id: String,
    val title: String? = null,
    @Json(name = "default_model") val defaultModel: String? = null,
    @Json(name = "turn_count") val turnCount: Int = 0,
    @Json(name = "last_message_preview") val lastMessagePreview: String? = null,
    @Json(name = "archived_at") val archivedAt: Long? = null,
    @Json(name = "created_at") val createdAt: Long = 0L,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ConversationsListResponse(
    val conversations: List<ConversationSummaryDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ConversationTurnHistoryDto(
    val id: String,
    @Json(name = "client_message_id") val clientMessageId: String? = null,
    val role: String,
    val content: String,
    val provider: String? = null,
    val model: String? = null,
    @Json(name = "finish_reason") val finishReason: String? = null,
    val usage: ChatUsageDto? = null,
    @Json(name = "latency_ms") val latencyMs: Long? = null,
    @Json(name = "created_at") val createdAt: Long = 0L,
    @Json(name = "self_evaluation") val selfEvaluation: SelfEvaluationDto? = null,
    val sources: List<ChatTurnSourceDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ConversationTurnsResponse(
    val conversation: ConversationSummaryDto,
    val turns: List<ConversationTurnHistoryDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class UpdateConversationRequest(
    val title: String? = null,
    val archived: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class UpdateConversationResponse(
    val conversation: ConversationSummaryDto
)

@JsonClass(generateAdapter = true)
data class DeleteConversationResponse(
    val deleted: Boolean = false,
    val id: String = ""
)

@JsonClass(generateAdapter = true)
data class MemoryItemDto(
    val id: String,
    @Json(name = "memory_type") val memoryType: String,
    val title: String,
    val content: String,
    @Json(name = "source_type") val sourceType: String = "owner_input",
    @Json(name = "source_ref") val sourceRef: String? = null,
    @Json(name = "source_url") val sourceUrl: String? = null,
    val confidence: Int = 70,
    @Json(name = "verification_status") val verificationStatus: String = "unverified",
    @Json(name = "freshness_status") val freshnessStatus: String? = null,
    @Json(name = "published_at") val publishedAt: Long? = null,
    @Json(name = "retrieved_at") val retrievedAt: Long? = null,
    @Json(name = "last_verified_at") val lastVerifiedAt: Long? = null,
    @Json(name = "expires_at") val expiresAt: Long? = null,
    @Json(name = "revision_number") val revisionNumber: Int = 1,
    @Json(name = "last_refresh_error") val lastRefreshError: String? = null,
    val tags: List<String> = emptyList(),
    @Json(name = "archived_at") val archivedAt: Long? = null,
    @Json(name = "created_at") val createdAt: Long = 0L,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class MemoryItemsResponse(
    val items: List<MemoryItemDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class MemoryItemMutationResponse(
    val item: MemoryItemDto
)

@JsonClass(generateAdapter = true)
data class CreateMemoryItemRequest(
    @Json(name = "memory_type") val memoryType: String,
    val title: String,
    val content: String,
    @Json(name = "source_type") val sourceType: String = "owner_input",
    @Json(name = "source_ref") val sourceRef: String? = null,
    val confidence: Int = 70,
    @Json(name = "verification_status") val verificationStatus: String = "unverified",
    val tags: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class UpdateMemoryItemRequest(
    @Json(name = "memory_type") val memoryType: String? = null,
    val title: String? = null,
    val content: String? = null,
    @Json(name = "source_ref") val sourceRef: String? = null,
    val confidence: Int? = null,
    @Json(name = "verification_status") val verificationStatus: String? = null,
    val tags: List<String>? = null,
    val archived: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class ArchiveMemoryItemResponse(
    val archived: Boolean = false,
    val id: String = ""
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
    val procedural: Int = 0,
    @Json(name = "personal_memory") val personalMemory: Int = 0,
    @Json(name = "project_knowledge") val projectKnowledge: Int = 0,
    @Json(name = "learned_procedure") val learnedProcedure: Int = 0,
    @Json(name = "verified_improvement") val verifiedImprovement: Int = 0,
    @Json(name = "total_memories") val totalMemories: Int = 0,
    @Json(name = "conversation_count") val conversationCount: Int = 0,
    @Json(name = "evaluations_count") val evaluationsCount: Int = 0,
    @Json(name = "weak_evaluations_count") val weakEvaluationsCount: Int = 0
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
    @Json(name = "indexed_file_count") val indexedFileCount: Int = 0,
    @Json(name = "token_health") val tokenHealth: String? = null,
    @Json(name = "last_refreshed_at") val lastRefreshedAt: Long? = null,
    @Json(name = "token_expires_at") val tokenExpiresAt: Long? = null,
    @Json(name = "last_refresh_error_code") val lastRefreshErrorCode: String? = null,
    @Json(name = "last_refresh_error") val lastRefreshError: String? = null,
    @Json(name = "sync_status") val syncStatus: String? = null,
    @Json(name = "sync_has_more_pages") val syncHasMorePages: Boolean = false,
    @Json(name = "sync_pages_processed") val syncPagesProcessed: Int = 0,
    @Json(name = "sync_last_error") val syncLastError: String? = null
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
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    @Json(name = "sync_status") val syncStatus: String = "completed",
    @Json(name = "has_more_pages") val hasMorePages: Boolean = false,
    @Json(name = "pages_processed") val pagesProcessed: Int = 0,
    @Json(name = "total_pages_processed") val totalPagesProcessed: Int = 0,
    @Json(name = "resumed_from_checkpoint") val resumedFromCheckpoint: Boolean = false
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
data class RemoteFileDto(
    val id: String,
    @Json(name = "source_type") val sourceType: String = "android_upload",
    @Json(name = "drive_slot_index") val driveSlotIndex: Int? = null,
    @Json(name = "drive_file_id") val driveFileId: String? = null,
    @Json(name = "r2_bucket") val r2Bucket: String = "ORIGINAL_FILES",
    @Json(name = "r2_key") val r2Key: String = "",
    @Json(name = "original_filename") val originalFilename: String,
    @Json(name = "mime_type") val mimeType: String = "application/octet-stream",
    @Json(name = "size_bytes") val sizeBytes: Long = 0L,
    @Json(name = "sha256_hex") val sha256Hex: String? = null,
    @Json(name = "processing_status") val processingStatus: String = "ingested",
    @Json(name = "processing_error") val processingError: String? = null,
    @Json(name = "created_at") val createdAt: Long = 0L,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class RemoteFilesListResponse(
    val items: List<RemoteFileDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class RemoteFileMutationResponse(
    val file: RemoteFileDto
)

@JsonClass(generateAdapter = true)
data class RemoteFileDeleteRequest(
    val confirm: Boolean = true,
    @Json(name = "confirm_file_id") val confirmFileId: String
)

@JsonClass(generateAdapter = true)
data class RemoteFileDeleteResponse(
    val deleted: Boolean = false,
    @Json(name = "file_id") val fileId: String,
    @Json(name = "r2_bucket") val r2Bucket: String? = null,
    @Json(name = "r2_key") val r2Key: String? = null
)

@JsonClass(generateAdapter = true)
data class StorageBucketHealthDto(
    val bound: Boolean = false,
    val reachable: Boolean = false,
    @Json(name = "object_count") val objectCount: Int = 0,
    @Json(name = "total_bytes") val totalBytes: Long = 0L,
    val error: String? = null
)

@JsonClass(generateAdapter = true)
data class StorageD1SummaryDto(
    @Json(name = "total_files") val totalFiles: Int = 0,
    @Json(name = "ingested_or_indexed") val ingestedOrIndexed: Int = 0,
    @Json(name = "pending_count") val pendingCount: Int = 0,
    @Json(name = "stale_pending_count") val stalePendingCount: Int = 0,
    @Json(name = "failed_count") val failedCount: Int = 0,
    @Json(name = "quarantined_count") val quarantinedCount: Int = 0,
    @Json(name = "total_creations") val totalCreations: Int = 0,
    @Json(name = "missing_creation_artifacts") val missingCreationArtifacts: Int = 0
)

@JsonClass(generateAdapter = true)
data class StorageAnomaliesDto(
    @Json(name = "missing_r2_file_ids") val missingR2FileIds: List<String> = emptyList(),
    @Json(name = "orphaned_r2_keys") val orphanedR2Keys: List<Map<String, Any>> = emptyList(),
    @Json(name = "expired_temp_keys") val expiredTempKeys: List<String> = emptyList(),
    @Json(name = "duplicate_groups") val duplicateGroups: List<Map<String, Any>> = emptyList(),
    @Json(name = "stale_drive_sync_slots") val staleDriveSyncSlots: List<Int> = emptyList(),
    @Json(name = "expired_drive_upload_session_ids") val expiredDriveUploadSessionIds: List<String> = emptyList(),
    @Json(name = "stale_locked_job_ids") val staleLockedJobIds: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class StorageHealthResponse(
    @Json(name = "checked_at") val checkedAt: Long = 0L,
    @Json(name = "health_status") val healthStatus: String = "healthy",
    val buckets: Map<String, StorageBucketHealthDto> = emptyMap(),
    @Json(name = "d1_summary") val d1Summary: StorageD1SummaryDto = StorageD1SummaryDto(),
    val anomalies: StorageAnomaliesDto = StorageAnomaliesDto(),
    val warnings: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class StorageMaintenanceActionsDto(
    @Json(name = "cleaned_expired_temp_count") val cleanedExpiredTempCount: Int = 0,
    @Json(name = "cleaned_d1_temp_rows") val cleanedD1TempRows: Int = 0,
    @Json(name = "recovered_file_ids") val recoveredFileIds: List<String> = emptyList(),
    @Json(name = "stale_pending_marked_failed_ids") val stalePendingMarkedFailedIds: List<String> = emptyList(),
    @Json(name = "quarantined_file_ids") val quarantinedFileIds: List<String> = emptyList(),
    @Json(name = "rebuilt_derived_file_ids") val rebuiltDerivedFileIds: List<String> = emptyList(),
    @Json(name = "expired_drive_upload_sessions_closed") val expiredDriveUploadSessionsClosed: Int = 0,
    @Json(name = "stale_drive_sync_slots_reset") val staleDriveSyncSlotsReset: Int = 0,
    @Json(name = "reclaimed_stale_job_ids") val reclaimedStaleJobIds: List<String> = emptyList(),
    @Json(name = "orphaned_r2_preserved_count") val orphanedR2PreservedCount: Int = 0,
    @Json(name = "duplicate_groups_detected") val duplicateGroupsDetected: Int = 0
)

@JsonClass(generateAdapter = true)
data class StorageMaintenanceResponse(
    @Json(name = "job_id") val jobId: String,
    @Json(name = "execution_id") val executionId: String,
    @Json(name = "ran_at") val ranAt: Long = 0L,
    val actions: StorageMaintenanceActionsDto = StorageMaintenanceActionsDto(),
    val warnings: List<String> = emptyList(),
    @Json(name = "episodic_record_id") val episodicRecordId: String = "",
    @Json(name = "procedural_policies_updated") val proceduralPoliciesUpdated: List<String> = emptyList(),
    @Json(name = "post_check_health") val postCheckHealth: StorageHealthResponse = StorageHealthResponse()
)

@JsonClass(generateAdapter = true)
data class StorageAuditRecordDto(
    val id: String,
    val layer: String = "episodic",
    val title: String,
    @Json(name = "content_summary") val contentSummary: String = "",
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class StorageAuditJobDto(
    val id: String,
    val jobType: String = "",
    val status: String = ""
)

@JsonClass(generateAdapter = true)
data class StorageAuditResponse(
    @Json(name = "episodic_events") val episodicEvents: List<StorageAuditRecordDto> = emptyList(),
    @Json(name = "procedural_policies") val proceduralPolicies: List<StorageAuditRecordDto> = emptyList(),
    @Json(name = "recent_maintenance_jobs") val recentMaintenanceJobs: List<StorageAuditJobDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class PresignUploadRequest(
    @Json(name = "file_name") val fileName: String,
    @Json(name = "mime_type") val mimeType: String,
    @Json(name = "size_bytes") val sizeBytes: Long,
    val bucket: String = "ORIGINAL_FILES",
    @Json(name = "expires_in_seconds") val expiresInSeconds: Int? = null
)

@JsonClass(generateAdapter = true)
data class PresignUploadResponse(
    @Json(name = "file_id") val fileId: String = "",
    @Json(name = "r2_bucket") val r2Bucket: String = "ORIGINAL_FILES",
    @Json(name = "upload_url") val uploadUrl: String,
    @Json(name = "r2_key") val r2Key: String,
    val method: String = "PUT",
    @Json(name = "expires_at") val expiresAt: Long = 0L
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

    @GET("v1/chat/conversations")
    suspend fun listConversations(
        @Query("q") query: String? = null,
        @Query("include_archived") includeArchived: Boolean? = null,
        @Query("limit") limit: Int = 40
    ): Response<ConversationsListResponse>

    @GET("v1/chat/conversations/{conversationId}/turns")
    suspend fun getConversationTurns(
        @Path("conversationId") conversationId: String
    ): Response<ConversationTurnsResponse>

    @PATCH("v1/chat/conversations/{conversationId}")
    suspend fun updateConversation(
        @Path("conversationId") conversationId: String,
        @Body request: UpdateConversationRequest
    ): Response<UpdateConversationResponse>

    @HTTP(method = "DELETE", path = "v1/chat/conversations/{conversationId}")
    suspend fun deleteConversation(
        @Path("conversationId") conversationId: String
    ): Response<DeleteConversationResponse>

    @GET("v1/creations")
    suspend fun getCreations(): Response<CreationsResponse>

    @GET("v1/memory/summary")
    suspend fun getMemorySummary(): Response<MemoryCountsResponse>

    @GET("v1/memory/items")
    suspend fun listMemoryItems(
        @Query("type") type: String? = null,
        @Query("q") query: String? = null,
        @Query("limit") limit: Int = 80
    ): Response<MemoryItemsResponse>

    @POST("v1/memory/items")
    suspend fun createMemoryItem(
        @Body request: CreateMemoryItemRequest
    ): Response<MemoryItemMutationResponse>

    @PATCH("v1/memory/items/{itemId}")
    suspend fun updateMemoryItem(
        @Path("itemId") itemId: String,
        @Body request: UpdateMemoryItemRequest
    ): Response<MemoryItemMutationResponse>

    @HTTP(method = "DELETE", path = "v1/memory/items/{itemId}")
    suspend fun archiveMemoryItem(
        @Path("itemId") itemId: String
    ): Response<ArchiveMemoryItemResponse>

    @GET("v1/memory/freshness/status")
    suspend fun getKnowledgeFreshnessStatus(): Response<KnowledgeFreshnessStatusResponse>

    @POST("v1/memory/freshness/retrieve")
    suspend fun retrieveLiveKnowledge(
        @Body request: LiveRetrieveRequest
    ): Response<LiveRetrieveResponse>

    @POST("v1/memory/freshness/refresh")
    suspend fun refreshOutdatedKnowledge(
        @Body request: RefreshOutdatedRequest = RefreshOutdatedRequest()
    ): Response<RefreshOutdatedResponse>

    @GET("v1/memory/items/{itemId}/versions")
    suspend fun getMemoryItemVersions(
        @Path("itemId") itemId: String
    ): Response<MemoryVersionsResponse>

    @GET("v1/knowledge")
    suspend fun listGitHubKnowledge(): Response<GitHubKnowledgeListResponse>

    @GET("v1/knowledge/read")
    suspend fun readGitHubKnowledge(@Query("path") path: String): Response<GitHubKnowledgeReadResponse>

    @PUT("v1/knowledge")
    suspend fun writeGitHubKnowledge(@Body request: GitHubKnowledgeWriteRequest): Response<GitHubKnowledgeWriteResponse>

    @GET("v1/updates/latest")
    suspend fun checkLatestUpdate(
        @Query("current_version_code") currentVersionCode: Int
    ): Response<UpdateCheckResponse>

    @Streaming
    @GET("v1/updates/download/{tag}")
    suspend fun downloadUpdateApk(
        @Path("tag") tag: String
    ): Response<ResponseBody>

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

    @GET("v1/files")
    suspend fun listRemoteFiles(
        @Query("bucket") bucket: String? = null,
        @Query("limit") limit: Int = 100
    ): Response<RemoteFilesListResponse>

    @POST("v1/files/presign")
    suspend fun presignUpload(@Body request: PresignUploadRequest): Response<PresignUploadResponse>

    @PUT
    suspend fun putPresignedUpload(
        @Url uploadUrl: String,
        @Header("Content-Type") contentType: String,
        @Body body: RequestBody
    ): Response<RemoteFileMutationResponse>

    @Multipart
    @POST("v1/files/upload")
    suspend fun directUploadFile(
        @Part file: MultipartBody.Part,
        @Part("file_name") fileName: RequestBody,
        @Part("mime_type") mimeType: RequestBody,
        @Part("bucket") bucket: RequestBody? = null
    ): Response<RemoteFileMutationResponse>

    @Streaming
    @GET("v1/files/{fileId}/download")
    suspend fun downloadRemoteFile(@Path("fileId") fileId: String): Response<ResponseBody>

    @HTTP(method = "DELETE", path = "v1/files/{fileId}", hasBody = true)
    suspend fun deleteRemoteFile(
        @Path("fileId") fileId: String,
        @Body request: RemoteFileDeleteRequest
    ): Response<RemoteFileDeleteResponse>

    @Streaming
    @GET("v1/creations/{creationId}/download")
    suspend fun downloadCreationArtifact(
        @Path("creationId") creationId: String,
        @Query("version") version: Int? = null
    ): Response<ResponseBody>

    @GET("v1/storage/status")
    suspend fun getStorageStatus(): Response<StorageHealthResponse>

    @POST("v1/storage/maintain")
    suspend fun runStorageMaintenance(): Response<StorageMaintenanceResponse>

    @GET("v1/storage/audit")
    suspend fun getStorageAudit(): Response<StorageAuditResponse>

    @GET("v1/improvements/status")
    suspend fun getImprovementStatus(): Response<ImprovementStatusResponse>

    @POST("v1/improvements/analyze")
    suspend fun analyzeImprovements(
        @Body request: ImprovementAnalyzeRequest
    ): Response<ImprovementAnalyzeResponse>

    @POST("v1/improvements/cycle")
    suspend fun runImprovementCycle(
        @Body request: ImprovementCycleRequest = ImprovementCycleRequest()
    ): Response<ImprovementCycleResponse>

    @GET("v1/improvements/capabilities")
    suspend fun listImprovementCapabilities(): Response<ImprovementCapabilitiesResponse>

    @GET("v1/improvements/proposals")
    suspend fun listImprovementProposals(
        @Query("status") status: String? = null,
        @Query("limit") limit: Int = 50
    ): Response<ImprovementProposalsResponse>

    @GET("v1/improvements/proposals/{proposalId}")
    suspend fun getImprovementProposalDetail(
        @Path("proposalId") proposalId: String
    ): Response<ImprovementProposalDetailResponse>

    @POST("v1/improvements/proposals/{proposalId}/plan")
    suspend fun planImprovementProposal(
        @Path("proposalId") proposalId: String
    ): Response<ImprovementPlanResponse>

    @POST("v1/improvements/proposals/{proposalId}/generate")
    suspend fun generateImprovementCodeChange(
        @Path("proposalId") proposalId: String,
        @Body request: Map<String, String> = emptyMap()
    ): Response<ImprovementGenerateCodeResponse>

    @POST("v1/improvements/proposals/{proposalId}/submit-pr")
    suspend fun submitImprovementProposalPr(
        @Path("proposalId") proposalId: String,
        @Body request: Map<String, String> = emptyMap()
    ): Response<ImprovementSubmitPrResponse>

    @POST("v1/improvements/proposals/{proposalId}/check-ci")
    suspend fun checkImprovementProposalCi(
        @Path("proposalId") proposalId: String,
        @Body request: Map<String, String> = emptyMap()
    ): Response<ImprovementCheckCiResponse>

    @POST("v1/improvements/proposals/{proposalId}/repair")
    suspend fun repairImprovementProposal(
        @Path("proposalId") proposalId: String,
        @Body request: Map<String, String> = emptyMap()
    ): Response<ImprovementRepairResponse>

    @POST("v1/improvements/proposals/{proposalId}/decision")
    suspend fun submitImprovementDecision(
        @Path("proposalId") proposalId: String,
        @Body request: ImprovementDecisionRequest
    ): Response<ImprovementDecisionResponse>

    @GET("v1/improvements/missions")
    suspend fun listImprovementMissions(): Response<ImprovementMissionsResponse>

    @POST("v1/improvements/missions")
    suspend fun createImprovementMission(
        @Body request: ImprovementCreateMissionRequest
    ): Response<ImprovementMissionMutationResponse>

    @POST("v1/improvements/missions/{missionId}/pause")
    suspend fun pauseImprovementMission(
        @Path("missionId") missionId: String
    ): Response<ImprovementMissionMutationResponse>

    @POST("v1/improvements/missions/{missionId}/resume")
    suspend fun resumeImprovementMission(
        @Path("missionId") missionId: String
    ): Response<ImprovementMissionMutationResponse>

    @POST("v1/improvements/missions/{missionId}/step")
    suspend fun stepImprovementMission(
        @Path("missionId") missionId: String
    ): Response<ImprovementStepMissionResponse>

    @POST("v1/improvements/missions/{missionId}/cancel")
    suspend fun cancelImprovementMission(
        @Path("missionId") missionId: String,
        @Body request: CancelMissionRequest = CancelMissionRequest()
    ): Response<ImprovementMissionMutationResponse>

    @GET("v1/improvements/metrics")
    suspend fun getImprovementMetrics(): Response<ImprovementMetricsResponse>

    @POST("v1/improvements/github/check")
    suspend fun checkImprovementGitHub(): Response<ImprovementGitHubCheckResponse>

    @GET("v1/improvements/learning")
    suspend fun searchImprovementLearning(
        @Query("q") query: String = ""
    ): Response<ImprovementLearningResponse>

    @GET("v1/improvements/audit")
    suspend fun getImprovementAudit(
        @Query("limit") limit: Int = 60
    ): Response<ImprovementAuditResponse>

    @GET("v1/improvements/intelligence")
    suspend fun getImprovementIntelligence(): Response<ImprovementIntelligenceResponse>

    @POST("v1/improvements/impact")
    suspend fun computeImprovementImpact(
        @Body request: ImprovementImpactRequest
    ): Response<ImprovementImpactResponse>

    @POST("v1/improvements/proposals/{proposalId}/pipeline")
    suspend fun runImprovementProposalPipeline(
        @Path("proposalId") proposalId: String,
        @Body request: Map<String, String> = emptyMap()
    ): Response<ImprovementPipelineResponse>

    @POST("v1/ai/route")
    suspend fun routeAiTask(
        @Body request: AiRouteRequestDto
    ): Response<AiRouteResponseDto>

    @POST("v1/creations")
    suspend fun createCreation(
        @Body request: CreateCreationRequestDto
    ): Response<CreateCreationResponseDto>

    @GET("v1/tasks")
    suspend fun listWorkspaceTasks(
        @Query("status") status: String? = null,
        @Query("limit") limit: Int = 50
    ): Response<TasksListResponseDto>

    @POST("v1/tasks")
    suspend fun createWorkspaceTask(
        @Body request: CreateTaskRequestDto
    ): Response<TaskMutationResponseDto>

    @POST("v1/tasks/{taskId}/approve")
    suspend fun approveWorkspaceTask(
        @Path("taskId") taskId: String,
        @Body request: TaskActionNoteRequestDto = TaskActionNoteRequestDto()
    ): Response<TaskMutationResponseDto>

    @POST("v1/tasks/{taskId}/cancel")
    suspend fun cancelWorkspaceTask(
        @Path("taskId") taskId: String,
        @Body request: TaskActionNoteRequestDto = TaskActionNoteRequestDto()
    ): Response<TaskMutationResponseDto>

    @POST("v1/tasks/{taskId}/retry")
    suspend fun retryWorkspaceTask(
        @Path("taskId") taskId: String
    ): Response<TaskMutationResponseDto>

    @POST("v1/tasks/{taskId}/run")
    suspend fun runWorkspaceTask(
        @Path("taskId") taskId: String
    ): Response<RunTaskResponseDto>

    @POST("v1/tasks/run-due")
    suspend fun runDueWorkspaceTasks(
        @Body request: Map<String, Int> = emptyMap()
    ): Response<RunDueTasksResponseDto>

    @GET("v1/tasks/{taskId}/history")
    suspend fun getWorkspaceTaskHistory(
        @Path("taskId") taskId: String
    ): Response<TaskHistoryResponseDto>

    @GET("v1/integrations")
    suspend fun listIntegrations(): Response<IntegrationsListResponseDto>

    @GET("v1/integrations/discover")
    suspend fun discoverResources(
        @Query("category") category: String? = null,
        @Query("zero_cost_only") zeroCostOnly: Boolean = true
    ): Response<DiscoverResourcesResponseDto>

    @POST("v1/creations/{creationId}/publish-drive")
    suspend fun publishCreationToDrive(
        @Path("creationId") creationId: String,
        @Body request: PublishCreationToDriveRequestDto
    ): Response<PublishCreationToDriveResponseDto>

    @POST("v1/integrations/{providerKey}/approval")
    suspend fun setIntegrationApproval(
        @Path("providerKey") providerKey: String,
        @Body request: SetIntegrationApprovalRequestDto
    ): Response<IntegrationMutationResponseDto>

    @GET("v1/income/opportunities")
    suspend fun listIncomeOpportunities(
        @Query("status") status: String? = null
    ): Response<IncomeListResponseDto>

    @POST("v1/income/opportunities")
    suspend fun createIncomeOpportunity(
        @Body request: CreateIncomeOpportunityRequestDto
    ): Response<IncomeMutationResponseDto>

    @PATCH("v1/income/opportunities/{opportunityId}")
    suspend fun updateIncomeOpportunity(
        @Path("opportunityId") opportunityId: String,
        @Body request: UpdateIncomeOpportunityRequestDto
    ): Response<IncomeMutationResponseDto>

    @HTTP(method = "DELETE", path = "v1/income/opportunities/{opportunityId}")
    suspend fun deleteIncomeOpportunity(
        @Path("opportunityId") opportunityId: String
    ): Response<DeleteIncomeResponseDto>

    @POST("v1/income/assess")
    suspend fun assessIncomeOpportunity(
        @Body request: AssessIncomeRequestDto
    ): Response<AssessIncomeResponseDto>

    @GET("v1/microworker/me")
    suspend fun getMicroworkerMe(): Response<MicroworkerMeResponseDto>

    @GET("v1/microworker/wallet")
    suspend fun getMicroworkerWallet(): Response<MicroworkerWalletResponseDto>

    @GET("v1/microworker/tasks")
    suspend fun getMicroworkerTasks(
        @Query("status") status: String? = null,
        @Query("page") page: Int = 1,
        @Query("pageSize") pageSize: Int = 25
    ): Response<MicroworkerTasksResponseDto>

    @GET("v1/microworker/submissions")
    suspend fun getMicroworkerSubmissions(
        @Query("status") status: String? = null,
        @Query("limit") limit: Int = 50
    ): Response<MicroworkerSubmissionsResponseDto>

    @GET("v1/microworker/usage")
    suspend fun getMicroworkerUsage(): Response<MicroworkerUsageResponseDto>

    @POST("v1/microworker/analyze-task")
    suspend fun analyzeMicroworkerTask(
        @Body request: MicroworkerAnalyzeTaskRequestDto
    ): Response<MicroworkerAnalyzeTaskResponseDto>

    @GET("v1/ai/usage")
    suspend fun getAiUsage(): Response<AiUsageSummaryResponseDto>

    @PATCH("v1/ai/settings")
    suspend fun updateAiSettings(
        @Body request: UpdateAiSettingsRequestDto
    ): Response<UpdateAiSettingsResponseDto>

    @GET("v1/images/search")
    suspend fun searchImages(
        @Query("q") query: String,
        @Query("limit") limit: Int = 8,
        @Query("license") license: String = "all",
        @Query("source") source: String = "all",
        @Query("no_cache") noCache: Boolean? = null
    ): Response<ImageSearchResponseDto>

    @POST("v1/images/assess-requirement")
    suspend fun assessImageRequirement(
        @Body request: AssessImageRequirementRequestDto
    ): Response<AssessImageRequirementResponseDto>

    @POST("v1/images/analyze")
    suspend fun analyzeImage(
        @Body request: AnalyzeImageRequestDto
    ): Response<AnalyzeImageResponseDto>

    @GET("v1/opportunities/platforms")
    suspend fun listOpportunityPlatforms(): Response<OpportunityPlatformsResponseDto>

    @PATCH("v1/opportunities/platforms/{platformKey}")
    suspend fun updateOpportunityPlatform(
        @Path("platformKey") platformKey: String,
        @Body request: UpdatePlatformRequestDto
    ): Response<ResponseBody>

    @GET("v1/opportunities/dashboard")
    suspend fun getOpportunityDashboard(): Response<OpportunityDashboardResponseDto>

    @GET("v1/opportunities/monitor/status")
    suspend fun getOpportunityMonitorStatus(): Response<MonitorStatusResponseDto>

    @PATCH("v1/opportunities/monitor/settings")
    suspend fun updateOpportunityMonitorSettings(
        @Body request: UpdateMonitorSettingsRequestDto
    ): Response<MonitorStatusResponseDto>

    @POST("v1/opportunities/monitor/run")
    suspend fun runOpportunityMonitorNow(): Response<MonitorRunCycleResponseDto>

    @GET("v1/opportunities/notifications")
    suspend fun listOpportunityNotifications(
        @Query("unread") unreadOnly: Boolean? = null
    ): Response<OpportunityAlertsResponseDto>

    @POST("v1/opportunities/notifications/read-all")
    suspend fun markAllOpportunityNotificationsRead(): Response<SimpleAckResponseDto>

    @POST("v1/opportunities/import")
    suspend fun importOpportunity(
        @Body request: ImportOpportunityRequestDto
    ): Response<OpportunityDetailResponseDto>

    @GET("v1/opportunities")
    suspend fun listDiscoveredOpportunities(
        @Query("eligibility") eligibility: String? = null,
        @Query("state") state: String? = null,
        @Query("sort") sort: String = "rank",
        @Query("q") query: String? = null
    ): Response<OpportunityListResponseDto>

    @GET("v1/opportunities/{id}")
    suspend fun getOpportunityDetail(
        @Path("id") id: String
    ): Response<OpportunityDetailResponseDto>

    @PATCH("v1/opportunities/{id}")
    suspend fun updateOpportunity(
        @Path("id") id: String,
        @Body request: UpdateOpportunityRequestDto
    ): Response<UpdateOpportunityResponseDto>

    @POST("v1/opportunities/{id}/evidence")
    suspend fun addOpportunityEvidence(
        @Path("id") id: String,
        @Body request: AddEvidenceRequestDto
    ): Response<ResponseBody>

    // Official Microworker MCP (employer-side only; Streamable HTTP proxied by backend)
    @GET("v1/mcp/microworker/status")
    suspend fun getMicroworkerMcpStatus(): Response<ResponseBody>

    @POST("v1/mcp/microworker/discover")
    suspend fun discoverMicroworkerMcp(): Response<ResponseBody>

    @GET("v1/mcp/microworker/account")
    suspend fun getMicroworkerMcpAccount(): Response<ResponseBody>

    @POST("v1/mcp/microworker/assist-draft")
    suspend fun assistMicroworkerMcpDraft(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/mcp/microworker/tasks/preview")
    suspend fun previewMicroworkerMcpTask(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/mcp/microworker/tasks/draft")
    suspend fun createMicroworkerMcpDraft(@Body body: RequestBody): Response<ResponseBody>

    @GET("v1/mcp/microworker/tasks")
    suspend fun listMicroworkerMcpTasks(
        @Query("page") page: Int? = null,
        @Query("status") status: String? = null
    ): Response<ResponseBody>

    @GET("v1/mcp/microworker/proofs")
    suspend fun listMicroworkerMcpProofs(
        @Query("task_id") taskId: String? = null,
        @Query("cursor") cursor: String? = null
    ): Response<ResponseBody>

    @POST("v1/mcp/microworker/proofs/analyze")
    suspend fun analyzeMicroworkerMcpProof(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/mcp/microworker/actions/prepare")
    suspend fun prepareMicroworkerMcpAction(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/mcp/microworker/actions/execute")
    suspend fun executeMicroworkerMcpAction(
        @Body request: McpExecuteConfirmationRequestDto
    ): Response<ResponseBody>

    @POST("v1/mcp/microworker/actions/{confirmationId}/cancel")
    suspend fun cancelMicroworkerMcpAction(
        @Path("confirmationId") confirmationId: String
    ): Response<ResponseBody>

    @GET("v1/research/sources")
    suspend fun getResearchSources(): Response<ResearchSourcesResponseDto>

    @POST("v1/research/query")
    suspend fun runResearchQuery(
        @Body request: ResearchQueryRequestDto
    ): Response<ResearchQueryResponseDto>

    @POST("v1/science/analyze")
    suspend fun runScienceAnalyze(
        @Body request: ScienceEvaluateRequestDto
    ): Response<ResponseBody>

    @POST("v1/media/movie/analyze-frames")
    suspend fun analyzeMovieFrames(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/media/movie/understand")
    suspend fun understandMovie(@Body body: RequestBody): Response<ResponseBody>

    @POST("v1/media/plan")
    suspend fun runMediaPlan(
        @Body request: MediaPlanRequestDto
    ): Response<ResponseBody>

    @GET("v1/improvements/specialists")
    suspend fun getEngineeringSpecialists(): Response<EngineeringSpecialistsListResponseDto>

    @POST("v1/improvements/specialists")
    suspend fun runEngineeringSpecialists(
        @Body request: EngineeringSpecialistsRunRequestDto
    ): Response<EngineeringSpecialistsRunResponseDto>

    @POST("v1/creations/scaffold")
    suspend fun scaffoldProject(
        @Body request: ProjectScaffoldRequestDto
    ): Response<ProjectScaffoldResponseDto>

    @POST("v1/reasoning/analyze")
    suspend fun runReasoningAnalyze(
        @Body request: ReasoningAnalyzeRequestDto
    ): Response<ResponseBody>

    // Composio connector catalogue, discovery, controlled account auth & approval-gated execution
    @GET("v1/composio/status")
    suspend fun getComposioStatus(): Response<ComposioStatusResponseDto>

    @POST("v1/composio/sync")
    suspend fun syncComposioCatalog(
        @Body request: ComposioSyncRequestDto = ComposioSyncRequestDto()
    ): Response<ComposioSyncResponseDto>

    @GET("v1/composio/toolkits")
    suspend fun listComposioToolkits(
        @Query("search") search: String? = null,
        @Query("category") category: String? = null,
        @Query("limit") limit: Int = 30,
        @Query("offset") offset: Int = 0
    ): Response<ComposioToolkitsPageResponseDto>

    @GET("v1/composio/toolkits/{slug}")
    suspend fun getComposioToolkitDetail(
        @Path("slug") slug: String,
        @Query("search") search: String? = null,
        @Query("limit") limit: Int = 40,
        @Query("offset") offset: Int = 0
    ): Response<ComposioToolkitDetailResponseDto>

    @GET("v1/composio/tools/{slug}")
    suspend fun getComposioToolRaw(
        @Path("slug") slug: String
    ): Response<ResponseBody>

    @POST("v1/composio/discover")
    suspend fun discoverComposioCapabilities(
        @Body request: ComposioDiscoverRequestDto
    ): Response<ComposioDiscoverResponseDto>

    @GET("v1/composio/accounts")
    suspend fun listComposioAccounts(
        @Query("toolkit_slug") toolkitSlug: String? = null
    ): Response<ComposioAccountsListResponseDto>

    @POST("v1/composio/accounts/refresh")
    suspend fun refreshComposioAccounts(): Response<ComposioAccountsListResponseDto>

    @POST("v1/composio/accounts/initiate")
    suspend fun initiateComposioAccount(
        @Body request: ComposioInitiateAccountRequestDto
    ): Response<ComposioInitiateAccountResponseDto>

    @POST("v1/composio/accounts/{id}/disconnect")
    suspend fun disconnectComposioAccount(
        @Path("id") id: String
    ): Response<ResponseBody>

    @Multipart
    @POST("v1/composio/files/upload")
    suspend fun uploadComposioFile(
        @Part("toolkit_slug") toolkitSlug: RequestBody,
        @Part("tool_slug") toolSlug: RequestBody,
        @Part("connected_account_id") connectedAccountId: RequestBody?,
        @Part("md5") md5: RequestBody,
        @Part file: MultipartBody.Part
    ): Response<ComposioFileUploadResponseDto>

    @POST("v1/composio/execute")
    suspend fun executeComposioActionRaw(
        @Body body: RequestBody
    ): Response<ResponseBody>

    @GET("v1/composio/audit")
    suspend fun listComposioAudit(
        @Query("limit") limit: Int = 30
    ): Response<ComposioAuditListResponseDto>
}


@JsonClass(generateAdapter = true)
data class GitHubKnowledgeItemDto(
    val path: String,
    @Json(name = "size_bytes") val sizeBytes: Long = 0L,
    val sha: String? = null
)

@JsonClass(generateAdapter = true)
data class GitHubKnowledgeListResponse(
    val provider: String = "github",
    val repository: String? = null,
    val branch: String? = null,
    val items: List<GitHubKnowledgeItemDto> = emptyList(),
    val truncated: Boolean = false
)

@JsonClass(generateAdapter = true)
data class GitHubKnowledgeReadResponse(
    val path: String,
    val content: String,
    val sha: String,
    @Json(name = "size_bytes") val sizeBytes: Long = 0L,
    val branch: String? = null,
    val repository: String? = null
)

@JsonClass(generateAdapter = true)
data class GitHubKnowledgeWriteRequest(
    val path: String,
    val content: String,
    @Json(name = "expected_sha") val expectedSha: String? = null
)

@JsonClass(generateAdapter = true)
data class GitHubKnowledgeWriteResponse(
    val saved: Boolean = false,
    val provider: String = "github",
    val path: String,
    val sha: String? = null,
    @Json(name = "commit_sha") val commitSha: String? = null,
    @Json(name = "size_bytes") val sizeBytes: Long = 0L,
    val branch: String? = null,
    val repository: String? = null
)

@JsonClass(generateAdapter = true)
data class UpdateManifestDto(
    @Json(name = "schema_version") val schemaVersion: Int = 0,
    @Json(name = "application_id") val applicationId: String = "",
    @Json(name = "version_name") val versionName: String = "",
    @Json(name = "version_code") val versionCode: Int = 0,
    @Json(name = "tag_name") val tagName: String = "",
    @Json(name = "release_notes") val releaseNotes: String = "",
    @Json(name = "apk_filename") val apkFilename: String = "",
    @Json(name = "apk_size_bytes") val apkSizeBytes: Long = 0L,
    @Json(name = "apk_sha256") val apkSha256: String = "",
    @Json(name = "signing_cert_sha256") val signingCertSha256: String? = null,
    @Json(name = "published_at") val publishedAt: String? = null,
    @Json(name = "download_path") val downloadPath: String? = null
)

@JsonClass(generateAdapter = true)
data class UpdateCheckResponse(
    @Json(name = "update_available") val updateAvailable: Boolean = false,
    @Json(name = "current_version_code") val currentVersionCode: Int? = null,
    val latest: UpdateManifestDto? = null,
    val message: String? = null
)
