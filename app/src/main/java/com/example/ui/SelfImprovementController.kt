package com.example.ui

import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.ImprovementAuditItem
import com.example.core.model.ImprovementCapabilityItem
import com.example.core.model.ImprovementIntelligenceSummary
import com.example.core.model.ImprovementLearningItem
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementPipelineReport
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.ImprovementReadinessStatus
import com.example.core.network.BackendApiException
import com.example.core.network.cancelImprovementMission
import com.example.core.network.checkImprovementCi
import com.example.core.network.checkImprovementGitHub
import com.example.core.network.createImprovementMission
import com.example.core.network.decideImprovementProposal
import com.example.core.network.fetchImprovementAudit
import com.example.core.network.fetchImprovementCapabilities
import com.example.core.network.fetchImprovementIntelligence
import com.example.core.network.fetchImprovementMetrics
import com.example.core.network.fetchImprovementMissions
import com.example.core.network.fetchImprovementProposalDetail
import com.example.core.network.fetchImprovementProposals
import com.example.core.network.fetchImprovementStatus
import com.example.core.network.generateImprovementCode
import com.example.core.network.pauseImprovementMission
import com.example.core.network.planImprovementProposal
import com.example.core.network.repairImprovementProposal
import com.example.core.network.resumeImprovementMission
import com.example.core.network.runImprovementAnalysis
import com.example.core.network.runImprovementCycle
import com.example.core.network.runProposalPipeline
import com.example.core.network.searchImprovementLearning
import com.example.core.network.stepImprovementMission
import com.example.core.network.submitImprovementPr
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

data class SelfImprovementUiState(
    val status: ImprovementReadinessStatus? = null,
    val proposals: List<ImprovementProposalItem> = emptyList(),
    val selectedDetail: ImprovementProposalDetail? = null,
    val missions: List<ImprovementMissionItem> = emptyList(),
    val capabilities: List<ImprovementCapabilityItem> = emptyList(),
    val learningRecords: List<ImprovementLearningItem> = emptyList(),
    val learningQuery: String = "",
    val auditEvents: List<ImprovementAuditItem> = emptyList(),
    val auditChainValid: Boolean = true,
    val intelligence: ImprovementIntelligenceSummary? = null,
    val selectedPipeline: ImprovementPipelineReport? = null,
    val isRunningPipeline: Boolean = false,
    val lastCiSummary: String? = null,
    val githubCheckNote: String? = null,
    val isLoading: Boolean = false,
    val isAnalyzing: Boolean = false,
    val isWorkingProposal: Boolean = false,
    val errorMessage: String? = null
)

