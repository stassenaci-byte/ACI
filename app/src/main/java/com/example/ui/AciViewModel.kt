package com.example.ui

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.di.AciAppContainer
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveSlotStatus
import com.example.core.model.StagedFile
import com.example.core.model.ConversationTurn
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

sealed interface CreationsUiState {
    data object NotConfigured : CreationsUiState
    data object ReadyToSync : CreationsUiState
    data object Loading : CreationsUiState
    data class Ready(val items: List<CreationArtifact>) : CreationsUiState
    data class Error(val message: String) : CreationsUiState
}

data class MemoryTelemetryState(
    val isLoading: Boolean = false,
    val episodicCount: Int? = null,
    val semanticCount: Int? = null,
    val proceduralCount: Int? = null,
    val errorMessage: String? = null
)

class AciViewModel(
    private val container: AciAppContainer
) : ViewModel() {

    private val settingsRepo = container.settingsRepository
    private val fileRepo = container.localFileRepository
    private val gateway = container.backendGateway
    private val taskTracker = container.taskTracker

    val deviceNetworkStatus: StateFlow<DeviceNetworkStatus> =
        container.networkMonitor.observeStatus()
            .stateIn(
                scope = viewModelScope,
                started = SharingStarted.WhileSubscribed(5_000),
                initialValue = DeviceNetworkStatus.Offline
            )

    val settings: StateFlow<AciSettings> =
        settingsRepo.settingsFlow.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(5_000),
            initialValue = AciSettings()
        )

    val stagedFiles: StateFlow<List<StagedFile>> =
        fileRepo.stagedFilesFlow.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(5_000),
            initialValue = emptyList()
        )

    val backgroundTasks: StateFlow<List<BackgroundTask>> = taskTracker.tasks

    private val _connectionState =
        MutableStateFlow<BackendConnectionState>(BackendConnectionState.NotConfigured)
    val connectionState: StateFlow<BackendConnectionState> = _connectionState.asStateFlow()

    private val _conversationTurns = MutableStateFlow<List<ConversationTurn>>(emptyList())
    val conversationTurns: StateFlow<List<ConversationTurn>> = _conversationTurns.asStateFlow()

    private val _promptDraft = MutableStateFlow("")
    val promptDraft: StateFlow<String> = _promptDraft.asStateFlow()

    private val _attachedFileIds = MutableStateFlow<Set<String>>(emptySet())
    val attachedFileIds: StateFlow<Set<String>> = _attachedFileIds.asStateFlow()

    private val _isSendingTurn = MutableStateFlow(false)
    val isSendingTurn: StateFlow<Boolean> = _isSendingTurn.asStateFlow()

    private val _creationsState = MutableStateFlow<CreationsUiState>(CreationsUiState.NotConfigured)
    val creationsState: StateFlow<CreationsUiState> = _creationsState.asStateFlow()

    private val _selectedCreationCategory = MutableStateFlow(CreationCategory.All)
    val selectedCreationCategory: StateFlow<CreationCategory> =
        _selectedCreationCategory.asStateFlow()

    private val _memoryState = MutableStateFlow(MemoryTelemetryState())
    val memoryState: StateFlow<MemoryTelemetryState> = _memoryState.asStateFlow()

    private val _driveSlots = MutableStateFlow(createInitialDriveSlots())
    val driveSlots: StateFlow<List<DriveAccountSlot>> = _driveSlots.asStateFlow()

    private val _pendingOAuthUrl = MutableStateFlow<String?>(null)
    val pendingOAuthUrl: StateFlow<String?> = _pendingOAuthUrl.asStateFlow()

    private val _uiNotice = MutableStateFlow<String?>(null)
    val uiNotice: StateFlow<String?> = _uiNotice.asStateFlow()

    init {
        viewModelScope.launch {
            val initial = settingsRepo.settingsFlow.first()
            if (initial.workerBaseUrl.isNotBlank() && initial.autoProbeOnLaunch) {
                probeBackendHealth()
            } else if (initial.workerBaseUrl.isNotBlank()) {
                _connectionState.value = BackendConnectionState.SavedUnverified(initial.workerBaseUrl)
                _creationsState.value = CreationsUiState.ReadyToSync
            }
        }
    }

    fun updatePromptDraft(value: String) {
        _promptDraft.value = value
    }

    fun toggleAttachFile(fileId: String) {
        _attachedFileIds.update { current ->
            if (fileId in current) current - fileId else current + fileId
        }
    }

    fun stagePickedFiles(uris: List<Uri>, attachToPrompt: Boolean = false) {
        if (uris.isEmpty()) return
        viewModelScope.launch {
            val taskId = taskTracker.startTask(
                title = "Staging local files",
                detail = "Inspecting ${uris.size} selected item(s) via ContentResolver"
            )
            val result = fileRepo.stageUris(uris)
            result.onSuccess { staged ->
                taskTracker.completeTask(
                    id = taskId,
                    detail = "Staged ${staged.size} file(s) locally in Room"
                )
                if (attachToPrompt) {
                    _attachedFileIds.update { it + staged.map { file -> file.id } }
                }
                _uiNotice.value = "Staged ${staged.size} file(s) locally."
            }.onFailure { err ->
                taskTracker.failTask(id = taskId, detail = err.localizedMessage ?: "Staging failed")
                _uiNotice.value = err.localizedMessage ?: "Failed to stage selected files."
            }
        }
    }

    fun removeStagedFile(fileId: String) {
        viewModelScope.launch {
            _attachedFileIds.update { it - fileId }
            fileRepo.removeFile(fileId)
        }
    }

    fun clearAllStagedFiles() {
        viewModelScope.launch {
            _attachedFileIds.value = emptySet()
            fileRepo.clearAll()
            _uiNotice.value = "Cleared local file staging library."
        }
    }

    fun submitPrompt() {
        val text = _promptDraft.value.trim()
        if (text.isEmpty() || _isSendingTurn.value) return

        val attachedNames = stagedFiles.value
            .filter { it.id in _attachedFileIds.value }
            .map { it.displayName }

        val currentSettings = settings.value
        if (currentSettings.workerBaseUrl.isBlank()) {
            val userTurn = ConversationTurn(
                id = UUID.randomUUID().toString(),
                role = TurnRole.User,
                content = text,
                attachedFileNames = attachedNames,
                timestampMillis = System.currentTimeMillis(),
                status = TurnStatus.BlockedNotConfigured
            )
            val noticeTurn = ConversationTurn(
                id = UUID.randomUUID().toString(),
                role = TurnRole.SystemNotice,
                content = "Cognitive backend is not configured. Connect your Cloudflare Worker URL in Settings before sending turns — ACI will not simulate AI responses locally.",
                timestampMillis = System.currentTimeMillis(),
                status = TurnStatus.BlockedNotConfigured
            )
            _conversationTurns.update { it + userTurn + noticeTurn }
            _promptDraft.value = ""
            _attachedFileIds.value = emptySet()
            return
        }

        val userTurnId = UUID.randomUUID().toString()
        val userTurn = ConversationTurn(
            id = userTurnId,
            role = TurnRole.User,
            content = text,
            attachedFileNames = attachedNames,
            timestampMillis = System.currentTimeMillis(),
            status = TurnStatus.Sending
        )
        _conversationTurns.update { it + userTurn }
        _promptDraft.value = ""
        _attachedFileIds.value = emptySet()
        _isSendingTurn.value = true

        viewModelScope.launch {
            val taskId = taskTracker.startTask(
                title = "Cognitive turn request",
                detail = "POST /v1/chat/turns"
            )
            val result = gateway.sendChatTurn(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                prompt = text,
                attachedFileNames = attachedNames
            )
            result.onSuccess { response ->
                taskTracker.completeTask(taskId, "Received turn ${response.turnId}")
                _conversationTurns.update { turns ->
                    turns.map {
                        if (it.id == userTurnId) it.copy(status = TurnStatus.Delivered) else it
                    } + ConversationTurn(
                        id = response.turnId,
                        role = TurnRole.Assistant,
                        content = response.reply,
                        timestampMillis = System.currentTimeMillis(),
                        status = TurnStatus.Delivered
                    )
                }
            }.onFailure { err ->
                val message = err.localizedMessage ?: "Backend request failed"
                taskTracker.failTask(taskId, message)
                _conversationTurns.update { turns ->
                    turns.map {
                        if (it.id == userTurnId) {
                            it.copy(status = TurnStatus.Failed, errorDetail = message)
                        } else {
                            it
                        }
                    } + ConversationTurn(
                        id = UUID.randomUUID().toString(),
                        role = TurnRole.SystemNotice,
                        content = "Turn failed: $message",
                        timestampMillis = System.currentTimeMillis(),
                        status = TurnStatus.Failed
                    )
                }
            }
            _isSendingTurn.value = false
        }
    }

    fun clearConversation() {
        _conversationTurns.value = emptyList()
    }

    fun saveWorkerUrl(rawUrl: String, runProbeAfterSave: Boolean = true) {
        viewModelScope.launch {
            val trimmed = rawUrl.trim()
            settingsRepo.updateWorkerBaseUrl(trimmed)
            if (trimmed.isEmpty()) {
                _connectionState.value = BackendConnectionState.NotConfigured
                _creationsState.value = CreationsUiState.NotConfigured
                _memoryState.value = MemoryTelemetryState()
                _driveSlots.value = createInitialDriveSlots()
                _uiNotice.value = "Cleared backend endpoint URL."
            } else if (runProbeAfterSave) {
                probeBackendHealth(overrideUrl = trimmed)
            }
        }
    }

    fun probeBackendHealth(overrideUrl: String? = null) {
        viewModelScope.launch {
            val currentSettings = settings.value
            val urlToTest = (overrideUrl ?: currentSettings.workerBaseUrl).trim()
            if (urlToTest.isEmpty()) {
                _connectionState.value = BackendConnectionState.NotConfigured
                return@launch
            }
            _connectionState.value = BackendConnectionState.Checking(urlToTest)
            val taskId = taskTracker.startTask(
                title = "Worker health probe",
                detail = "GET $urlToTest/v1/health"
            )
            val resultState = gateway.probeHealth(urlToTest, currentSettings.timeoutSeconds)
            _connectionState.value = resultState
            when (resultState) {
                is BackendConnectionState.Connected -> {
                    taskTracker.completeTask(
                        taskId,
                        "Connected (${resultState.latencyMs} ms)"
                    )
                    if (_creationsState.value is CreationsUiState.NotConfigured) {
                        _creationsState.value = CreationsUiState.ReadyToSync
                    }
                }
                is BackendConnectionState.Error -> {
                    taskTracker.failTask(taskId, "${resultState.summary}: ${resultState.detail}")
                }
                else -> {
                    taskTracker.completeTask(taskId, "Not configured")
                }
            }
        }
    }

    fun selectCreationCategory(category: CreationCategory) {
        _selectedCreationCategory.value = category
    }

    fun refreshCreations() {
        val currentSettings = settings.value
        if (currentSettings.workerBaseUrl.isBlank()) {
            _creationsState.value = CreationsUiState.NotConfigured
            return
        }
        viewModelScope.launch {
            _creationsState.value = CreationsUiState.Loading
            val taskId = taskTracker.startTask(
                title = "Syncing creations",
                detail = "GET /v1/creations"
            )
            val result = gateway.fetchCreations(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            )
            result.onSuccess { items ->
                taskTracker.completeTask(taskId, "Loaded ${items.size} creation(s)")
                _creationsState.value = CreationsUiState.Ready(items)
            }.onFailure { err ->
                val msg = err.localizedMessage ?: "Unable to fetch creations"
                taskTracker.failTask(taskId, msg)
                _creationsState.value = CreationsUiState.Error(msg)
            }
        }
    }

    fun refreshMemorySummary() {
        val currentSettings = settings.value
        if (currentSettings.workerBaseUrl.isBlank()) {
            _memoryState.value = MemoryTelemetryState(
                errorMessage = "Configure your Cloudflare Worker URL in Settings to query D1 memory indices."
            )
            return
        }
        viewModelScope.launch {
            _memoryState.update { it.copy(isLoading = true, errorMessage = null) }
            val taskId = taskTracker.startTask(
                title = "Querying D1 memory index",
                detail = "GET /v1/memory/summary"
            )
            val result = gateway.fetchMemorySummary(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            )
            result.onSuccess { counts ->
                taskTracker.completeTask(taskId, "Memory index synced")
                _memoryState.value = MemoryTelemetryState(
                    isLoading = false,
                    episodicCount = counts.episodic,
                    semanticCount = counts.semantic,
                    proceduralCount = counts.procedural
                )
            }.onFailure { err ->
                val msg = err.localizedMessage ?: "Unable to query memory index"
                taskTracker.failTask(taskId, msg)
                _memoryState.value = MemoryTelemetryState(
                    isLoading = false,
                    errorMessage = msg
                )
            }
        }
    }

    fun initiateDriveSlotLink(slotIndex: Int) {
        val currentSettings = settings.value
        if (currentSettings.workerBaseUrl.isBlank()) {
            _driveSlots.update { list ->
                list.map {
                    if (it.slotIndex == slotIndex) {
                        it.copy(
                            status = DriveSlotStatus.WorkerBrokerRequired,
                            statusNote = "Configure Cloudflare Worker OAuth broker URL in Settings first."
                        )
                    } else {
                        it
                    }
                }
            }
            return
        }

        viewModelScope.launch {
            val taskId = taskTracker.startTask(
                title = "Drive OAuth Slot 0$slotIndex",
                detail = "POST /v1/drive/slots/$slotIndex/oauth/start"
            )
            val result = gateway.startDriveOAuth(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex
            )
            result.onSuccess { authUrl ->
                taskTracker.completeTask(taskId, "Received OAuth authorization URL")
                _pendingOAuthUrl.value = authUrl
            }.onFailure { err ->
                val msg = err.localizedMessage ?: "OAuth broker unavailable"
                taskTracker.failTask(taskId, msg)
                _driveSlots.update { list ->
                    list.map {
                        if (it.slotIndex == slotIndex) {
                            it.copy(
                                status = DriveSlotStatus.Error,
                                statusNote = msg
                            )
                        } else {
                            it
                        }
                    }
                }
            }
        }
    }

    fun consumePendingOAuthUrl() {
        _pendingOAuthUrl.value = null
    }

    fun updateTimeoutSeconds(seconds: Int) {
        viewModelScope.launch {
            settingsRepo.updateTimeoutSeconds(seconds)
        }
    }

    fun updateAutoProbeOnLaunch(enabled: Boolean) {
        viewModelScope.launch {
            settingsRepo.updateAutoProbeOnLaunch(enabled)
        }
    }

    fun updateDiagnosticLogsEnabled(enabled: Boolean) {
        viewModelScope.launch {
            settingsRepo.updateDiagnosticLogsEnabled(enabled)
        }
    }

    fun clearCompletedTasks() {
        taskTracker.clearCompleted()
    }

    fun dismissNotice() {
        _uiNotice.value = null
    }

    private fun createInitialDriveSlots(): List<DriveAccountSlot> =
        (1..5).map { idx ->
            DriveAccountSlot(
                slotIndex = idx,
                slotCode = "DRV-0$idx",
                linkedEmail = null,
                displayLabel = "Drive Slot $idx",
                status = DriveSlotStatus.Unlinked,
                statusNote = "Unlinked · OAuth brokered server-side"
            )
        }

    class Factory(private val container: AciAppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return AciViewModel(container) as T
        }
    }
}
