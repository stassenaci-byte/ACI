package com.example.ui

import android.net.Uri
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.ConversationTurn
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveSlotStatus
import com.example.core.model.OwnerAuthState
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.core.network.BackendApiException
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

    private val _driveSlots = MutableStateFlow(createInitialDriveSlots())
    val driveSlots: StateFlow<List<DriveAccountSlot>> = _driveSlots.asStateFlow()

    private val _pendingOAuthUrl = MutableStateFlow<String?>(null)
    val pendingOAuthUrl: StateFlow<String?> = _pendingOAuthUrl.asStateFlow()

    private val _uiNotice = MutableStateFlow<String?>(null)
    val uiNotice: StateFlow<String?> = _uiNotice.asStateFlow()

    private val authGeneration = AtomicLong(0L)

    init {
        viewModelScope.launch {
            gateway.sessionInvalidatedEvents.collect { notice ->
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    authGeneration.incrementAndGet()
                    _ownerAuthState.value = OwnerAuthState.SignedOut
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
                        attachedFileNames = attachedNames,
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
                    attachedFileNames = attachedNames,
                    timestampMillis = System.currentTimeMillis(),
                    status = TurnStatus.Sending
                )
                _conversationTurns.update { it + userTurn }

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
            } finally {
                _isSendingTurn.value = false
            }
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

    fun initiateDriveSlotLink(slotIndex: Int) {
        viewModelScope.launch {
            val currentSettings = effectiveSettings()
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
                return@launch
            }

            val session = sessionStore.hydrateCacheIfNeeded()
            if (session == null) {
                if (_ownerAuthState.value !is OwnerAuthState.Authenticating) {
                    _ownerAuthState.value = OwnerAuthState.SignedOut
                }
                val msg = "Owner sign-in required. Open Settings to sign in before linking Google Drive."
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
                _uiNotice.value = msg
                return@launch
            }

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

    class Factory(private val container: AciDependencies) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return AciViewModel(container) as T
        }
    }
}
