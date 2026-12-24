package com.example.ui

import android.net.Uri
import com.example.core.data.LocalFileRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.CreationArtifact
import com.example.core.model.ConversationTurn
import com.example.core.model.TurnRole
import com.example.core.model.FileSyncState
import com.example.core.model.RemoteFileItem
import com.example.core.model.StagedFile
import com.example.core.model.StorageAuditSummary
import com.example.core.model.StorageHealthSummary
import com.example.core.model.StorageMaintenanceSummary
import com.example.core.network.BackendApiException
import com.example.core.network.deleteRemoteFile
import com.example.core.network.downloadCreationArtifact
import com.example.core.network.downloadRemoteFile
import com.example.core.network.fetchRemoteFiles
import com.example.core.network.fetchStorageAudit
import com.example.core.network.fetchStorageStatus
import com.example.core.network.runStorageMaintenance
import com.example.core.network.uploadFileToR2
import com.example.core.network.GitHubKnowledgeItemDto
import com.example.core.network.listGitHubKnowledge
import com.example.core.network.readGitHubKnowledge
import com.example.core.network.writeGitHubKnowledge
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class RemoteFilesUiState(
    val items: List<RemoteFileItem> = emptyList(),
    val isLoading: Boolean = false,
    val uploadingStagedIds: Set<String> = emptySet(),
    val errorMessage: String? = null
)

data class GitHubKnowledgeUiState(
    val items: List<GitHubKnowledgeItemDto> = emptyList(),
    val isLoading: Boolean = false,
    val isSaving: Boolean = false,
    val errorMessage: String? = null,
    val lastSavedPath: String? = null
)

data class AutonomousStorageUiState(
    val health: StorageHealthSummary? = null,
    val lastMaintenance: StorageMaintenanceSummary? = null,
    val audit: StorageAuditSummary? = null,
    val isCheckingHealth: Boolean = false,
    val isMaintaining: Boolean = false,
    val isLoadingAudit: Boolean = false,
    val errorMessage: String? = null
)

