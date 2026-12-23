package com.example.ui

import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.AciTaskEventItem
import com.example.core.model.AciTaskItem
import com.example.core.model.AiProviderStatusItem
import com.example.core.model.AiRouteDecisionInfo
import com.example.core.model.DiscoveredResourceItem
import com.example.core.model.IncomeOpportunityItem
import com.example.core.model.IncomeRiskAssessment
import com.example.core.model.IncomeSummaryTotals
import com.example.core.model.IntegrationCatalogItem
import com.example.core.network.BackendApiException
import com.example.core.network.approveWorkspaceTask
import com.example.core.network.assessIncomeRisk
import com.example.core.network.cancelWorkspaceTask
import com.example.core.network.createIncomeOpportunity
import com.example.core.network.createWorkspaceTask
import com.example.core.network.deleteIncomeOpportunity
import com.example.core.network.fetchAiProvidersStatus
import com.example.core.network.fetchDiscoveredResources
import com.example.core.network.fetchIncomeOpportunities
import com.example.core.network.fetchIntegrationsCatalog
import com.example.core.network.fetchWorkspaceTaskHistory
import com.example.core.network.fetchWorkspaceTasks
import com.example.core.network.retryWorkspaceTask
import com.example.core.network.runDueWorkspaceTasks
import com.example.core.network.runWorkspaceTask
import com.example.core.network.setIntegrationApproval
import com.example.core.network.testAiRoute
import com.example.core.network.updateIncomeOpportunity
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class WorkspaceUiState(
    val tasks: List<AciTaskItem> = emptyList(),
    val selectedTaskHistory: Pair<AciTaskItem, List<AciTaskEventItem>>? = null,
    val isLoadingTasks: Boolean = false,
    val isRunningTasks: Boolean = false,
    val tasksError: String? = null,

    val integrations: List<IntegrationCatalogItem> = emptyList(),
    val discoveredResources: List<DiscoveredResourceItem> = emptyList(),
    val aiProviders: List<AiProviderStatusItem> = emptyList(),
    val lastRouteDecision: AiRouteDecisionInfo? = null,
    val isLoadingIntegrations: Boolean = false,
    val isTestingRoute: Boolean = false,
    val integrationsError: String? = null,

    val opportunities: List<IncomeOpportunityItem> = emptyList(),
    val incomeSummary: IncomeSummaryTotals = IncomeSummaryTotals(),
    val lastRiskAssessment: IncomeRiskAssessment? = null,
    val isLoadingIncome: Boolean = false,
    val isAssessingRisk: Boolean = false,
    val incomeError: String? = null
)

