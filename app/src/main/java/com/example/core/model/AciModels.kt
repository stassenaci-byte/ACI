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

data class ConversationTurn(
    val id: String,
    val role: TurnRole,
    val content: String,
    val attachedFileNames: List<String> = emptyList(),
    val timestampMillis: Long,
    val status: TurnStatus = TurnStatus.Delivered,
    val errorDetail: String? = null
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
    Error
}

data class DriveAccountSlot(
    val slotIndex: Int,
    val slotCode: String,
    val linkedEmail: String?,
    val displayLabel: String?,
    val status: DriveSlotStatus,
    val statusNote: String
)

data class AciSettings(
    val workerBaseUrl: String = "",
    val timeoutSeconds: Int = 15,
    val autoProbeOnLaunch: Boolean = false,
    val diagnosticLogsEnabled: Boolean = true
)