class StorageController(
    private val container: AciDependencies,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val taskTracker: TaskTracker,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val gateway = container.backendGateway

    private val _remoteFilesState = MutableStateFlow(RemoteFilesUiState())
    val remoteFilesState: StateFlow<RemoteFilesUiState> = _remoteFilesState.asStateFlow()

    private val _storageManagerState = MutableStateFlow(AutonomousStorageUiState())

    private val _githubKnowledgeState = MutableStateFlow(GitHubKnowledgeUiState())
    val githubKnowledgeState: StateFlow<GitHubKnowledgeUiState> = _githubKnowledgeState.asStateFlow()
    val storageManagerState: StateFlow<AutonomousStorageUiState> = _storageManagerState.asStateFlow()

    private val _saveReplyAsCreationTitle = MutableStateFlow<String?>(null)
    val saveReplyAsCreationTitle: StateFlow<String?> = _saveReplyAsCreationTitle.asStateFlow()

    fun configureSaveReplyAsCreation(title: String?) {
        _saveReplyAsCreationTitle.value = title?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun resetOnUrlClearedOrSignOut() {
        _remoteFilesState.value = RemoteFilesUiState()
        _storageManagerState.value = AutonomousStorageUiState()
        _githubKnowledgeState.value = GitHubKnowledgeUiState()
        _saveReplyAsCreationTitle.value = null
    }

    private suspend fun requireConfiguredAndSignedIn(
        actionLabel: String
    ): AciSettings? {
        val currentSettings = effectiveSettings()
        if (currentSettings.workerBaseUrl.isBlank()) {
            val msg = "Configure your Cloudflare Worker HTTPS URL in Settings first."
            onNotice(msg)
            return null
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            onRequireSignedOutState()
            val msg = "Owner sign-in required before $actionLabel."
            onNotice(msg)
            return null
        }
        return currentSettings
    }

    fun refreshRemoteFiles() {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("listing Cloudflare R2 files")
                ?: return@launch
            _remoteFilesState.update { it.copy(isLoading = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Syncing R2 files", "GET /v1/files")
            gateway.fetchRemoteFiles(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            ).onSuccess { items ->
                taskTracker.completeTask(taskId, "Loaded ${items.size} R2 file(s)")
                _remoteFilesState.update {
                    it.copy(items = items, isLoading = false, errorMessage = null)
                }
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Failed to load R2 files."
                taskTracker.failTask(taskId, msg)
                _remoteFilesState.update { it.copy(isLoading = false, errorMessage = msg) }
                onNotice(msg)
            }
        }
    }

    fun uploadStagedFileToR2(file: StagedFile) {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("uploading to Cloudflare R2")
                ?: return@launch
            if (file.id in _remoteFilesState.value.uploadingStagedIds) return@launch

            _remoteFilesState.update {
                it.copy(uploadingStagedIds = it.uploadingStagedIds + file.id, errorMessage = null)
            }
            container.updateStagedFileSyncState(file.id, FileSyncState.Uploading)

            val taskId = taskTracker.startTask("Uploading to R2", file.displayName)
            try {
                val uri = Uri.parse(file.uriString)
                val payloadResult = container.readUploadPayload(uri)
                if (payloadResult.isFailure) {
                    // Never delete local staged file on read/upload error
                    container.updateStagedFileSyncState(file.id, FileSyncState.Error)
                    val msg = payloadResult.exceptionOrNull()?.localizedMessage
                        ?: "Unable to read local file '${file.displayName}'."
                    taskTracker.failTask(taskId, msg)
                    onNotice(msg)
                    return@launch
                }

                val payload = payloadResult.getOrThrow()
                val uploadResult = gateway.uploadFileToR2(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    fileName = file.displayName.ifBlank { payload.displayName },
                    mimeType = file.mimeType.ifBlank { payload.mimeType },
                    bytes = payload.bytes,
                    bucket = "ORIGINAL_FILES"
                )
                uploadResult.onSuccess { remoteFile ->
                    container.updateStagedFileSyncState(file.id, FileSyncState.Synced)
                    taskTracker.completeTask(
                        taskId,
                        "Stored in R2 (${LocalFileRepository.formatBytes(remoteFile.sizeBytes)})"
                    )
                    _remoteFilesState.update { state ->
                        val merged = (listOf(remoteFile) + state.items).distinctBy { it.id }
                        state.copy(items = merged, errorMessage = null)
                    }
                    onNotice("Uploaded \"${remoteFile.originalFilename}\" to Cloudflare R2.")
                }.onFailure { err ->
                    // Preserve local staged copy so outages/errors never lose user files
                    container.updateStagedFileSyncState(file.id, FileSyncState.Error)
                    val msg = (err as? BackendApiException)?.message
                        ?: err.localizedMessage
                        ?: "R2 upload failed. Local staged copy preserved."
                    taskTracker.failTask(taskId, msg)
                    _remoteFilesState.update { it.copy(errorMessage = msg) }
                    onNotice("$msg Local staged copy kept safely.")
                }
            } finally {
                _remoteFilesState.update {
                    it.copy(uploadingStagedIds = it.uploadingStagedIds - file.id)
                }
            }
        }
    }

    fun downloadRemoteFileToStage(file: RemoteFileItem) {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("downloading R2 object")
                ?: return@launch
            val taskId = taskTracker.startTask("Downloading from R2", file.originalFilename)
            gateway.downloadRemoteFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                fileId = file.id,
                fallbackFileName = file.originalFilename
            ).onSuccess { downloaded ->
                val staged = container.stageDownloadedFile(
                    displayName = downloaded.fileName,
                    mimeType = downloaded.contentType,
                    bytes = downloaded.bytes
                )
                if (staged.isSuccess) {
                    taskTracker.completeTask(taskId, "Downloaded & staged ${downloaded.fileName}")
                    onNotice("Downloaded \"${downloaded.fileName}\" from R2 to staged library.")
                } else {
                    val msg = staged.exceptionOrNull()?.localizedMessage ?: "Failed saving downloaded file locally."
                    taskTracker.failTask(taskId, msg)
                    onNotice(msg)
                }
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "R2 download failed."
                taskTracker.failTask(taskId, msg)
                onNotice(msg)
            }
        }
    }

    fun deleteRemoteFile(file: RemoteFileItem) {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("deleting R2 object")
                ?: return@launch
            val taskId = taskTracker.startTask("Deleting R2 file", file.originalFilename)
            gateway.deleteRemoteFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                fileId = file.id
            ).onSuccess {
                taskTracker.completeTask(taskId, "Deleted ${file.originalFilename}")
                _remoteFilesState.update { state ->
                    state.copy(items = state.items.filterNot { it.id == file.id })
                }
                onNotice("Deleted \"${file.originalFilename}\" from Cloudflare R2.")
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "R2 delete failed."
                taskTracker.failTask(taskId, msg)
                onNotice(msg)
            }
        }
    }

    fun downloadCreationArtifactToStage(artifact: CreationArtifact) {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("downloading creation artifact")
                ?: return@launch
            val taskId = taskTracker.startTask("Downloading creation", artifact.title)
            gateway.downloadCreationArtifact(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                creationId = artifact.id,
                fallbackTitle = artifact.title
            ).onSuccess { downloaded ->
                val staged = container.stageDownloadedFile(
                    displayName = downloaded.fileName,
                    mimeType = downloaded.contentType,
                    bytes = downloaded.bytes
                )
                if (staged.isSuccess) {
                    taskTracker.completeTask(taskId, "Saved ${downloaded.fileName}")
                    onNotice("Downloaded creation \"${downloaded.fileName}\" to Files.")
                } else {
                    val msg = staged.exceptionOrNull()?.localizedMessage ?: "Local staging failed."
                    taskTracker.failTask(taskId, msg)
                    onNotice(msg)
                }
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Creation download failed."
                taskTracker.failTask(taskId, msg)
                onNotice(msg)
            }
        }
    }


    fun refreshGitHubKnowledge() {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("listing GitHub knowledge")
                ?: return@launch
            _githubKnowledgeState.update { it.copy(isLoading = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Syncing GitHub knowledge", "GET /v1/knowledge")
            gateway.listGitHubKnowledge(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds)
                .onSuccess { response ->
                    taskTracker.completeTask(taskId, "Loaded ${response.items.size} GitHub knowledge item(s)")
                    _githubKnowledgeState.update {
                        it.copy(items = response.items, isLoading = false, errorMessage = null)
                    }
                }.onFailure { error ->
                    val message = (error as? BackendApiException)?.message
                        ?: error.localizedMessage ?: "GitHub knowledge listing failed."
                    taskTracker.failTask(taskId, message)
                    _githubKnowledgeState.update { it.copy(isLoading = false, errorMessage = message) }
                    onNotice(message)
                }
        }
    }

    fun saveGitHubKnowledge(path: String, content: String) {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("saving GitHub knowledge")
                ?: return@launch
            val taskId = taskTracker.startTask("Saving GitHub knowledge", path.trim())
            _githubKnowledgeState.update { it.copy(isSaving = true, errorMessage = null) }
            val result = upsertGitHubKnowledge(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, path, content)
            result.onSuccess { savedPath ->
                taskTracker.completeTask(taskId, "Saved $savedPath to GitHub")
                _githubKnowledgeState.update { it.copy(isSaving = false, lastSavedPath = savedPath, errorMessage = null) }
                refreshGitHubKnowledge()
                onNotice("Saved \"$savedPath\" to your private GitHub knowledge storage.")
            }.onFailure { error ->
                val message = (error as? BackendApiException)?.message
                    ?: error.localizedMessage ?: "GitHub knowledge save failed."
                taskTracker.failTask(taskId, message)
                _githubKnowledgeState.update { it.copy(isSaving = false, errorMessage = message) }
                onNotice(message)
            }
        }
    }

    /**
     * Quiet background snapshot of a completed conversation. The full authoritative
     * conversation remains in the local Room archive; GitHub receives a bounded text
     * backup so a provider outage never blocks chat or removes the phone copy.
     */
    fun backupConversationToGitHub(conversationId: String, turns: List<ConversationTurn>) {
        if (turns.isEmpty()) return
        scope.launch {
            val settings = effectiveSettings()
            if (settings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) return@launch
            val safeId = conversationId.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(80)
            if (safeId.isBlank()) return@launch
            val transcript = buildString {
                append("# ACI conversation backup\n\n")
                turns.filter { it.role == TurnRole.User || it.role == TurnRole.Assistant }
                    .takeLast(80)
                    .forEach { turn ->
                        append(if (turn.role == TurnRole.User) "## User\n\n" else "## ACI\n\n")
                        append(turn.content.trim())
                        append("\n\n")
                    }
            }.let { raw ->
                if (raw.toByteArray(Charsets.UTF_8).size <= 240 * 1024) raw else raw.take(60_000)
            }
            if (transcript.isBlank()) return@launch
            val result = upsertGitHubKnowledge(
                settings.workerBaseUrl,
                settings.timeoutSeconds,
                "conversations/$safeId.md",
                transcript
            )
            result.onSuccess { path ->
                _githubKnowledgeState.update { it.copy(lastSavedPath = path, errorMessage = null) }
            }.onFailure { error ->
                _githubKnowledgeState.update {
                    it.copy(errorMessage = (error as? BackendApiException)?.message
                        ?: error.localizedMessage ?: "Automatic GitHub conversation backup failed.")
                }
            }
        }
    }

    private suspend fun upsertGitHubKnowledge(
        workerUrl: String,
        timeoutSeconds: Int,
        path: String,
        content: String
    ): Result<String> {
        if (path.isBlank() || content.isBlank()) {
            return Result.failure(IllegalArgumentException("A file path and non-empty content are required."))
        }
        val existing = gateway.readGitHubKnowledge(workerUrl, timeoutSeconds, path)
        val expectedSha = when {
            existing.isSuccess -> existing.getOrNull()?.sha
            (existing.exceptionOrNull() as? BackendApiException)?.code == "GITHUB_NOT_FOUND" -> null
            else -> return Result.failure(existing.exceptionOrNull() ?: IllegalStateException("Unable to read current GitHub document."))
        }
        return gateway.writeGitHubKnowledge(
            rawUrl = workerUrl,
            timeoutSeconds = timeoutSeconds,
            path = path,
            content = content,
            expectedSha = expectedSha
        ).map { it.path }
    }

    fun refreshStorageHealth() {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("checking autonomous storage health")
                ?: return@launch
            _storageManagerState.update { it.copy(isCheckingHealth = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Storage health check", "GET /v1/storage/status")
            gateway.fetchStorageStatus(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            ).onSuccess { summary ->
                taskTracker.completeTask(taskId, "Health: ${summary.healthStatus}")
                _storageManagerState.update {
                    it.copy(health = summary, isCheckingHealth = false, errorMessage = null)
                }
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Storage status failed."
                taskTracker.failTask(taskId, msg)
                _storageManagerState.update { it.copy(isCheckingHealth = false, errorMessage = msg) }
                onNotice(msg)
            }
        }
    }

    fun runStorageMaintenance() {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("running storage maintenance")
                ?: return@launch
            _storageManagerState.update { it.copy(isMaintaining = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Autonomous maintenance", "POST /v1/storage/maintain")
            gateway.runStorageMaintenance(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            ).onSuccess { report ->
                taskTracker.completeTask(
                    taskId,
                    "Post-check: ${report.postCheckHealth.healthStatus}"
                )
                _storageManagerState.update {
                    it.copy(
                        health = report.postCheckHealth,
                        lastMaintenance = report,
                        isMaintaining = false,
                        errorMessage = null
                    )
                }
                onNotice(
                    "Storage maintenance complete · Status: ${report.postCheckHealth.healthStatus} " +
                        "(temp cleaned: ${report.cleanedExpiredTempCount}, recovered: ${report.recoveredCount}, rebuilt: ${report.rebuiltDerivedCount})"
                )
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Maintenance failed."
                taskTracker.failTask(taskId, msg)
                _storageManagerState.update { it.copy(isMaintaining = false, errorMessage = msg) }
                onNotice(msg)
            }
        }
    }

    fun refreshStorageAudit() {
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("loading storage audit")
                ?: return@launch
            _storageManagerState.update { it.copy(isLoadingAudit = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Storage audit trail", "GET /v1/storage/audit")
            gateway.fetchStorageAudit(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            ).onSuccess { audit ->
                taskTracker.completeTask(
                    taskId,
                    "${audit.episodicEvents.size} events · ${audit.proceduralPolicies.size} policies"
                )
                _storageManagerState.update {
                    it.copy(audit = audit, isLoadingAudit = false, errorMessage = null)
                }
            }.onFailure { err ->
                val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Audit fetch failed."
                taskTracker.failTask(taskId, msg)
                _storageManagerState.update { it.copy(isLoadingAudit = false, errorMessage = msg) }
                onNotice(msg)
            }
        }
    }
}