class SelfImprovementController(
    private val container: AciDependencies,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val taskTracker: TaskTracker,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val gateway = container.backendGateway

    private val _state = MutableStateFlow(SelfImprovementUiState())
    val state: StateFlow<SelfImprovementUiState> = _state.asStateFlow()

    fun resetOnUrlClearedOrSignOut() {
        _state.value = SelfImprovementUiState()
    }

    private suspend fun requireConfiguredAndSignedIn(actionLabel: String): AciSettings? {
        val current = effectiveSettings()
        if (current.workerBaseUrl.isBlank()) {
            onNotice("Configure your Cloudflare Worker HTTPS URL in Settings first.")
            return null
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            onRequireSignedOutState()
            onNotice("Owner sign-in required before $actionLabel.")
            return null
        }
        return current
    }

    fun refreshAll() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("loading self-improvement status") ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            val taskId = taskTracker.startTask("Syncing self-improvement", "Loading independent status resources in parallel")

            try {
                taskTracker.updateProgress(taskId, 0.12f, "Requesting status, proposals, missions, capabilities, learning and audit data")
                val results = kotlinx.coroutines.coroutineScope {
                    val status = async { gateway.fetchImprovementStatus(s.workerBaseUrl, s.timeoutSeconds) }
                    val proposals = async { gateway.fetchImprovementProposals(s.workerBaseUrl, s.timeoutSeconds) }
                    val missions = async { gateway.fetchImprovementMissions(s.workerBaseUrl, s.timeoutSeconds) }
                    val capabilities = async { gateway.fetchImprovementCapabilities(s.workerBaseUrl, s.timeoutSeconds) }
                    val learning = async { gateway.searchImprovementLearning(s.workerBaseUrl, s.timeoutSeconds, _state.value.learningQuery) }
                    val audit = async { gateway.fetchImprovementAudit(s.workerBaseUrl, s.timeoutSeconds) }
                    val intelligence = async { gateway.fetchImprovementIntelligence(s.workerBaseUrl, s.timeoutSeconds) }
                    Triple(
                        Triple(status.await(), proposals.await(), missions.await()),
                        Triple(capabilities.await(), learning.await(), audit.await()),
                        intelligence.await()
                    )
                }
                val statusRes = results.first.first
                val proposalsRes = results.first.second
                val missionsRes = results.first.third
                val capsRes = results.second.first
                val learningRes = results.second.second
                val auditRes = results.second.third
                val intelligenceRes = results.third
                val firstError = listOf(
                    statusRes.exceptionOrNull(),
                    proposalsRes.exceptionOrNull(),
                    missionsRes.exceptionOrNull(),
                    capsRes.exceptionOrNull(),
                    learningRes.exceptionOrNull(),
                    auditRes.exceptionOrNull(),
                    intelligenceRes.exceptionOrNull()
                ).firstOrNull { it != null }

                if (firstError != null && statusRes.isFailure) {
                    val apiEx = firstError as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: firstError.localizedMessage ?: "Self-improvement backend unavailable."
                    taskTracker.failTask(taskId, msg)
                    _state.update { it.copy(isLoading = false, errorMessage = msg) }
                    return@launch
                }

                taskTracker.updateProgress(taskId, 0.88f, "Applying available results and recording partial failures")
                taskTracker.completeTask(taskId, "Self-improvement telemetry synced in parallel")
                _state.update { prev ->
                    prev.copy(
                        status = statusRes.getOrNull() ?: prev.status,
                        proposals = proposalsRes.getOrNull() ?: prev.proposals,
                        missions = missionsRes.getOrNull() ?: prev.missions,
                        capabilities = capsRes.getOrNull() ?: prev.capabilities,
                        learningRecords = learningRes.getOrNull() ?: prev.learningRecords,
                        auditChainValid = auditRes.getOrNull()?.first ?: prev.auditChainValid,
                        auditEvents = auditRes.getOrNull()?.second ?: prev.auditEvents,
                        intelligence = intelligenceRes.getOrNull() ?: prev.intelligence,
                        isLoading = false,
                        errorMessage = firstError?.let { (it as? BackendApiException)?.message ?: it.localizedMessage }
                    )
                }
            } catch (err: Throwable) {
                if (err is kotlinx.coroutines.CancellationException) throw err
                val msg = err.localizedMessage ?: "Self-improvement refresh failed."
                taskTracker.failTask(taskId, msg)
                _state.update { it.copy(isLoading = false, errorMessage = msg) }
            }
        }
    }

    fun runAnalysis(useAi: Boolean = false) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("running repository analysis") ?: return@launch
            _state.update { it.copy(isAnalyzing = true, errorMessage = null) }
            gateway.runImprovementAnalysis(s.workerBaseUrl, s.timeoutSeconds, useAi = useAi)
                .onSuccess { res ->
                    val cacheNote = if (res.cachedFiles.isNotEmpty() || res.corruptedCachePaths.isNotEmpty()) {
                        " (${res.inspectedFiles.size} fetched, ${res.cachedFiles.size} cached, ${res.corruptedCachePaths.size} re-fetched)"
                    } else ""
                    val timeoutNote = if (res.timedOut) " [time budget reached]" else ""
                    onNotice("Analyzed ${res.fileCount} files$cacheNote$timeoutNote: ${res.proposalsCreated} new, ${res.proposalsDeduplicated} deduplicated.")
                    _state.update { it.copy(isAnalyzing = false) }
                    refreshAll()
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Analysis failed."
                    _state.update { it.copy(isAnalyzing = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun runAutonomousCycle(force: Boolean = true) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("running autonomous assessment cycle") ?: return@launch
            _state.update { it.copy(isAnalyzing = true, errorMessage = null) }
            gateway.runImprovementCycle(s.workerBaseUrl, s.timeoutSeconds, force = force)
                .onSuccess { res ->
                    val msg = if (!res.ranAnalysis) {
                        res.skippedReason ?: "Assessment cycle skipped (cooldown active)."
                    } else {
                        val missionPart = res.missionCreatedId?.let { " Scheduled mission ${it.take(8)}." } ?: ""
                        "Cycle complete: ${res.proposalsCreated} new, ${res.proposalsDeduplicated} deduplicated.$missionPart"
                    }
                    onNotice(msg)
                    _state.update { it.copy(isAnalyzing = false) }
                    refreshAll()
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Assessment cycle failed."
                    _state.update { it.copy(isAnalyzing = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun loadProposalDetail(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("inspecting proposal details") ?: return@launch
            gateway.fetchImprovementProposalDetail(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { detail -> _state.update { it.copy(selectedDetail = detail) } }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Could not load proposal.")
                }
        }
    }

    fun dismissProposalDetail() {
        _state.update { it.copy(selectedDetail = null, selectedPipeline = null, lastCiSummary = null) }
    }

    fun runPipelineAudit(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("running 10-stage pipeline audit") ?: return@launch
            _state.update { it.copy(isRunningPipeline = true, isWorkingProposal = true) }
            gateway.runProposalPipeline(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { report ->
                    _state.update {
                        it.copy(
                            selectedPipeline = report,
                            isRunningPipeline = false,
                            isWorkingProposal = false
                        )
                    }
                    onNotice("10-stage audit: ${report.overallStatus.uppercase()} (blast radius ${report.impact.blastRadiusScore}/100)")
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "10-stage audit failed."
                    _state.update { it.copy(isRunningPipeline = false, isWorkingProposal = false) }
                    onNotice(msg)
                }
        }
    }

    fun planProposal(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("planning proposal") ?: return@launch
            _state.update { it.copy(isWorkingProposal = true) }
            gateway.planImprovementProposal(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess {
                    onNotice("Implementation plan generated.")
                    _state.update { it.copy(isWorkingProposal = false) }
                    loadProposalDetail(proposalId)
                    refreshAll()
                }
                .onFailure { err ->
                    _state.update { it.copy(isWorkingProposal = false) }
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Planning failed.")
                }
        }
    }

    fun generateCode(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("generating code patch") ?: return@launch
            _state.update { it.copy(isWorkingProposal = true) }
            gateway.generateImprovementCode(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { res ->
                    onNotice("Code patch ${res.safetyStatus} on ${res.branchName}")
                    _state.update { it.copy(isWorkingProposal = false) }
                    loadProposalDetail(proposalId)
                    refreshAll()
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Code generation failed."
                    _state.update { it.copy(isWorkingProposal = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun submitPr(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("submitting isolated PR") ?: return@launch
            _state.update { it.copy(isWorkingProposal = true) }
            gateway.submitImprovementPr(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { res ->
                    onNotice("${if (res.prUpdated) "Updated" else "Opened"} draft PR #${res.prNumber}")
                    _state.update { it.copy(isWorkingProposal = false) }
                    loadProposalDetail(proposalId)
                    refreshAll()
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "PR submission failed."
                    _state.update { it.copy(isWorkingProposal = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun checkCi(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("checking CI status") ?: return@launch
            _state.update { it.copy(isWorkingProposal = true) }
            gateway.checkImprovementCi(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { ci ->
                    val extras = buildList {
                        if (ci.incomplete) add("pagination incomplete")
                        if (ci.missingRequiredChecks.isNotEmpty()) {
                            add("missing required: ${ci.missingRequiredChecks.joinToString(", ")}")
                        }
                        if (ci.apiErrors.isNotEmpty()) add("${ci.apiErrors.size} API error(s)")
                    }
                    val extraSuffix = if (extras.isNotEmpty()) " (${extras.joinToString("; ")})" else ""
                    val note = "[${ci.overallStatus.uppercase()}] ${ci.failingStepSummary}$extraSuffix"
                    _state.update { it.copy(isWorkingProposal = false, lastCiSummary = note) }
                    onNotice("CI status: ${ci.overallStatus}$extraSuffix")
                    loadProposalDetail(proposalId)
                }
                .onFailure { err ->
                    val apiEx = err as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: err.localizedMessage ?: "CI check failed."
                    _state.update { it.copy(isWorkingProposal = false, lastCiSummary = msg) }
                    onNotice(msg)
                }
        }
    }

    fun repairProposal(proposalId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("running bounded CI repair") ?: return@launch
            _state.update { it.copy(isWorkingProposal = true) }
            gateway.repairImprovementProposal(s.workerBaseUrl, s.timeoutSeconds, proposalId)
                .onSuccess { res ->
                    val note = "[${res.outcome}] Attempt #${res.attemptNumber}/${res.maxRetries}: ${res.diagnosis}"
                    _state.update { it.copy(isWorkingProposal = false, lastCiSummary = note) }
                    onNotice(note)
                    loadProposalDetail(proposalId)
                    refreshAll()
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "Repair failed."
                    _state.update { it.copy(isWorkingProposal = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun checkGitHubConnection() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("checking GitHub connection") ?: return@launch
            gateway.checkImprovementGitHub(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { res ->
                    val note = "GitHub ${if (res.connected) "connected" else "disconnected"}: ${res.repo} (${if (res.canPush) "push allowed" else "read-only"})"
                    _state.update { it.copy(githubCheckNote = note) }
                    onNotice(note)
                }
                .onFailure { err ->
                    val msg = (err as? BackendApiException)?.message ?: err.localizedMessage ?: "GitHub check failed."
                    _state.update { it.copy(githubCheckNote = msg) }
                    onNotice(msg)
                }
        }
    }

    fun refreshMetrics() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("refreshing metrics") ?: return@launch
            gateway.fetchImprovementMetrics(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { metrics ->
                    _state.update { prev ->
                        prev.copy(status = prev.status?.copy(metrics = metrics))
                    }
                    onNotice("Metrics updated.")
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Metrics refresh failed.")
                }
        }
    }

    fun decideProposal(proposalId: String, decision: String, note: String? = null) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("recording owner decision") ?: return@launch
            gateway.decideImprovementProposal(s.workerBaseUrl, s.timeoutSeconds, proposalId, decision, note)
                .onSuccess {
                    onNotice("Decision recorded: $decision")
                    loadProposalDetail(proposalId)
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Decision failed.")
                }
        }
    }

    fun createMission(title: String, objective: String, proposalId: String? = null, taskType: String? = null) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("creating mission") ?: return@launch
            gateway.createImprovementMission(s.workerBaseUrl, s.timeoutSeconds, title.trim(), objective.trim(), proposalId, taskType)
                .onSuccess {
                    onNotice("Mission created.")
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Mission creation failed.")
                }
        }
    }

    fun pauseMission(missionId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("pausing mission") ?: return@launch
            gateway.pauseImprovementMission(s.workerBaseUrl, s.timeoutSeconds, missionId)
                .onSuccess {
                    onNotice("Mission paused.")
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Pause failed.")
                }
        }
    }

    fun resumeMission(missionId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("resuming mission") ?: return@launch
            gateway.resumeImprovementMission(s.workerBaseUrl, s.timeoutSeconds, missionId)
                .onSuccess {
                    onNotice("Mission resumed.")
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Resume failed.")
                }
        }
    }

    fun stepMission(missionId: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("running mission step") ?: return@launch
            gateway.stepImprovementMission(s.workerBaseUrl, s.timeoutSeconds, missionId)
                .onSuccess { res ->
                    onNotice(res.message.ifBlank { "Mission step: ${res.status}" })
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Step failed.")
                }
        }
    }

    fun cancelMission(missionId: String, reason: String? = null) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("cancelling mission") ?: return@launch
            gateway.cancelImprovementMission(s.workerBaseUrl, s.timeoutSeconds, missionId, reason)
                .onSuccess {
                    onNotice("Mission cancelled.")
                    refreshAll()
                }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Cancel failed.")
                }
        }
    }

    fun updateLearningQuery(query: String) {
        _state.update { it.copy(learningQuery = query) }
    }

    fun searchLearning() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("searching learning memory") ?: return@launch
            gateway.searchImprovementLearning(s.workerBaseUrl, s.timeoutSeconds, _state.value.learningQuery)
                .onSuccess { records -> _state.update { it.copy(learningRecords = records) } }
                .onFailure { err ->
                    onNotice((err as? BackendApiException)?.message ?: err.localizedMessage ?: "Search failed.")
                }
        }
    }
}
