package com.example.ui

import android.content.Context
import com.example.core.model.AciSettings
import com.example.core.model.OpportunityUiState
import com.example.core.network.AddEvidenceRequestDto
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.ImportOpportunityRequestDto
import com.example.core.network.UpdateMonitorSettingsRequestDto
import com.example.core.network.UpdateOpportunityRequestDto
import com.example.core.network.addOpportunityEvidence
import com.example.core.network.fetchDiscoveredOpportunities
import com.example.core.network.fetchOpportunityAlerts
import com.example.core.network.fetchOpportunityDashboard
import com.example.core.network.fetchOpportunityDetail
import com.example.core.network.fetchOpportunityMonitorStatus
import com.example.core.network.fetchOpportunityPlatforms
import com.example.core.network.importOpportunityListing
import com.example.core.network.markAllOpportunityAlertsRead
import com.example.core.network.runOpportunityMonitorNow
import com.example.core.network.toggleOpportunityPlatform
import com.example.core.network.updateOpportunityItem
import com.example.core.network.updateOpportunityMonitorSettings
import com.example.core.notifications.OpportunityNotifier
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class OpportunityController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit,
    private val appContextProvider: () -> Context? = { null }
) {
    private val _state = MutableStateFlow(OpportunityUiState())
    val state: StateFlow<OpportunityUiState> = _state.asStateFlow()

    private suspend fun handleError(err: Throwable, fallback: String): String {
        if (err is BackendApiException && err.httpCode == 401) {
            sessionStore.clearSession()
            onRequireSignedOutState()
            return "Owner session expired. Sign in again in Settings."
        }
        return err.message?.take(200) ?: fallback
    }

    fun refreshAll() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) {
                _state.update { it.copy(errorMessage = "Configure Worker URL in Settings first.") }
                return@launch
            }
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            val dashRes = gateway.fetchOpportunityDashboard(cfg.workerBaseUrl, cfg.timeoutSeconds)
            val listRes = loadFilteredOpportunities(cfg)
            val platRes = gateway.fetchOpportunityPlatforms(cfg.workerBaseUrl, cfg.timeoutSeconds)
            val monRes = gateway.fetchOpportunityMonitorStatus(cfg.workerBaseUrl, cfg.timeoutSeconds)
            val alertRes = gateway.fetchOpportunityAlerts(cfg.workerBaseUrl, cfg.timeoutSeconds)

            val firstErr = dashRes.exceptionOrNull() ?: listRes.exceptionOrNull() ?: platRes.exceptionOrNull()
            if (firstErr != null && dashRes.isFailure) {
                val msg = handleError(firstErr, "Could not load opportunity dashboard.")
                _state.update { it.copy(isLoading = false, errorMessage = msg) }
                return@launch
            }

            val alerts = alertRes.getOrDefault(emptyList())
            appContextProvider()?.let { ctx ->
                OpportunityNotifier.dispatchNewAlerts(ctx, alerts)
            }

            _state.update { cur ->
                val dashPair = dashRes.getOrNull()
                val monPair = monRes.getOrNull()
                cur.copy(
                    isLoading = false,
                    errorMessage = null,
                    lastRefreshedAt = System.currentTimeMillis(),
                    dashboard = dashPair?.first ?: cur.dashboard,
                    monitorSettings = monPair?.first ?: dashPair?.second ?: cur.monitorSettings,
                    recentRuns = monPair?.second ?: cur.recentRuns,
                    opportunities = listRes.getOrDefault(cur.opportunities),
                    platforms = platRes.getOrDefault(cur.platforms),
                    alerts = alerts
                )
            }
        }
    }

    private suspend fun loadFilteredOpportunities(cfg: AciSettings) = run {
        val cur = _state.value
        val eligibility = when (cur.activeFilterChip) {
            "namibia" -> "namibia_ready"
            "worldwide" -> "likely_international"
            else -> null
        }
        val stateFilter = when (cur.activeFilterChip) {
            "saved" -> "saved"
            "active" -> "in_progress"
            "submitted" -> "submitted"
            "approved" -> "approved"
            else -> null
        }
        val sort = if (cur.activeFilterChip == "high_pay") "reward" else cur.activeSort
        gateway.fetchDiscoveredOpportunities(
            rawUrl = cfg.workerBaseUrl,
            timeoutSeconds = cfg.timeoutSeconds,
            eligibility = eligibility,
            state = stateFilter,
            sort = sort,
            query = cur.searchQuery.trim().ifBlank { null }
        )
    }

    fun setFilterChip(chip: String) {
        _state.update { it.copy(activeFilterChip = chip) }
        reloadListOnly()
    }

    fun setSort(sort: String) {
        _state.update { it.copy(activeSort = sort) }
        reloadListOnly()
    }

    fun setSearchQuery(query: String) {
        _state.update { it.copy(searchQuery = query) }
    }

    fun applySearch() = reloadListOnly()

    private fun reloadListOnly() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isLoading = true) }
            val res = loadFilteredOpportunities(cfg)
            res.fold(
                onSuccess = { items ->
                    _state.update { it.copy(isLoading = false, opportunities = items, errorMessage = null) }
                },
                onFailure = { err ->
                    _state.update { it.copy(isLoading = false, errorMessage = handleError(err, "Failed to filter listings.")) }
                }
            )
        }
    }

    fun runMonitorNow() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isRunningMonitor = true) }
            val res = gateway.runOpportunityMonitorNow(cfg.workerBaseUrl, cfg.timeoutSeconds)
            res.fold(
                onSuccess = { run ->
                    onNotice("Monitor finished: ${run.newCount} new, ${run.updatedCount} updated, ${run.alertsCreated} alerts.")
                    _state.update { it.copy(isRunningMonitor = false) }
                    refreshAll()
                },
                onFailure = { err ->
                    val msg = handleError(err, "Monitor run failed.")
                    _state.update { it.copy(isRunningMonitor = false, errorMessage = msg) }
                    onNotice(msg)
                }
            )
        }
    }

    fun saveMonitorSettings(
        enabled: Boolean,
        intervalMinutes: Int,
        minRewardUsd: Double,
        notifyNamibiaOnly: Boolean,
        notifyMinRewardUsd: Double
    ) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            val res = gateway.updateOpportunityMonitorSettings(
                cfg.workerBaseUrl,
                cfg.timeoutSeconds,
                UpdateMonitorSettingsRequestDto(
                    enabled = enabled,
                    intervalMinutes = intervalMinutes,
                    minRewardUsd = minRewardUsd,
                    notifyNamibiaOnly = notifyNamibiaOnly,
                    notifyMinRewardUsd = notifyMinRewardUsd
                )
            )
            res.fold(
                onSuccess = {
                    onNotice("Monitor settings saved.")
                    refreshAll()
                },
                onFailure = { onNotice(handleError(it, "Could not update monitor settings.")) }
            )
        }
    }

    fun togglePlatformEnabled(platformKey: String, enabled: Boolean) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            val res = gateway.toggleOpportunityPlatform(cfg.workerBaseUrl, cfg.timeoutSeconds, platformKey, enabled)
            res.fold(
                onSuccess = { refreshAll() },
                onFailure = { onNotice(handleError(it, "Could not update platform state.")) }
            )
        }
    }

    fun openDetail(id: String) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isUpdatingItem = true) }
            val res = gateway.fetchOpportunityDetail(cfg.workerBaseUrl, cfg.timeoutSeconds, id)
            res.fold(
                onSuccess = { detail ->
                    _state.update { it.copy(isUpdatingItem = false, selectedDetail = detail) }
                },
                onFailure = {
                    _state.update { it.copy(isUpdatingItem = false) }
                    onNotice(handleError(it, "Could not load task details."))
                }
            )
        }
    }

    fun closeDetail() {
        _state.update { it.copy(selectedDetail = null) }
    }

    fun importPastedListing(
        platformKey: String,
        title: String,
        description: String,
        rewardUsd: Double?,
        regionText: String?,
        sourceUrl: String?,
        proofType: String,
        openAfterImport: Boolean = true
    ) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) {
                onNotice("Configure Worker URL in Settings first.")
                return@launch
            }
            _state.update { it.copy(isImporting = true) }
            val res = gateway.importOpportunityListing(
                cfg.workerBaseUrl,
                cfg.timeoutSeconds,
                ImportOpportunityRequestDto(
                    platformKey = platformKey,
                    title = title,
                    description = description,
                    rewardUsd = rewardUsd,
                    regionText = regionText,
                    sourceUrl = sourceUrl?.takeIf { it.isNotBlank() },
                    proofType = proofType,
                    saveImmediately = true
                )
            )
            res.fold(
                onSuccess = { detail ->
                    onNotice("Imported & ranked: ${detail.opportunity.title}")
                    _state.update {
                        it.copy(
                            isImporting = false,
                            selectedDetail = if (openAfterImport) detail else it.selectedDetail
                        )
                    }
                    refreshAll()
                },
                onFailure = {
                    _state.update { it.copy(isImporting = false) }
                    onNotice(handleError(it, "Could not import listing."))
                }
            )
        }
    }

    fun updateWorkflowState(
        id: String,
        targetState: String,
        timeSpentMinutes: Int? = null,
        confirmedEarningUsd: Double? = null,
        ownerNotes: String? = null
    ) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            _state.update { it.copy(isUpdatingItem = true) }
            val res = gateway.updateOpportunityItem(
                cfg.workerBaseUrl,
                cfg.timeoutSeconds,
                id,
                UpdateOpportunityRequestDto(
                    workflowState = targetState,
                    timeSpentMinutes = timeSpentMinutes,
                    confirmedEarningUsd = confirmedEarningUsd,
                    ownerNotes = ownerNotes
                )
            )
            res.fold(
                onSuccess = {
                    onNotice("Updated status to $targetState.")
                    _state.update { it.copy(isUpdatingItem = false) }
                    if (_state.value.selectedDetail?.opportunity?.id == id) {
                        openDetail(id)
                    }
                    refreshAll()
                },
                onFailure = {
                    _state.update { it.copy(isUpdatingItem = false) }
                    onNotice(handleError(it, "Could not update opportunity."))
                }
            )
        }
    }

    fun addEvidence(id: String, kind: String, label: String, referenceValue: String?) {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            val res = gateway.addOpportunityEvidence(
                cfg.workerBaseUrl,
                cfg.timeoutSeconds,
                id,
                AddEvidenceRequestDto(
                    evidenceKind = kind,
                    label = label,
                    referenceValue = referenceValue?.takeIf { it.isNotBlank() },
                    ownerVerified = true
                )
            )
            res.fold(
                onSuccess = {
                    onNotice("Evidence metadata recorded.")
                    openDetail(id)
                },
                onFailure = { onNotice(handleError(it, "Could not add evidence.")) }
            )
        }
    }

    fun markAllAlertsRead() {
        scope.launch {
            val cfg = effectiveSettings()
            if (cfg.workerBaseUrl.isBlank()) return@launch
            val res = gateway.markAllOpportunityAlertsRead(cfg.workerBaseUrl, cfg.timeoutSeconds)
            res.fold(
                onSuccess = { count ->
                    onNotice("Marked $count alert(s) as read.")
                    refreshAll()
                },
                onFailure = { onNotice(handleError(it, "Could not clear alerts.")) }
            )
        }
    }
}
