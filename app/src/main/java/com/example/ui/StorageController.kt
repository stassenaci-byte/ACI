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
import com.example.core.network.GitHubKnowledgeReadResponse
import com.example.core.network.listGitHubKnowledge
import com.example.core.network.readGitHubKnowledge
import com.example.core.network.writeGitHubKnowledge
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException

data class RemoteFilesUiState(
    val items: List<RemoteFileItem> = emptyList(),
    val isLoading: Boolean = false,
    val uploadingStagedIds: Set<String> = emptySet(),
    val errorMessage: String? = null
)

data class GitHubKnowledgeUiState(
    val items: List<GitHubKnowledgeItemDto> = emptyList(),
    val repository: String? = null,
    val branch: String? = null,
    val truncated: Boolean = false,
    val hasLoadedOnce: Boolean = false,
    val isLoading: Boolean = false,
    val isReading: Boolean = false,
    val isSaving: Boolean = false,
    val errorMessage: String? = null,
    val lastSavedPath: String? = null,
    val lastSavedSha: String? = null,
    val openedDocument: GitHubKnowledgeReadResponse? = null,
    val isBackingUp: Boolean = false,
    val lastBackedUpPath: String? = null,
    val backupStatusMessage: String? = null,
    val backupErrorMessage: String? = null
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
    private val onRequireSignedOutState: () -> Unit,
    private val backupRetryDelayMs: Long = 1_500L
) {
    private val gateway = container.backendGateway
    private val lastKnownDocumentShas = mutableMapOf<String, String>()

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
        lastKnownDocumentShas.clear()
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
                    response.items.forEach { item ->
                        item.sha?.takeIf { it.isNotBlank() }?.let { sha ->
                            lastKnownDocumentShas[item.path] = sha
                        }
                    }
                    taskTracker.completeTask(taskId, "Loaded ${response.items.size} GitHub knowledge item(s)")
                    _githubKnowledgeState.update {
                        it.copy(
                            items = response.items,
                            repository = response.repository ?: it.repository,
                            branch = response.branch ?: it.branch,
                            truncated = response.truncated,
                            hasLoadedOnce = true,
                            isLoading = false,
                            errorMessage = null
                        )
                    }
                }.onFailure { error ->
                    handleGitHubAuthFailure(error)
                    val message = formatGitHubError(error, "GitHub knowledge listing failed.")
                    taskTracker.failTask(taskId, message)
                    _githubKnowledgeState.update {
                        it.copy(hasLoadedOnce = true, isLoading = false, errorMessage = message)
                    }
                    onNotice(message)
                }
        }
    }

    fun readGitHubKnowledge(path: String) {
        val cleanPath = path.trim()
        if (cleanPath.isBlank()) {
            val msg = "Please specify a document path to open."
            _githubKnowledgeState.update { it.copy(errorMessage = msg) }
            onNotice(msg)
            return
        }
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("reading GitHub knowledge")
                ?: return@launch
            _githubKnowledgeState.update { it.copy(isReading = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Reading GitHub document", cleanPath)
            gateway.readGitHubKnowledge(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                path = cleanPath
            ).onSuccess { document ->
                if (document.sha.isNotBlank()) {
                    lastKnownDocumentShas[document.path] = document.sha
                }
                taskTracker.completeTask(taskId, "Opened ${document.path}")
                _githubKnowledgeState.update {
                    it.copy(
                        isReading = false,
                        openedDocument = document,
                        repository = document.repository ?: it.repository,
                        branch = document.branch ?: it.branch,
                        errorMessage = null
                    )
                }
            }.onFailure { error ->
                handleGitHubAuthFailure(error)
                val message = formatGitHubError(error, "Unable to read \"$cleanPath\" from GitHub.")
                taskTracker.failTask(taskId, message)
                _githubKnowledgeState.update { it.copy(isReading = false, errorMessage = message) }
                onNotice(message)
            }
        }
    }

    fun dismissOpenedGitHubDocument() {
        _githubKnowledgeState.update { it.copy(openedDocument = null) }
    }

    fun saveGitHubKnowledge(path: String, content: String, expectedSha: String? = null) {
        val cleanPath = path.trim()
        val validationError = validateKnowledgeInput(cleanPath, content)
        if (validationError != null) {
            _githubKnowledgeState.update { it.copy(errorMessage = validationError) }
            onNotice(validationError)
            return
        }
        val cleanExpectedSha = expectedSha?.trim()?.takeIf { it.isNotEmpty() }
        scope.launch {
            val currentSettings = requireConfiguredAndSignedIn("saving GitHub knowledge")
                ?: return@launch
            val taskId = taskTracker.startTask("Saving GitHub knowledge", cleanPath)
            _githubKnowledgeState.update { it.copy(isSaving = true, errorMessage = null) }
            gateway.writeGitHubKnowledge(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                path = cleanPath,
                content = content,
                expectedSha = cleanExpectedSha
            ).onSuccess { response ->
                val savedSha = response.sha?.takeIf { it.isNotBlank() }
                if (savedSha != null) {
                    lastKnownDocumentShas[response.path] = savedSha
                }
                taskTracker.completeTask(taskId, "Saved ${response.path} to GitHub")
                _githubKnowledgeState.update { state ->
                    val updatedDoc = if (state.openedDocument?.path == response.path && savedSha != null) {
                        state.openedDocument.copy(
                            content = content,
                            sha = savedSha,
                            sizeBytes = response.sizeBytes.takeIf { it > 0L }
                                ?: content.toByteArray(Charsets.UTF_8).size.toLong(),
                            branch = response.branch ?: state.openedDocument.branch,
                            repository = response.repository ?: state.openedDocument.repository
                        )
                    } else {
                        state.openedDocument
                    }
                    state.copy(
                        isSaving = false,
                        lastSavedPath = response.path,
                        lastSavedSha = savedSha,
                        repository = response.repository ?: state.repository,
                        branch = response.branch ?: state.branch,
                        openedDocument = updatedDoc,
                        errorMessage = null
                    )
                }
                refreshGitHubKnowledge()
                onNotice("Saved \"${response.path}\" to your private GitHub knowledge storage.")
            }.onFailure { error ->
                handleGitHubAuthFailure(error)
                val message = formatGitHubError(error, "GitHub knowledge save failed.")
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

            val targetPath = "conversations/$safeId.md"
            _githubKnowledgeState.update {
                it.copy(isBackingUp = true, backupStatusMessage = "Backing up $targetPath…", backupErrorMessage = null)
            }

            val result = backupWithTransientRetry(
                workerUrl = settings.workerBaseUrl,
                timeoutSeconds = settings.timeoutSeconds,
                path = targetPath,
                content = transcript
            )
            result.onSuccess { response ->
                val savedSha = response.sha?.takeIf { it.isNotBlank() }
                if (savedSha != null) {
                    lastKnownDocumentShas[response.path] = savedSha
                }
                _githubKnowledgeState.update {
                    it.copy(
                        isBackingUp = false,
                        lastBackedUpPath = response.path,
                        repository = response.repository ?: it.repository,
                        branch = response.branch ?: it.branch,
                        backupStatusMessage = "Backed up ${response.path}",
                        backupErrorMessage = null
                    )
                }
            }.onFailure { error ->
                handleGitHubAuthFailure(error)
                val apiErr = error as? BackendApiException
                val message = when (apiErr?.code) {
                    "STALE_DOCUMENT_VERSION", "GITHUB_CONFLICT", "EXPECTED_SHA_REQUIRED" ->
                        "Auto-backup skipped for $targetPath: a newer remote version exists. Local Room archive preserved."
                    else -> formatGitHubError(error, "Automatic GitHub conversation backup failed. Local Room archive preserved.")
                }
                _githubKnowledgeState.update {
                    it.copy(
                        isBackingUp = false,
                        backupStatusMessage = null,
                        backupErrorMessage = message
                    )
                }
            }
        }
    }

    private suspend fun backupWithTransientRetry(
        workerUrl: String,
        timeoutSeconds: Int,
        path: String,
        content: String,
        maxRetries: Int = 2
    ): Result<com.example.core.network.GitHubKnowledgeWriteResponse> {
        var cachedSha = lastKnownDocumentShas[path]
        var attempt = 0
        while (true) {
            if (cachedSha == null) {
                val readResult = gateway.readGitHubKnowledge(workerUrl, timeoutSeconds, path)
                if (readResult.isSuccess) {
                    cachedSha = readResult.getOrNull()?.sha?.takeIf { it.isNotBlank() }
                    if (cachedSha != null) {
                        lastKnownDocumentShas[path] = cachedSha
                    }
                } else {
                    val readError = readResult.exceptionOrNull()
                    val apiCode = (readError as? BackendApiException)?.code
                    if (apiCode != "GITHUB_NOT_FOUND") {
                        if (attempt < maxRetries && isTransientGitHubError(readError)) {
                            attempt++
                            delay(backupDelayFor(readError, attempt))
                            continue
                        }
                        return Result.failure(readError ?: IllegalStateException("Unable to read current GitHub document."))
                    }
                }
            }

            val writeResult = gateway.writeGitHubKnowledge(
                rawUrl = workerUrl,
                timeoutSeconds = timeoutSeconds,
                path = path,
                content = content,
                expectedSha = cachedSha
            )
            if (writeResult.isSuccess) {
                return writeResult
            }
            val writeError = writeResult.exceptionOrNull()
            // Never auto-overwrite remote version conflicts (409 STALE_DOCUMENT_VERSION / EXPECTED_SHA_REQUIRED)
            if (attempt < maxRetries && isTransientGitHubError(writeError)) {
                attempt++
                delay(backupDelayFor(writeError, attempt))
                continue
            }
            return Result.failure(writeError ?: IllegalStateException("GitHub backup write failed."))
        }
    }

    private fun backupDelayFor(error: Throwable?, attempt: Int): Long {
        if (backupRetryDelayMs <= 0L) return 0L
        val retryAfterSec = (error as? BackendApiException)?.retryAfterSeconds
        if (retryAfterSec != null && retryAfterSec in 1L..10L) {
            return retryAfterSec * 1_000L
        }
        return backupRetryDelayMs * attempt
    }

    private fun isTransientGitHubError(error: Throwable?): Boolean {
        if (error is IOException) return true
        val apiErr = error as? BackendApiException ?: return false
        return apiErr.httpCode in setOf(429, 502, 503, 504) ||
            apiErr.code in setOf("GITHUB_RATE_LIMITED", "GITHUB_TIMEOUT", "GITHUB_NETWORK_ERROR", "GITHUB_UPSTREAM_ERROR")
    }

    private fun handleGitHubAuthFailure(error: Throwable?) {
        val apiErr = error as? BackendApiException ?: return
        if (apiErr.httpCode == 401 && apiErr.code != "GITHUB_UNAUTHORIZED") {
            onRequireSignedOutState()
        }
    }

    private fun formatGitHubError(error: Throwable?, fallback: String): String =
        (error as? BackendApiException)?.message
            ?: error?.localizedMessage
            ?: fallback

    private fun validateKnowledgeInput(path: String, content: String): String? {
        if (path.isBlank() || content.isBlank()) {
            return "A file path and non-empty content are required."
        }
        if (path.startsWith("/") || path.contains("..") || path.contains("\\")) {
            return "File path must be a clean relative path without '..' or leading slash."
        }
        val allowed = listOf(".md", ".txt", ".json", ".csv")
        if (allowed.none { path.endsWith(it, ignoreCase = true) }) {
            return "Supported document formats: .md, .txt, .json, or .csv."
        }
        if (content.toByteArray(Charsets.UTF_8).size > 256 * 1024) {
            return "Document exceeds the 256 KiB GitHub knowledge limit."
        }
        return null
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
