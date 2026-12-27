package com.example.ui

import com.example.core.model.AciSettings
import com.example.core.model.MicroworkerMcpUiState
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.analyzeMicroworkerMcpProof
import com.example.core.network.assistMicroworkerMcpDraft
import com.example.core.network.cancelMicroworkerMcpAction
import com.example.core.network.createFreeMicroworkerMcpDraft
import com.example.core.network.discoverMicroworkerMcp
import com.example.core.network.executeMicroworkerMcpAction
import com.example.core.network.fetchMicroworkerMcpAccount
import com.example.core.network.fetchMicroworkerMcpProofs
import com.example.core.network.fetchMicroworkerMcpStatus
import com.example.core.network.fetchMicroworkerMcpTasks
import com.example.core.network.prepareMicroworkerMcpAction
import com.example.core.network.previewMicroworkerMcpTask
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

class MicroworkerMcpController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val _state = MutableStateFlow(MicroworkerMcpUiState())
    val state: StateFlow<MicroworkerMcpUiState> = _state.asStateFlow()

    private suspend fun handleError(err: Throwable, fallback: String): String {
        if (err is BackendApiException && err.httpCode == 401 && err.code != "MCP_UNAUTHORIZED") {
            sessionStore.clearSession()
            onRequireSignedOutState()
            return "Owner session expired. Sign in again in Settings."
        }
        if (err is BackendApiException && err.code == "MCP_UNAUTHORIZED") {
            return err.message?.takeIf { it.isNotBlank() }
                ?: "Microworker rejected MICROWORKER_API_KEY (401). Your ACI owner session is still active."
        }
        return err.message?.takeIf { it.isNotBlank() } ?: fallback
    }

    fun updateGoalInput(value: String) {
        _state.update { it.copy(goalInput = value) }
    }

    fun updateWorkersInput(value: String) {
        _state.update { it.copy(workersInput = value.filter { ch -> ch.isDigit() }.take(4)) }
    }

    fun updateUnitRewardCentsInput(value: String) {
        _state.update { it.copy(unitRewardCentsInput = value.filter { ch -> ch.isDigit() }.take(6)) }
    }

    fun updateProofTaskTitle(value: String) {
        _state.update { it.copy(proofTaskTitleInput = value) }
    }

    fun updateProofRequirements(value: String) {
        _state.update { it.copy(proofRequirementsInput = value) }
    }

    fun updateProofWorkerText(value: String) {
        _state.update { it.copy(proofWorkerTextInput = value) }
    }

    fun updateProofWorkerLinks(value: String) {
        _state.update { it.copy(proofWorkerLinksInput = value) }
    }

    fun refreshStatus() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isLoading = true, lastError = null) }
            gateway.fetchMicroworkerMcpStatus(cfg.workerBaseUrl, cfg.timeoutSeconds)
                .onSuccess { snap ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            isConfigured = snap.configured,
                            endpointUrl = snap.endpointUrl,
                            docsUrl = snap.docsUrl,
                            developersUrl = snap.developersUrl,
                            healthStatus = snap.healthStatus,
                            negotiatedProtocolVersion = snap.negotiatedProtocolVersion,
                            serverName = snap.serverName,
                            serverVersion = snap.serverVersion,
                            lastSyncedAt = snap.lastSyncedAt,
                            lastError = snap.lastError,
                            documentedTools = snap.documentedTools,
                            discoveredTools = snap.discoveredTools,
                            recentActivity = snap.recentActivity,
                            setupPathNote = snap.setupPathNote
                        )
                    }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to load Microworker MCP status.")
                    _state.update { it.copy(isLoading = false, lastError = msg) }
                }
        }
    }

    fun discoverTools() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, statusNotice = null, lastError = null) }
            gateway.discoverMicroworkerMcp(cfg.workerBaseUrl, cfg.timeoutSeconds)
                .onSuccess { json ->
                    val count = json.optJSONArray("discovered_tools")?.length() ?: 0
                    val msg = "MCP initialized — discovered $count tool(s)."
                    _state.update { it.copy(isBusy = false, statusNotice = msg) }
                    onNotice(msg)
                    refreshStatus()
                }
                .onFailure { err ->
                    val msg = handleError(err, "MCP discovery failed.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun loadAccount() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.fetchMicroworkerMcpAccount(cfg.workerBaseUrl, cfg.timeoutSeconds)
                .onSuccess { summary ->
                    _state.update { it.copy(isBusy = false, accountSummaryJson = summary) }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to read account via MCP.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun loadTasks() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.fetchMicroworkerMcpTasks(cfg.workerBaseUrl, cfg.timeoutSeconds)
                .onSuccess { summary ->
                    _state.update { it.copy(isBusy = false, tasksSummaryJson = summary) }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to load employer tasks via MCP.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun loadProofs(taskId: String? = null) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.fetchMicroworkerMcpProofs(cfg.workerBaseUrl, cfg.timeoutSeconds, taskId)
                .onSuccess { summary ->
                    _state.update { it.copy(isBusy = false, proofsSummaryJson = summary) }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to load worker proofs via MCP.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun buildAssistedDraft() {
        val current = _state.value
        val goal = current.goalInput.trim()
        if (goal.length < 10) {
            _state.update { it.copy(lastError = "Describe the task in at least 10 characters.") }
            return
        }
        val workers = current.workersInput.toIntOrNull()?.coerceIn(1, 1000) ?: 5
        val unitMinor = current.unitRewardCentsInput.toIntOrNull()
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null, previewResultJson = null) }
            gateway.assistMicroworkerMcpDraft(cfg.workerBaseUrl, cfg.timeoutSeconds, goal, workers, unitMinor)
                .onSuccess { draft ->
                    _state.update {
                        it.copy(
                            isBusy = false,
                            assistedDraft = draft,
                            statusNotice = "Draft structured (${draft.generationMode}). Nothing published or charged."
                        )
                    }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to build task draft.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun previewCurrentDraft() {
        val draft = _state.value.assistedDraft ?: return
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.previewMicroworkerMcpTask(cfg.workerBaseUrl, cfg.timeoutSeconds, draft)
                .onSuccess { preview ->
                    _state.update {
                        it.copy(
                            isBusy = false,
                            previewResultJson = preview,
                            statusNotice = "check_only preview completed — no task created and no money spent."
                        )
                    }
                }
                .onFailure { err ->
                    val msg = handleError(err, "check_only preview failed.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun saveFreeDraft() {
        val draft = _state.value.assistedDraft ?: return
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.createFreeMicroworkerMcpDraft(cfg.workerBaseUrl, cfg.timeoutSeconds, draft)
                .onSuccess { result ->
                    _state.update {
                        it.copy(
                            isBusy = false,
                            previewResultJson = result,
                            statusNotice = "Free draft saved (pay_now=false)."
                        )
                    }
                    refreshStatus()
                }
                .onFailure { err ->
                    val msg = handleError(err, "Failed to create free draft task.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun analyzeProofInput() {
        val current = _state.value
        val reqs = current.proofRequirementsInput
            .split('\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        val links = current.proofWorkerLinksInput
            .split('\n', ',', ' ')
            .map { it.trim() }
            .filter { it.startsWith("http://") || it.startsWith("https://") }
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.analyzeMicroworkerMcpProof(
                rawUrl = cfg.workerBaseUrl,
                timeoutSeconds = cfg.timeoutSeconds,
                taskTitle = current.proofTaskTitleInput.trim().ifBlank { "Employer Task" },
                proofRequirements = reqs,
                workerText = current.proofWorkerTextInput.trim(),
                workerLinks = links
            )
                .onSuccess { assessment ->
                    _state.update {
                        it.copy(
                            isBusy = false,
                            proofAssessment = assessment,
                            statusNotice = "Proof analyzed as untrusted data — no automatic approve/reject action taken."
                        )
                    }
                    refreshStatus()
                }
                .onFailure { err ->
                    val msg = handleError(err, "Proof analysis failed.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun prepareProtectedAction(
        toolName: String,
        argumentsJson: JSONObject,
        approvedTotalMinor: Int? = null
    ) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null, actionExecutionResultJson = null) }
            gateway.prepareMicroworkerMcpAction(
                rawUrl = cfg.workerBaseUrl,
                timeoutSeconds = cfg.timeoutSeconds,
                toolName = toolName,
                argumentsJson = argumentsJson,
                approvedTotalMinor = approvedTotalMinor
            )
                .onSuccess { req ->
                    _state.update { it.copy(isBusy = false, pendingConfirmation = req) }
                }
                .onFailure { err ->
                    val msg = handleError(err, "Could not prepare confirmation.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun confirmAndExecutePendingAction(secondConfirmed: Boolean) {
        val pending = _state.value.pendingConfirmation ?: return
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isBusy = true, lastError = null) }
            gateway.executeMicroworkerMcpAction(
                rawUrl = cfg.workerBaseUrl,
                timeoutSeconds = cfg.timeoutSeconds,
                confirmation = pending,
                secondConfirmed = secondConfirmed
            )
                .onSuccess { result ->
                    _state.update {
                        it.copy(
                            isBusy = false,
                            pendingConfirmation = null,
                            actionExecutionResultJson = result,
                            statusNotice = "Owner-confirmed action ${pending.toolName} completed."
                        )
                    }
                    refreshStatus()
                }
                .onFailure { err ->
                    val msg = handleError(err, "Action execution blocked or failed.")
                    _state.update { it.copy(isBusy = false, lastError = msg) }
                }
        }
    }

    fun dismissPendingConfirmation() {
        val pending = _state.value.pendingConfirmation ?: return
        _state.update { it.copy(pendingConfirmation = null) }
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isNotBlank()) {
                gateway.cancelMicroworkerMcpAction(cfg.workerBaseUrl, cfg.timeoutSeconds, pending.id)
            }
        }
    }
}