class AciWorkspaceController(
    private val container: AciDependencies,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val taskTracker: TaskTracker,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val gateway = container.backendGateway
    private val _state = MutableStateFlow(WorkspaceUiState())
    val state: StateFlow<WorkspaceUiState> = _state.asStateFlow()

    fun resetOnUrlClearedOrSignOut() {
        _state.value = WorkspaceUiState()
    }

    private suspend fun requireReady(actionLabel: String): AciSettings? {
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

    private fun handleErr(err: Throwable, fallback: String): String {
        val apiEx = err as? BackendApiException
        if (apiEx?.httpCode == 401) {
            onRequireSignedOutState()
        }
        return apiEx?.message ?: err.localizedMessage ?: fallback
    }

    fun refreshTasks() {
        scope.launch {
            val s = requireReady("loading tasks") ?: return@launch
            _state.update { it.copy(isLoadingTasks = true, tasksError = null) }
            val tid = taskTracker.startTask("Loading tasks", "GET /v1/tasks")
            gateway.fetchWorkspaceTasks(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { items ->
                    taskTracker.completeTask(tid, "${items.size} task(s)")
                    _state.update { it.copy(tasks = items, isLoadingTasks = false) }
                }
                .onFailure { err ->
                    val msg = handleErr(err, "Unable to load tasks.")
                    taskTracker.failTask(tid, msg)
                    _state.update { it.copy(isLoadingTasks = false, tasksError = msg) }
                }
        }
    }

    fun createTask(
        title: String,
        description: String,
        taskType: String,
        requiresApproval: Boolean,
        approvalReason: String?
    ) {
        scope.launch {
            val s = requireReady("creating a task") ?: return@launch
            if (title.isBlank()) {
                onNotice("Enter a task title.")
                return@launch
            }
            gateway.createWorkspaceTask(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                title = title.trim(),
                description = description.trim(),
                taskType = taskType,
                requiresApproval = requiresApproval,
                approvalReason = approvalReason?.trim()?.ifBlank { null }
            ).onSuccess {
                onNotice(if (requiresApproval) "Task queued awaiting your approval." else "Task created.")
                refreshTasks()
            }.onFailure { err ->
                onNotice(handleErr(err, "Failed to create task."))
            }
        }
    }

    fun approveTask(taskId: String) {
        scope.launch {
            val s = requireReady("approving task") ?: return@launch
            gateway.approveWorkspaceTask(s.workerBaseUrl, s.timeoutSeconds, taskId, "Approved via Android app")
                .onSuccess {
                    onNotice("Task approved by owner.")
                    refreshTasks()
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Failed to approve task."))
                }
        }
    }

    fun cancelTask(taskId: String) {
        scope.launch {
            val s = requireReady("cancelling task") ?: return@launch
            gateway.cancelWorkspaceTask(s.workerBaseUrl, s.timeoutSeconds, taskId, "Cancelled via Android app")
                .onSuccess {
                    onNotice("Task cancelled.")
                    refreshTasks()
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Failed to cancel task."))
                }
        }
    }

    fun retryTask(taskId: String) {
        scope.launch {
            val s = requireReady("retrying task") ?: return@launch
            gateway.retryWorkspaceTask(s.workerBaseUrl, s.timeoutSeconds, taskId)
                .onSuccess {
                    onNotice("Task scheduled for retry.")
                    refreshTasks()
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Failed to retry task."))
                }
        }
    }

    fun runTask(taskId: String) {
        scope.launch {
            val s = requireReady("running task") ?: return@launch
            _state.update { it.copy(isRunningTasks = true) }
            gateway.runWorkspaceTask(s.workerBaseUrl, s.timeoutSeconds, taskId)
                .onSuccess { (status, _) ->
                    _state.update { it.copy(isRunningTasks = false) }
                    onNotice("Task run finished: $status.")
                    refreshTasks()
                }
                .onFailure { err ->
                    _state.update { it.copy(isRunningTasks = false) }
                    onNotice(handleErr(err, "Failed to run task."))
                }
        }
    }

    fun runDueTasks() {
        scope.launch {
            val s = requireReady("running due tasks") ?: return@launch
            _state.update { it.copy(isRunningTasks = true) }
            gateway.runDueWorkspaceTasks(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { report ->
                    _state.update { it.copy(isRunningTasks = false) }
                    onNotice(
                        "Ran ${report.selectedCount} due task(s): ${report.completedCount} done, ${report.retryScheduledCount} retrying, ${report.failedCount} failed."
                    )
                    refreshTasks()
                }
                .onFailure { err ->
                    _state.update { it.copy(isRunningTasks = false) }
                    onNotice(handleErr(err, "Failed to run due task queue."))
                }
        }
    }

    fun loadTaskHistory(task: AciTaskItem) {
        scope.launch {
            val s = requireReady("loading task history") ?: return@launch
            gateway.fetchWorkspaceTaskHistory(s.workerBaseUrl, s.timeoutSeconds, task.id)
                .onSuccess { events ->
                    _state.update { it.copy(selectedTaskHistory = task to events) }
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Unable to load task history."))
                }
        }
    }

    fun dismissTaskHistory() {
        _state.update { it.copy(selectedTaskHistory = null) }
    }

    fun refreshIntegrations() {
        scope.launch {
            val s = requireReady("loading integrations") ?: return@launch
            _state.update { it.copy(isLoadingIntegrations = true, integrationsError = null) }
            val intRes = gateway.fetchIntegrationsCatalog(s.workerBaseUrl, s.timeoutSeconds)
            val provRes = gateway.fetchAiProvidersStatus(s.workerBaseUrl, s.timeoutSeconds)
            val discRes = gateway.fetchDiscoveredResources(s.workerBaseUrl, s.timeoutSeconds)

            if (intRes.isFailure) {
                val msg = handleErr(intRes.exceptionOrNull()!!, "Unable to load integrations.")
                _state.update { it.copy(isLoadingIntegrations = false, integrationsError = msg) }
                return@launch
            }
            _state.update {
                it.copy(
                    integrations = intRes.getOrDefault(emptyList()),
                    discoveredResources = discRes.getOrDefault(it.discoveredResources),
                    aiProviders = provRes.getOrDefault(it.aiProviders),
                    isLoadingIntegrations = false
                )
            }
        }
    }

    fun toggleIntegrationApproval(providerKey: String, approved: Boolean) {
        scope.launch {
            val s = requireReady("updating integration approval") ?: return@launch
            gateway.setIntegrationApproval(s.workerBaseUrl, s.timeoutSeconds, providerKey, approved)
                .onSuccess {
                    onNotice(if (approved) "Integration approved." else "Approval removed.")
                    refreshIntegrations()
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Failed to update integration approval."))
                }
        }
    }

    fun runRoutePreview(prompt: String, requiresMultimodal: Boolean) {
        scope.launch {
            val s = requireReady("testing AI model router") ?: return@launch
            _state.update { it.copy(isTestingRoute = true) }
            gateway.testAiRoute(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                prompt = prompt.trim().ifBlank { "Summarize my project notes" },
                requiresMultimodal = requiresMultimodal
            ).onSuccess { decision ->
                _state.update { it.copy(lastRouteDecision = decision, isTestingRoute = false) }
            }.onFailure { err ->
                _state.update { it.copy(isTestingRoute = false) }
                onNotice(handleErr(err, "Unable to run route preview."))
            }
        }
    }

    fun refreshIncome() {
        scope.launch {
            val s = requireReady("loading opportunities") ?: return@launch
            _state.update { it.copy(isLoadingIncome = true, incomeError = null) }
            gateway.fetchIncomeOpportunities(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { (items, summary) ->
                    _state.update {
                        it.copy(
                            opportunities = items,
                            incomeSummary = summary,
                            isLoadingIncome = false
                        )
                    }
                }
                .onFailure { err ->
                    val msg = handleErr(err, "Unable to load opportunities.")
                    _state.update { it.copy(isLoadingIncome = false, incomeError = msg) }
                }
        }
    }

    fun createOpportunity(
        title: String,
        platform: String,
        upfrontCostUsd: Double,
        namibiaEligibility: String,
        paymentMethodsText: String,
        notes: String
    ) {
        scope.launch {
            val s = requireReady("adding an opportunity") ?: return@launch
            if (title.isBlank() || platform.isBlank()) {
                onNotice("Both title and platform are required.")
                return@launch
            }
            val methods = paymentMethodsText.split(",").map { it.trim() }.filter { it.isNotEmpty() }
            gateway.createIncomeOpportunity(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                title = title.trim(),
                platform = platform.trim(),
                upfrontCostUsd = upfrontCostUsd.coerceAtLeast(0.0),
                namibiaEligibility = namibiaEligibility,
                paymentMethods = methods,
                notes = notes.trim().ifBlank { null }
            ).onSuccess {
                onNotice("Opportunity saved with automatic scam risk screening.")
                refreshIncome()
            }.onFailure { err ->
                onNotice(handleErr(err, "Failed to save opportunity."))
            }
        }
    }

    fun assessRisk(
        title: String,
        platform: String,
        upfrontCostUsd: Double,
        namibiaEligibility: String,
        description: String
    ) {
        scope.launch {
            val s = requireReady("checking scam risk") ?: return@launch
            if (title.isBlank()) {
                onNotice("Enter an opportunity title to check risk.")
                return@launch
            }
            _state.update { it.copy(isAssessingRisk = true) }
            gateway.assessIncomeRisk(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                title = title.trim(),
                platform = platform.trim(),
                upfrontCostUsd = upfrontCostUsd.coerceAtLeast(0.0),
                namibiaEligibility = namibiaEligibility,
                paymentMethods = emptyList(),
                description = description.trim()
            ).onSuccess { assessment ->
                _state.update { it.copy(lastRiskAssessment = assessment, isAssessingRisk = false) }
            }.onFailure { err ->
                _state.update { it.copy(isAssessingRisk = false) }
                onNotice(handleErr(err, "Risk check failed."))
            }
        }
    }

    fun clearRiskAssessment() {
        _state.update { it.copy(lastRiskAssessment = null) }
    }

    fun approveAndMarkOpportunity(id: String, targetStatus: String) {
        scope.launch {
            val s = requireReady("updating opportunity") ?: return@launch
            gateway.updateIncomeOpportunity(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                id = id,
                status = targetStatus,
                ownerApproved = true
            ).onSuccess {
                onNotice("Opportunity marked '$targetStatus' with owner approval.")
                refreshIncome()
            }.onFailure { err ->
                onNotice(handleErr(err, "Failed to update opportunity."))
            }
        }
    }

    fun deleteOpportunity(id: String) {
        scope.launch {
            val s = requireReady("deleting opportunity") ?: return@launch
            gateway.deleteIncomeOpportunity(s.workerBaseUrl, s.timeoutSeconds, id)
                .onSuccess {
                    onNotice("Opportunity deleted.")
                    refreshIncome()
                }
                .onFailure { err ->
                    onNotice(handleErr(err, "Failed to delete opportunity."))
                }
        }
    }
}
