package com.example.core.model

sealed interface DeviceNetworkStatus {
    data class Online(val transportLabel: String) : DeviceNetworkStatus
    data object Offline : DeviceNetworkStatus
}

sealed interface BackendConnectionState {
    data object NotConfigured : BackendConnectionState

    data class SavedUnverified(val endpointUrl: String) : BackendConnectionState

    data class Checking(val endpointUrl: String) : BackendConnectionState

    data class Connected(
        val endpointUrl: String,
        val latencyMs: Long,
        val workerVersion: String?,
        val d1Ready: Boolean?,
        val r2Ready: Boolean?,
        val checkedAtMillis: Long
    ) : BackendConnectionState

    data class Error(
        val endpointUrl: String,
        val httpCode: Int?,
        val summary: String,
        val detail: String,
        val retryable: Boolean
    ) : BackendConnectionState
}

enum class TaskStatus {
    Running,
    Completed,
    Failed
}

data class BackgroundTask(
    val id: String,
    val title: String,
    val detail: String,
    val status: TaskStatus,
    val progress: Float? = null,
    val startedAtMillis: Long,
    val finishedAtMillis: Long? = null
)

enum class FileSyncState {
    StagedLocally,
    AwaitingBackendUpload,
    Uploading,
    Synced,
    Error
}

data class StagedFile(
    val id: String,
    val uriString: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val addedAtMillis: Long,
    val syncState: FileSyncState = FileSyncState.StagedLocally
)

enum class TurnRole {
    User,
    Assistant,
    SystemNotice
}

enum class TurnStatus {
    Sending,
    Delivered,
    BlockedNotConfigured,
    Failed
}

data class ChatUsageMetrics(
    val promptTokens: Int = 0,
    val candidatesTokens: Int = 0,
    val totalTokens: Int = 0
)

data class ChatSourceCitation(
    val sourceType: String,
    val driveSlotIndex: Int? = null,
    val driveFileId: String? = null,
    val fileName: String,
    val mimeType: String? = null,
    val groundingMode: String,
    val excerptPreview: String? = null
)

data class TurnEvalSummary(
    val overallScore: Int,
    val verdict: String,
    val flags: List<String> = emptyList(),
    val issues: List<String> = emptyList(),
    val linkedProposalId: String? = null
)

data class ConversationSummary(
    val id: String,
    val title: String,
    val defaultModel: String? = null,
    val turnCount: Int = 0,
    val lastMessagePreview: String? = null,
    val archived: Boolean = false,
    val updatedAtMillis: Long = 0L
)

enum class PersistentMemoryType(val apiValue: String, val label: String) {
    PersonalMemory("personal_memory", "Personal"),
    ProjectKnowledge("project_knowledge", "Projects"),
    LearnedProcedure("learned_procedure", "Procedures"),
    VerifiedImprovement("verified_improvement", "Improvements")
}

enum class MemoryVerificationState(val apiValue: String, val label: String) {
    Unverified("unverified", "Unverified"),
    Corroborated("corroborated", "Corroborated"),
    Verified("verified", "Verified"),
    Disputed("disputed", "Disputed"),
    Deprecated("deprecated", "Deprecated")
}

data class PersistentMemoryItem(
    val id: String,
    val memoryType: PersistentMemoryType,
    val title: String,
    val content: String,
    val sourceType: String = "owner_input",
    val sourceRef: String? = null,
    val sourceUrl: String? = null,
    val confidence: Int = 70,
    val verificationStatus: MemoryVerificationState = MemoryVerificationState.Unverified,
    val freshnessStatus: KnowledgeFreshnessState = KnowledgeFreshnessState.Unverified,
    val publishedAtMillis: Long? = null,
    val retrievedAtMillis: Long? = null,
    val lastVerifiedAtMillis: Long? = null,
    val expiresAtMillis: Long? = null,
    val revisionNumber: Int = 1,
    val lastRefreshError: String? = null,
    val tags: List<String> = emptyList(),
    val updatedAtMillis: Long = 0L,
    val syncedWithCloud: Boolean = true
)

