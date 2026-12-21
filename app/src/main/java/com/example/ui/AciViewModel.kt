package com.example.ui

import android.net.Uri
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.AiConfigInfo
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.ChatSourceCitation
import com.example.core.model.ChatUsageMetrics
import com.example.core.model.ConversationTurn
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.MemoryLayer
import com.example.core.model.MemoryRecord
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccessMode
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.OwnerAuthState
import com.example.core.model.RemoteFileItem
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.core.network.BackendApiException
import com.example.core.network.ChatDriveContextDto
import com.example.core.network.ChatSaveAsCreationDto
import com.example.core.network.ChatSaveToDriveDto
import com.example.core.network.ChatTurnRequest
import com.example.core.network.sendGroundedChatTurn
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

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

data class MemoryWorkspaceState(
    val isLoading: Boolean = false,
    val isSaving: Boolean = false,
    val records: List<MemoryRecord> = emptyList(),
    val query: String = "",
    val selectedLayer: MemoryLayer? = null,
    val errorMessage: String? = null
)

class AciViewModel(
    private val container: AciDependencies
) : ViewModel() {

    private val settingsRepo = container.settingsRepository
    private val gateway = container.backendGateway
    private val sessionStore = container.ownerSessionStore
    private val taskTracker = container.taskTracker

    val deviceNetworkStatus: StateFlow<DeviceNetworkStatus> =
        container.networkStatusFlow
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
        container.stagedFilesFlow.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(5_000),
            initialValue = emptyList()
        )

    val backgroundTasks: StateFlow<List<BackgroundTask>> = taskTracker.tasks

    private val _connectionState =
        MutableStateFlow<BackendConnectionState>(BackendConnectionState.NotConfigured)
    val connectionState: StateFlow<BackendConnectionState> = _connectionState.asStateFlow()

    private val _ownerAuthState = MutableStateFlow<OwnerAuthState>(OwnerAuthState.SignedOut)
    val ownerAuthState: StateFlow<OwnerAuthState> = _ownerAuthState.asStateFlow()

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

    private val _memoryWorkspaceState = MutableStateFlow(MemoryWorkspaceState())
    val memoryWorkspaceState: StateFlow<MemoryWorkspaceState> = _memoryWorkspaceState.asStateFlow()
    private val memoryLoadGeneration = AtomicLong(0L)

    private val _uiNotice = MutableStateFlow<String?>(null)
    val uiNotice: StateFlow<String?> = _uiNotice.asStateFlow()

    private val _pendingOAuthUrl = MutableStateFlow<String?>(null)
    val pendingOAuthUrl: StateFlow<String?> = _pendingOAuthUrl.asStateFlow()

    private val connector = GoogleConnectorController(
        container = container,
        scope = viewModelScope,
        sessionStore = sessionStore,
        taskTracker = taskTracker,
        effectiveSettings = ::effectiveSettings,
        onNotice = { msg -> _uiNotice.value = msg },
        onPendingOAuthUrl = { url -> _pendingOAuthUrl.value = url },
        onRequireSignedOutState = {
            if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                _ownerAuthState.value = OwnerAuthState.SignedOut
            }
        }
    )

    private val storageController = StorageController(
        container = container,
        scope = viewModelScope,
        sessionStore = sessionStore,
        taskTracker = taskTracker,
        effectiveSettings = ::effectiveSettings,
        onNotice = { msg -> _uiNotice.value = msg },
        onRequireSignedOutState = {
            if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                _ownerAuthState.value = OwnerAuthState.SignedOut
            }
        }
    )

    val driveSlots: StateFlow<List<DriveAccountSlot>> = connector.driveSlots
    val driveBrowserState: StateFlow<DriveBrowserState> = connector.driveBrowserState
    val aiConfig: StateFlow<AiConfigInfo> = connector.aiConfig
    val selectedGeminiModel: StateFlow<String> = connector.selectedModel
    val attachedDriveFiles: StateFlow<List<AttachedDriveFile>> = connector.attachedDriveFiles
    val saveReplyToDriveSlot: StateFlow<Int?> = connector.saveReplyToDriveSlot
    val saveReplyToDriveName: StateFlow<String> = connector.saveReplyToDriveName
    val remoteFilesState: StateFlow<RemoteFilesUiState> = storageController.remoteFilesState
    val storageManagerState: StateFlow<AutonomousStorageUiState> = storageController.storageManagerState
    val saveReplyAsCreationTitle: StateFlow<String?> = storageController.saveReplyAsCreationTitle

    private val _activeConversationId = MutableStateFlow<String?>(null)
    val activeConversationId: StateFlow<String?> = _activeConversationId.asStateFlow()

    private val authGeneration = AtomicLong(0L)

    init {
        viewModelScope.launch {
            gateway.sessionInvalidatedEvents.collect { notice ->
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    authGeneration.incrementAndGet()
                    resetOwnerScopedMemory()
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                    connector.resetOnUrlClearedOrSignOut()
                    storageController.resetOnUrlClearedOrSignOut()
                    _uiNotice.value = notice
                }
            }
        }

        viewModelScope.launch {
            val startupGeneration = authGeneration.get()
            val restored = sessionStore.hydrateCacheIfNeeded()
            if (authGeneration.get() == startupGeneration &&
                _ownerAuthState.value !is OwnerAuthState.Authenticating
            ) {
                if (restored != null) {
                    _ownerAuthState.value = OwnerAuthState.Authenticated(
                        owner = restored.owner,
                        expiresAtMillis = restored.expiresAtMillis
                    )
                } else {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
            }

            val initial = settingsRepo.settingsFlow.first()
            if (initial.workerBaseUrl.isNotBlank()) {
                if (initial.autoProbeOnLaunch) {
                    probeBackendHealth(overrideUrl = initial.workerBaseUrl)
                } else {
                    _connectionState.value = BackendConnectionState.SavedUnverified(initial.workerBaseUrl)
                    _creationsState.value = CreationsUiState.ReadyToSync
                }
                if (restored != null && authGeneration.get() == startupGeneration) {
                    verifyRestoredSessionInternal(
                        currentSettings = initial,
                        silentIfOffline = true,
                        expectedGeneration = startupGeneration
                    )
                }
            }
        }
    }

    private suspend fun effectiveSettings(): AciSettings {
        val current = settings.value
        return if (current.workerBaseUrl.isNotBlank()) current else settingsRepo.settingsFlow.first()
    }

    private fun defaultDeviceLabel(): String? {
        val model = Build.MODEL?.trim().orEmpty()
        return model.takeIf { it.isNotEmpty() }?.take(80)
    }

    fun clearAuthError() {
        if (_ownerAuthState.value is OwnerAuthState.Error) {
            _ownerAuthState.value = OwnerAuthState.SignedOut
        }
    }

    fun bootstrapOwner(
        email: String,
        displayName: String,
        password: String,
        bootstrapSecret: String,
        deviceLabel: String? = null
    ) {
        if (_ownerAuthState.value is OwnerAuthState.Authenticating) return

        val opGeneration = authGeneration.incrementAndGet()
        _ownerAuthState.value = OwnerAuthState.Authenticating

        viewModelScope.launch {
            try {
                val currentSettings = effectiveSettings()
                if (currentSettings.workerBaseUrl.isBlank()) {
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = null,
                            message = "Configure your Cloudflare Worker HTTPS URL first."
                        )
                    }
                    return@launch
                }
                val trimmedEmail = email.trim()
                if (trimmedEmail.isEmpty() || password.length < 12 || bootstrapSecret.isBlank()) {
                    val message = when {
                        trimmedEmail.isEmpty() -> "Enter an owner email address."
                        password.length < 12 -> "Password must be at least 12 characters."
                        else -> "Enter the Worker bootstrap secret."
                    }
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = if (password.length < 12 && trimmedEmail.isNotEmpty()) "WEAK_PASSWORD" else "INVALID_REQUEST",
                            message = message
                        )
                    }
                    return@launch
                }

                val taskId = taskTracker.startTask(
                    title = "Owner setup",
                    detail = "POST /v1/owner/bootstrap"
                )
                val result = gateway.bootstrapOwner(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    email = trimmedEmail,
                    displayName = displayName,
                    password = password,
                    bootstrapSecret = bootstrapSecret,
                    deviceLabel = deviceLabel?.trim()?.takeIf { it.isNotEmpty() } ?: defaultDeviceLabel()
                )
                result.onSuccess { record ->
                    if (authGeneration.get() != opGeneration) {
                        sessionStore.clearSessionIfMatches(record.sessionToken)
                        taskTracker.failTask(taskId, "Superseded by newer authentication state")
                        return@onSuccess
                    }
                    taskTracker.completeTask(taskId, "Owner initialized")
                    _ownerAuthState.value = OwnerAuthState.Authenticated(
                        owner = record.owner,
                        expiresAtMillis = record.expiresAtMillis,
                        lastVerifiedAtMillis = System.currentTimeMillis()
                    )
                    connector.refreshMetadataSilently()
                    _uiNotice.value = "Owner account initialized and signed in."
                }.onFailure { err ->
                    val apiErr = err as? BackendApiException
                    val msg = apiErr?.message ?: err.localizedMessage ?: "Owner setup failed."
                    taskTracker.failTask(taskId, msg)
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = apiErr?.code,
                            message = msg,
                            retryAfterSeconds = apiErr?.retryAfterSeconds
                        )
                    }
                }
            } catch (ce: CancellationException) {
                if (authGeneration.get() == opGeneration &&
                    _ownerAuthState.value is OwnerAuthState.Authenticating
                ) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                throw ce
            }
        }
    }

    fun loginOwner(
        email: String,
        password: String,
        deviceLabel: String? = null
    ) {
        if (_ownerAuthState.value is OwnerAuthState.Authenticating) return

        val opGeneration = authGeneration.incrementAndGet()
        _ownerAuthState.value = OwnerAuthState.Authenticating

        viewModelScope.launch {
            try {
                val currentSettings = effectiveSettings()
                if (currentSettings.workerBaseUrl.isBlank()) {
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = null,
                            message = "Configure your Cloudflare Worker HTTPS URL first."
                        )
                    }
                    return@launch
                }
                val trimmedEmail = email.trim()
                if (trimmedEmail.isEmpty() || password.isEmpty()) {
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = "INVALID_REQUEST",
                            message = "Enter both email and password."
                        )
                    }
                    return@launch
                }

                val taskId = taskTracker.startTask(
                    title = "Owner sign-in",
                    detail = "POST /v1/owner/login"
                )
                val result = gateway.loginOwner(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    email = trimmedEmail,
                    password = password,
                    deviceLabel = deviceLabel?.trim()?.takeIf { it.isNotEmpty() } ?: defaultDeviceLabel()
                )
                result.onSuccess { record ->
                    if (authGeneration.get() != opGeneration) {
                        sessionStore.clearSessionIfMatches(record.sessionToken)
                        taskTracker.failTask(taskId, "Superseded by newer authentication state")
                        return@onSuccess
                    }
                    taskTracker.completeTask(taskId, "Signed in")
                    _ownerAuthState.value = OwnerAuthState.Authenticated(
                        owner = record.owner,
                        expiresAtMillis = record.expiresAtMillis,
                        lastVerifiedAtMillis = System.currentTimeMillis()
                    )
                    connector.refreshMetadataSilently()
                    _uiNotice.value = "Signed in as ${record.owner.displayName}."
                }.onFailure { err ->
                    val apiErr = err as? BackendApiException
                    val msg = apiErr?.message ?: err.localizedMessage ?: "Sign-in failed."
                    taskTracker.failTask(taskId, msg)
                    if (authGeneration.get() == opGeneration) {
                        _ownerAuthState.value = OwnerAuthState.Error(
                            code = apiErr?.code,
                            message = msg,
                            retryAfterSeconds = apiErr?.retryAfterSeconds
                        )
                    }
                }
            } catch (ce: CancellationException) {
                if (authGeneration.get() == opGeneration &&
                    _ownerAuthState.value is OwnerAuthState.Authenticating
                ) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                throw ce
            }
        }
    }

    fun verifyOwnerSession() {
        if (_ownerAuthState.value is OwnerAuthState.Authenticating) return
        val expectedGeneration = authGeneration.get()
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _uiNotice.value = "Configure your Cloudflare Worker HTTPS URL first."
                return@launch
            }
            verifyRestoredSessionInternal(
                currentSettings = currentSettings,
                silentIfOffline = false,
                expectedGeneration = expectedGeneration
            )
        }
    }

    private suspend fun verifyRestoredSessionInternal(
        currentSettings: AciSettings,
        silentIfOffline: Boolean = true,
        expectedGeneration: Long = authGeneration.get()
    ) {
        if (authGeneration.get() != expectedGeneration ||
            _ownerAuthState.value is OwnerAuthState.Authenticating
        ) {
            return
        }

        val currentSession = sessionStore.hydrateCacheIfNeeded()
        if (authGeneration.get() != expectedGeneration ||
            _ownerAuthState.value is OwnerAuthState.Authenticating
        ) {
            return
        }
        val hasUnverifiedStoredSession = sessionStore.hasUnverifiedStoredSession()
        if (currentSession == null && !hasUnverifiedStoredSession) {
            if (sessionStore.getCachedValidToken() == null &&
                _ownerAuthState.value !is OwnerAuthState.Authenticating
            ) {
                _ownerAuthState.value = OwnerAuthState.SignedOut
                if (!silentIfOffline) {
                    _uiNotice.value = "No active owner session. Please sign in."
                }
            }
            return
        }
        val expectedTokenBeforeVerify = currentSession?.sessionToken
            ?: sessionStore.peekUnverifiedTokenForVerification()

        val taskId = taskTracker.startTask(
            title = "Verify owner session",
            detail = "GET /v1/owner/session"
        )
        val result = gateway.verifyOwnerSession(
            rawUrl = currentSettings.workerBaseUrl,
            timeoutSeconds = currentSettings.timeoutSeconds
        )
        if (authGeneration.get() != expectedGeneration ||
            _ownerAuthState.value is OwnerAuthState.Authenticating
        ) {
            taskTracker.completeTask(taskId, "Ignored stale session verification")
            return
        }

        result.onSuccess { status ->
            val activeSession = sessionStore.hydrateCacheIfNeeded()
            if (authGeneration.get() != expectedGeneration ||
                _ownerAuthState.value is OwnerAuthState.Authenticating ||
                activeSession == null ||
                (expectedTokenBeforeVerify != null && activeSession.sessionToken != expectedTokenBeforeVerify)
            ) {
                taskTracker.completeTask(taskId, "Ignored stale session verification")
                return@onSuccess
            }
            taskTracker.completeTask(taskId, "Session active")
            _ownerAuthState.value = OwnerAuthState.Authenticated(
                owner = com.example.core.model.OwnerProfile(
                    id = status.owner.id,
                    email = status.owner.email,
                    displayName = status.owner.displayName
                ),
                expiresAtMillis = activeSession.expiresAtMillis,
                sessionId = status.sessionId,
                lastVerifiedAtMillis = System.currentTimeMillis()
            )
            connector.refreshMetadataSilently()
            if (!silentIfOffline) {
                _uiNotice.value = "Owner session verified."
            }
        }.onFailure { err ->
            val apiErr = err as? BackendApiException
            val msg = apiErr?.message ?: err.localizedMessage ?: "Session check failed."
            taskTracker.failTask(taskId, msg)
            if (authGeneration.get() != expectedGeneration ||
                _ownerAuthState.value is OwnerAuthState.Authenticating
            ) {
                return@onFailure
            }
            if (apiErr?.httpCode == 401 && sessionStore.getCachedValidToken() == null) {
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                if (!silentIfOffline && apiErr.code == "SESSION_EXPIRY_UNVERIFIED") {
                    _uiNotice.value = "Unable to verify session: $msg"
                }
            } else if (!silentIfOffline) {
                _uiNotice.value = "Unable to verify session: $msg"
            }
        }
    }

    fun logoutOwner() {
        val opGeneration = authGeneration.incrementAndGet()
        resetOwnerScopedMemory()
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask(
                title = "Owner sign-out",
                detail = "POST /v1/owner/logout"
            )
            val result = gateway.logoutOwner(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds
            )
            if (authGeneration.get() == opGeneration) {
                _ownerAuthState.value = OwnerAuthState.SignedOut
                connector.resetOnUrlClearedOrSignOut()
                storageController.resetOnUrlClearedOrSignOut()
                _activeConversationId.value = null
            }
            result.onSuccess {
                taskTracker.completeTask(taskId, "Session revoked and cleared")
                _uiNotice.value = "Signed out."
            }.onFailure { err ->
                taskTracker.completeTask(taskId, "Local session cleared")
                _uiNotice.value = "Signed out locally (${err.localizedMessage ?: "Worker unreachable"})."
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
            val result = container.stageUris(uris)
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
            container.removeStagedFile(fileId)
        }
    }

    fun clearAllStagedFiles() {
        viewModelScope.launch {
            _attachedFileIds.value = emptySet()
            container.clearAllStagedFiles()
            _uiNotice.value = "Cleared local file staging library."
        }
    }

    fun submitPrompt() {
        val text = _promptDraft.value.trim()
        if (text.isEmpty() || _isSendingTurn.value) return

        val attachedNames = stagedFiles.value
            .filter { it.id in _attachedFileIds.value }
            .map { it.displayName }

        val driveAttachments = attachedDriveFiles.value
        val combinedAttachedLabels = attachedNames + driveAttachments.map {
            "DRV-0${it.slotIndex}: ${it.file.name}"
        }
        val selectedModel = selectedGeminiModel.value
        val targetSaveSlot = saveReplyToDriveSlot.value
        val targetSaveName = saveReplyToDriveName.value
        val targetCreationTitle = saveReplyAsCreationTitle.value

        _isSendingTurn.value = true
        _promptDraft.value = ""
        _attachedFileIds.value = emptySet()

        viewModelScope.launch {
            try {
                val currentSettings = effectiveSettings()
                if (currentSettings.workerBaseUrl.isBlank()) {
                    val userTurn = ConversationTurn(
                        id = UUID.randomUUID().toString(),
                        role = TurnRole.User,
                        content = text,
                        attachedFileNames = combinedAttachedLabels,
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
                    return@launch
                }

                val session = sessionStore.hydrateCacheIfNeeded()
                if (session == null) {
                    if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                        _ownerAuthState.value = OwnerAuthState.SignedOut
                    }
                    val userTurn = ConversationTurn(
                        id = UUID.randomUUID().toString(),
                        role = TurnRole.User,
                        content = text,
                        attachedFileNames = combinedAttachedLabels,
                        timestampMillis = System.currentTimeMillis(),
                        status = TurnStatus.BlockedNotConfigured
                    )
                    val noticeTurn = ConversationTurn(
                        id = UUID.randomUUID().toString(),
                        role = TurnRole.SystemNotice,
                        content = "Owner sign-in required. Open Settings and sign in before sending cognitive turns.",
                        timestampMillis = System.currentTimeMillis(),
                        status = TurnStatus.BlockedNotConfigured
                    )
                    _conversationTurns.update { it + userTurn + noticeTurn }
                    _uiNotice.value = "Sign in from Settings before sending turns."
                    return@launch
                }

                val userTurnId = UUID.randomUUID().toString()
                val userTurn = ConversationTurn(
                    id = userTurnId,
                    role = TurnRole.User,
                    content = text,
                    attachedFileNames = combinedAttachedLabels,
                    timestampMillis = System.currentTimeMillis(),
                    status = TurnStatus.Sending
                )
                _conversationTurns.update { it + userTurn }

                val driveCtx = driveAttachments.firstOrNull()?.let { first ->
                    val slot = first.slotIndex
                    ChatDriveContextDto(
                        slotIndex = slot,
                        fileIds = driveAttachments.filter { it.slotIndex == slot }.map { it.file.id }
                    )
                }
                val saveToDriveDto = if (targetSaveSlot != null && targetSaveName.isNotBlank()) {
                    ChatSaveToDriveDto(
                        slotIndex = targetSaveSlot,
                        fileName = targetSaveName,
                        mimeType = "text/markdown"
                    )
                } else null
                val saveAsCreationDto = targetCreationTitle?.let {
                    ChatSaveAsCreationDto(title = it, category = "document")
                }

                val taskId = taskTracker.startTask(
                    title = "Gemini turn ($selectedModel)",
                    detail = if (driveCtx != null) {
                        "Grounded in ${driveCtx.fileIds.size} Drive file(s)"
                    } else {
                        "POST /v1/chat/turns"
                    }
                )
                val result = gateway.sendGroundedChatTurn(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds.coerceAtLeast(30),
                    request = ChatTurnRequest(
                        prompt = text,
                        attachedFileNames = attachedNames,
                        conversationId = _activeConversationId.value,
                        model = selectedModel,
                        driveContext = driveCtx,
                        saveAsCreation = saveAsCreationDto,
                        saveToDrive = saveToDriveDto
                    )
                )
                result.onSuccess { response ->
                    taskTracker.completeTask(
                        taskId,
                        "Gemini (${response.model ?: selectedModel}) · ${response.usage?.totalTokens ?: 0} tokens"
                    )
                    if (!response.conversationId.isNullOrBlank()) {
                        _activeConversationId.value = response.conversationId
                    }
                    connector.clearAttachedDriveFiles()
                    if (targetSaveSlot != null) {
                        connector.configureSaveReplyToDrive(null)
                    }
                    if (targetCreationTitle != null) {
                        storageController.configureSaveReplyAsCreation(null)
                    }
                    _conversationTurns.update { turns ->
                        turns.map {
                            if (it.id == userTurnId) it.copy(status = TurnStatus.Delivered) else it
                        } + ConversationTurn(
                            id = response.turnId,
                            role = TurnRole.Assistant,
                            content = response.reply,
                            timestampMillis = System.currentTimeMillis(),
                            status = TurnStatus.Delivered,
                            conversationId = response.conversationId,
                            model = response.model ?: selectedModel,
                            usage = response.usage?.let {
                                ChatUsageMetrics(
                                    promptTokens = it.promptTokens,
                                    candidatesTokens = it.candidatesTokens,
                                    totalTokens = it.totalTokens
                                )
                            },
                            latencyMs = response.latencyMs,
                            sources = response.sources.map { s ->
                                ChatSourceCitation(
                                    sourceType = s.sourceType,
                                    driveSlotIndex = s.driveSlotIndex,
                                    driveFileId = s.driveFileId,
                                    fileName = s.fileName,
                                    mimeType = s.mimeType,
                                    groundingMode = s.groundingMode,
                                    excerptPreview = s.excerptPreview
                                )
                            },
                            warnings = response.warnings,
                            savedToDriveFileName = response.savedDriveFile?.name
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
            } finally {
                _isSendingTurn.value = false
            }
        }
    }

    fun clearConversation() {
        _conversationTurns.value = emptyList()
        _activeConversationId.value = null
    }

    fun saveWorkerUrl(rawUrl: String, runProbeAfterSave: Boolean = true) {
        viewModelScope.launch {
            val trimmed = rawUrl.trim()
            val previousUrl = settingsRepo.settingsFlow.first().workerBaseUrl.trim()
            if (trimmed != previousUrl) {
                // A bearer session belongs to the Worker it was issued by. Never carry it
                // to a different endpoint, where it could be disclosed to an unrelated host.
                authGeneration.incrementAndGet()
                resetOwnerScopedMemory()
                sessionStore.clearSession()
                _ownerAuthState.value = OwnerAuthState.SignedOut
                _activeConversationId.value = null
                _conversationTurns.value = emptyList()
                connector.resetOnUrlClearedOrSignOut()
                storageController.resetOnUrlClearedOrSignOut()
            }
            settingsRepo.updateWorkerBaseUrl(trimmed)
            if (trimmed.isEmpty()) {
                _connectionState.value = BackendConnectionState.NotConfigured
                _creationsState.value = CreationsUiState.NotConfigured
                _memoryState.value = MemoryTelemetryState()
                resetOwnerScopedMemory()
                connector.resetOnUrlClearedOrSignOut()
                storageController.resetOnUrlClearedOrSignOut()
                _uiNotice.value = "Cleared backend endpoint URL."
            } else if (runProbeAfterSave) {
                probeBackendHealth(overrideUrl = trimmed)
            } else if (trimmed != previousUrl) {
                _connectionState.value = BackendConnectionState.SavedUnverified(trimmed)
                _creationsState.value = CreationsUiState.ReadyToSync
            }
        }
    }

    fun probeBackendHealth(overrideUrl: String? = null) {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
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
            if (sessionStore.hasTrustedServerTime() &&
                sessionStore.hasUnverifiedStoredSession() &&
                _ownerAuthState.value !is OwnerAuthState.Authenticating
            ) {
                verifyRestoredSessionInternal(
                    currentSettings = effectiveSettings(),
                    silentIfOffline = true,
                    expectedGeneration = authGeneration.get()
                )
            }
        }
    }

    fun selectCreationCategory(category: CreationCategory) {
        _selectedCreationCategory.value = category
    }

    fun refreshCreations() {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _creationsState.value = CreationsUiState.NotConfigured
                return@launch
            }
            val session = sessionStore.hydrateCacheIfNeeded()
            if (session == null) {
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                val msg = "Owner sign-in required. Open Settings to sign in before syncing creations."
                _creationsState.value = CreationsUiState.Error(msg)
                _uiNotice.value = msg
                return@launch
            }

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

    /**
     * Invalidates in-flight memory reads and removes owner-scoped records from the UI.
     * Called whenever the owner session or its backend boundary changes.
     */
    private fun resetOwnerScopedMemory() {
        memoryLoadGeneration.incrementAndGet()
        _memoryState.value = MemoryTelemetryState()
        _memoryWorkspaceState.value = MemoryWorkspaceState()
    }

    fun refreshMemorySummary() {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _memoryState.value = MemoryTelemetryState(
                    errorMessage = "Configure your Cloudflare Worker URL in Settings to query D1 memory indices."
                )
                return@launch
            }
            val session = sessionStore.hydrateCacheIfNeeded()
            if (session == null) {
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                val msg = "Owner sign-in required. Open Settings to sign in before querying D1 memory."
                _memoryState.value = MemoryTelemetryState(errorMessage = msg)
                _uiNotice.value = msg
                return@launch
            }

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

    fun refreshMemoryRecords() {
        loadMemoryRecords(_memoryWorkspaceState.value.query, _memoryWorkspaceState.value.selectedLayer)
    }

    fun searchMemoryRecords(query: String, layer: MemoryLayer? = _memoryWorkspaceState.value.selectedLayer) {
        _memoryWorkspaceState.update { it.copy(query = query, selectedLayer = layer) }
        loadMemoryRecords(query, layer)
    }

    private fun loadMemoryRecords(query: String, layer: MemoryLayer?) {
        val requestGeneration = memoryLoadGeneration.incrementAndGet()
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _memoryWorkspaceState.update { it.copy(errorMessage = "Configure the Worker URL in Settings before accessing saved memory.") }
                return@launch
            }
            val session = sessionStore.hydrateCacheIfNeeded()
            if (session == null) {
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) _ownerAuthState.value = OwnerAuthState.SignedOut
                _memoryWorkspaceState.update { it.copy(errorMessage = "Owner sign-in required to access saved memory.") }
                return@launch
            }
            if (memoryLoadGeneration.get() != requestGeneration) return@launch
            _memoryWorkspaceState.update { it.copy(isLoading = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Loading saved memory", "GET /v1/memory/records")
            val result = gateway.listMemoryRecords(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                query = query,
                layer = layer
            )
            result.onSuccess { records ->
                if (memoryLoadGeneration.get() != requestGeneration) {
                    taskTracker.completeTask(taskId, "Superseded by a newer memory query")
                    return@onSuccess
                }
                taskTracker.completeTask(taskId, "Loaded ${records.size} memory record(s)")
                _memoryWorkspaceState.update { it.copy(isLoading = false, records = records, errorMessage = null) }
            }.onFailure { error ->
                if (memoryLoadGeneration.get() != requestGeneration) {
                    taskTracker.completeTask(taskId, "Superseded by a newer memory query")
                    return@onFailure
                }
                val message = error.localizedMessage ?: "Unable to load saved memory"
                taskTracker.failTask(taskId, message)
                _memoryWorkspaceState.update { it.copy(isLoading = false, errorMessage = message) }
            }
        }
    }

    fun saveMemoryRecord(
        id: String?,
        layer: MemoryLayer,
        title: String,
        contentSummary: String
    ) {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            val session = sessionStore.hydrateCacheIfNeeded()
            if (currentSettings.workerBaseUrl.isBlank() || session == null) {
                _memoryWorkspaceState.update { it.copy(errorMessage = "A configured Worker and active owner session are required to save memory.") }
                return@launch
            }
            val requestAuthGeneration = authGeneration.get()
            _memoryWorkspaceState.update { it.copy(isSaving = true, errorMessage = null) }
            val taskId = taskTracker.startTask(
                if (id == null) "Creating memory record" else "Updating memory record",
                "Owner-scoped D1 memory"
            )
            val result = if (id == null) {
                gateway.createMemoryRecord(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, layer, title, contentSummary)
            } else {
                gateway.updateMemoryRecord(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, id, layer, title, contentSummary)
            }
            result.onSuccess {
                if (authGeneration.get() != requestAuthGeneration) {
                    taskTracker.completeTask(taskId, "Memory save completed after owner context changed")
                    return@onSuccess
                }
                taskTracker.completeTask(taskId, "Memory record saved")
                _memoryWorkspaceState.update { it.copy(isSaving = false) }
                refreshMemorySummary()
                loadMemoryRecords(_memoryWorkspaceState.value.query, _memoryWorkspaceState.value.selectedLayer)
            }.onFailure { error ->
                if (authGeneration.get() != requestAuthGeneration) {
                    taskTracker.completeTask(taskId, "Memory save ended after owner context changed")
                    return@onFailure
                }
                val message = error.localizedMessage ?: "Unable to save memory record"
                taskTracker.failTask(taskId, message)
                _memoryWorkspaceState.update { it.copy(isSaving = false, errorMessage = message) }
            }
        }
    }

    fun deleteMemoryRecord(id: String) {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) {
                _memoryWorkspaceState.update { it.copy(errorMessage = "An active owner session is required to delete memory.") }
                return@launch
            }
            val requestAuthGeneration = authGeneration.get()
            val taskId = taskTracker.startTask("Deleting memory record", "DELETE /v1/memory/records")
            val result = gateway.deleteMemoryRecord(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, id)
            result.onSuccess {
                if (authGeneration.get() != requestAuthGeneration) {
                    taskTracker.completeTask(taskId, "Memory deletion completed after owner context changed")
                    return@onSuccess
                }
                taskTracker.completeTask(taskId, "Memory record deleted")
                loadMemoryRecords(_memoryWorkspaceState.value.query, _memoryWorkspaceState.value.selectedLayer)
                refreshMemorySummary()
            }.onFailure { error ->
                if (authGeneration.get() != requestAuthGeneration) {
                    taskTracker.completeTask(taskId, "Memory deletion ended after owner context changed")
                    return@onFailure
                }
                val message = error.localizedMessage ?: "Unable to delete memory record"
                taskTracker.failTask(taskId, message)
                _memoryWorkspaceState.update { it.copy(errorMessage = message) }
            }
        }
    }

    fun selectGeminiModel(model: String) = connector.selectGeminiModel(model)

    fun configureSaveReplyToDrive(slotIndex: Int?, fileName: String? = null) =
        connector.configureSaveReplyToDrive(slotIndex, fileName)

    fun toggleAttachDriveFile(slotIndex: Int, file: DriveFileItem) =
        connector.toggleAttachDriveFile(slotIndex, file)

    fun refreshDriveSlots() = connector.refreshDriveSlots()

    fun initiateDriveSlotLink(slotIndex: Int, accessMode: DriveAccessMode = DriveAccessMode.ReadOnly) =
        connector.initiateDriveSlotLink(slotIndex, accessMode)

    fun disconnectDriveSlot(slotIndex: Int) = connector.disconnectDriveSlot(slotIndex)

    fun refreshDriveSlotToken(slotIndex: Int) = connector.refreshDriveSlotToken(slotIndex)

    fun openDriveSlotBrowser(slotIndex: Int) = connector.openDriveSlotBrowser(slotIndex)

    fun openDriveFolder(folder: DriveFileItem) = connector.openDriveFolder(folder)

    fun navigateDriveBreadcrumb(index: Int) = connector.navigateDriveBreadcrumb(index)

    fun updateDriveSearchQuery(query: String) = connector.updateDriveSearchQuery(query)

    fun searchActiveDriveSlot() = connector.searchActiveDriveSlot()

    fun loadMoreDriveFiles() = connector.loadMoreDriveFiles()

    fun createDriveFolder(name: String) = connector.createDriveFolder(name)

    fun uploadUriToActiveDrive(uri: Uri) = connector.uploadUriToActiveDrive(uri)

    fun downloadAndStageDriveFile(slotIndex: Int, file: DriveFileItem, exportMimeType: String? = null) =
        connector.downloadAndStageDriveFile(slotIndex, file, exportMimeType)

    fun renameDriveFile(slotIndex: Int, fileId: String, newName: String) =
        connector.renameDriveFile(slotIndex, fileId, newName)

    fun deleteDriveFile(slotIndex: Int, file: DriveFileItem, permanent: Boolean = false) =
        connector.deleteDriveFile(slotIndex, file, permanent)

    fun inspectDriveIngestion(slotIndex: Int, file: DriveFileItem, persistKnowledge: Boolean = false) =
        connector.inspectDriveIngestion(slotIndex, file, persistKnowledge)

    fun dismissDriveIngestionReport() = connector.dismissIngestionReport()

    fun syncDriveSlot(slotIndex: Int, mode: String = "auto") = connector.syncDriveSlot(slotIndex, mode)

    fun configureSaveReplyAsCreation(title: String?) = storageController.configureSaveReplyAsCreation(title)

    fun refreshRemoteFiles() = storageController.refreshRemoteFiles()

    fun uploadStagedFileToR2(file: StagedFile) = storageController.uploadStagedFileToR2(file)

    fun downloadRemoteFileToStage(file: RemoteFileItem) = storageController.downloadRemoteFileToStage(file)

    fun deleteRemoteFile(file: RemoteFileItem) = storageController.deleteRemoteFile(file)

    fun downloadCreationArtifact(artifact: CreationArtifact) =
        storageController.downloadCreationArtifactToStage(artifact)

    fun refreshStorageHealth() = storageController.refreshStorageHealth()

    fun runStorageMaintenance() = storageController.runStorageMaintenance()

    fun refreshStorageAudit() = storageController.refreshStorageAudit()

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

    class Factory(private val container: AciDependencies) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return AciViewModel(container) as T
        }
    }
}