data class ChatRetrievedImage(
    val id: String,
    val title: String,
    val thumbnailUrl: String,
    val originalUrl: String,
    val sourcePageUrl: String,
    val provider: String,
    val license: String,
    val attribution: String
)

data class ChatToolInvocation(
    val tool: String,
    val status: String,
    val summary: String,
    val errorCode: String? = null
)

data class ConversationTurn(
    val id: String,
    val role: TurnRole,
    val content: String,
    val attachedFileNames: List<String> = emptyList(),
    val timestampMillis: Long,
    val status: TurnStatus = TurnStatus.Delivered,
    val errorDetail: String? = null,
    val conversationId: String? = null,
    val clientMessageId: String? = null,
    val model: String? = null,
    val usage: ChatUsageMetrics? = null,
    val latencyMs: Long? = null,
    val sources: List<ChatSourceCitation> = emptyList(),
    val warnings: List<String> = emptyList(),
    val savedToDriveFileName: String? = null,
    val evaluation: TurnEvalSummary? = null,
    val retrievedMemoryCount: Int = 0,
    val retrievedImages: List<ChatRetrievedImage> = emptyList(),
    val toolInvocations: List<ChatToolInvocation> = emptyList()
)

enum class CreationCategory(val label: String) {
    All("All"),
    Document("Documents"),
    Code("Code & Systems"),
    Media("Media")
}

data class CreationArtifact(
    val id: String,
    val title: String,
    val category: CreationCategory,
    val summary: String,
    val r2Key: String?,
    val updatedAtMillis: Long
)

enum class MemoryLayer(
    val title: String,
    val subtitle: String,
    val backingStore: String
) {
    Working(
        title = "Working Context",
        subtitle = "Active session prompts and device-staged attachments",
        backingStore = "Session + Local Room"
    ),
    Episodic(
        title = "Episodic Timeline",
        subtitle = "Chronological cognitive interactions and workspace events",
        backingStore = "Cloudflare D1"
    ),
    Semantic(
        title = "Semantic Knowledge",
        subtitle = "Indexed concepts, documents, and cross-project entities",
        backingStore = "Cloudflare D1 + Vectorize"
    ),
    Procedural(
        title = "Procedural Workflows",
        subtitle = "Saved reasoning patterns, tools, and output templates",
        backingStore = "Cloudflare D1 + R2"
    )
}

enum class DriveSlotStatus {
    Unlinked,
    WorkerBrokerRequired,
    Linked,
    TokenExpired,
    Error
}

enum class DriveAccessMode(val apiValue: String, val label: String) {
    None("none", "No access"),
    ReadOnly("readonly", "Read-Only"),
    ReadWrite("readwrite", "Read & Write")
}

data class DriveAccountSlot(
    val slotIndex: Int,
    val slotCode: String,
    val linkedEmail: String?,
    val displayLabel: String?,
    val status: DriveSlotStatus,
    val statusNote: String,
    val accessMode: DriveAccessMode = DriveAccessMode.None,
    val canWrite: Boolean = false,
    val lastSyncedAtMillis: Long? = null,
    val indexedFileCount: Int = 0,
    val tokenHealth: String? = null,
    val lastRefreshedAtMillis: Long? = null,
    val tokenExpiresAtMillis: Long? = null,
    val lastRefreshErrorCode: String? = null,
    val lastRefreshError: String? = null,
    val syncStatus: String? = null,
    val syncHasMorePages: Boolean = false,
    val syncPagesProcessed: Int = 0,
    val syncLastError: String? = null
)

data class DriveAccountInfo(
    val slotIndex: Int,
    val displayName: String?,
    val emailAddress: String?,
    val limitBytes: Long?,
    val usageBytes: Long?,
    val usageInDriveBytes: Long?
)

data class DriveFileItem(
    val id: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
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

data class DriveFolderBreadcrumb(
    val folderId: String,
    val name: String
)

data class DriveSyncReport(
    val slotIndex: Int,
    val mode: String,
    val filesIndexedOrUpdated: Int,
    val filesRemoved: Int,
    val totalActiveIndexed: Int,
    val syncedAtMillis: Long,
    val syncStatus: String = "completed",
    val hasMorePages: Boolean = false,
    val pagesProcessed: Int = 0,
    val totalPagesProcessed: Int = 0,
    val resumedFromCheckpoint: Boolean = false
)

data class DriveIngestionReport(
    val fileId: String,
    val fileName: String,
    val mimeType: String,
    val contentCategory: String,
    val sizeBytes: Long,
    val extractionStatus: String,
    val intelligenceStatus: String,
    val textExcerpt: String?,
    val limitationsNote: String?,
    val archiveEntryCount: Int = 0
)

data class AiConfigInfo(
    val provider: String = "gemini",
    val configured: Boolean = false,
    val defaultModel: String = "gemini-3.5-flash-lite",
    val allowedModels: List<String> = listOf("gemini-3.5-flash-lite"),
    val streamingSupported: Boolean = true,
    val structuredOutputSupported: Boolean = true
)

data class RemoteFileItem(
    val id: String,
    val sourceType: String,
    val r2Bucket: String,
    val r2Key: String,
    val originalFilename: String,
    val mimeType: String,
    val sizeBytes: Long,
    val sha256Hex: String? = null,
    val processingStatus: String = "ingested",
    val processingError: String? = null,
    val createdAtMillis: Long = 0L,
    val updatedAtMillis: Long = 0L
) {
    val isQuarantined: Boolean
        get() = processingStatus == "failed" && (processingError?.startsWith("[QUARANTINED]") == true)
}

data class StorageBucketHealthSummary(
    val name: String,
    val bound: Boolean,
    val reachable: Boolean,
    val objectCount: Int,
    val totalBytes: Long,
    val error: String? = null
)

data class StorageHealthSummary(
    val checkedAtMillis: Long,
    val healthStatus: String,
    val buckets: List<StorageBucketHealthSummary>,
    val totalFiles: Int,
    val ingestedOrIndexedCount: Int,
    val pendingCount: Int,
    val stalePendingCount: Int,
    val failedCount: Int,
    val quarantinedCount: Int,
    val totalCreations: Int,
    val missingCreationArtifacts: Int,
    val missingR2Count: Int,
    val orphanedR2Count: Int,
    val expiredTempCount: Int,
    val duplicateGroupCount: Int,
    val staleDriveSyncSlotCount: Int,
    val staleLockedJobCount: Int,
    val warnings: List<String> = emptyList()
)

data class StorageMaintenanceSummary(
    val jobId: String,
    val executionId: String,
    val ranAtMillis: Long,
    val cleanedExpiredTempCount: Int,
    val recoveredCount: Int,
    val quarantinedCount: Int,
    val rebuiltDerivedCount: Int,
    val reclaimedStaleJobsCount: Int,
    val orphanedPreservedCount: Int,
    val warnings: List<String> = emptyList(),
    val proceduralPoliciesUpdated: List<String> = emptyList(),
    val postCheckHealth: StorageHealthSummary
)

data class StorageAuditEntry(
    val id: String,
    val layer: String,
    val title: String,
    val contentSummary: String,
    val createdAtMillis: Long
)

data class StorageAuditSummary(
    val episodicEvents: List<StorageAuditEntry>,
    val proceduralPolicies: List<StorageAuditEntry>,
    val maintenanceJobCount: Int
)

data class AciSettings(
    val workerBaseUrl: String = "",
    val timeoutSeconds: Int = 15,
    val autoProbeOnLaunch: Boolean = true,
    val diagnosticLogsEnabled: Boolean = true,
    val lastActiveConversationId: String = ""
)
