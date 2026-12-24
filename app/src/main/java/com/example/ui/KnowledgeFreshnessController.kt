package com.example.ui

import com.example.core.model.AciSettings
import com.example.core.model.KnowledgeFreshnessUiState
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.fetchKnowledgeFreshnessStatus
import com.example.core.network.fetchMemoryItemVersions
import com.example.core.network.refreshOutdatedKnowledge
import com.example.core.network.retrieveLiveKnowledge
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class KnowledgeFreshnessController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit,
    private val onMemoryItemsChanged: () -> Unit
) {
    private val _state = MutableStateFlow(KnowledgeFreshnessUiState())
    val state: StateFlow<KnowledgeFreshnessUiState> = _state.asStateFlow()

    fun resetOnUrlClearedOrSignOut() {
        _state.value = KnowledgeFreshnessUiState()
    }

    private suspend fun requireConfiguredAndSignedIn(actionLabel: String): AciSettings? {
        val s = effectiveSettings()
        if (s.workerBaseUrl.isBlank()) {
            val msg = "Configure your Worker URL in Settings before $actionLabel."
            _state.update { it.copy(errorMessage = msg) }
            onNotice(msg)
            return null
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            onRequireSignedOutState()
            val msg = "Owner sign-in required before $actionLabel."
            _state.update { it.copy(errorMessage = msg) }
            onNotice(msg)
            return null
        }
        return s
    }

    fun updateLiveQuery(query: String) {
        _state.update { it.copy(liveQuery = query) }
    }

    fun refreshStatus() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("checking knowledge freshness") ?: return@launch
            _state.update { it.copy(isLoadingStatus = true, errorMessage = null) }
            gateway.fetchKnowledgeFreshnessStatus(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { status ->
                    _state.update {
                        it.copy(isLoadingStatus = false, status = status, errorMessage = null)
                    }
                }
                .onFailure { err ->
                    val apiEx = err as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: err.localizedMessage ?: "Freshness status unavailable."
                    _state.update { it.copy(isLoadingStatus = false, errorMessage = msg) }
                }
        }
    }

    fun runLiveRetrieval(queryOverride: String? = null) {
        scope.launch {
            val query = (queryOverride ?: _state.value.liveQuery).trim()
            if (query.isEmpty()) {
                onNotice("Enter a query to retrieve live public sources.")
                return@launch
            }
            val s = requireConfiguredAndSignedIn("running live source retrieval") ?: return@launch
            _state.update { it.copy(isRetrieving = true, errorMessage = null, liveQuery = query) }
            gateway.retrieveLiveKnowledge(s.workerBaseUrl, s.timeoutSeconds, query, persist = true)
                .onSuccess { outcome ->
                    _state.update {
                        it.copy(isRetrieving = false, lastRetrieval = outcome, errorMessage = null)
                    }
                    onNotice(
                        if (outcome.items.isNotEmpty()) {
                            "Retrieved ${outcome.items.size} live source(s)."
                        } else {
                            outcome.disclosure.ifBlank { "No live sources matched." }
                        }
                    )
                    refreshStatus()
                    if (outcome.items.isNotEmpty()) onMemoryItemsChanged()
                }
                .onFailure { err ->
                    val apiEx = err as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: err.localizedMessage ?: "Live retrieval failed."
                    _state.update { it.copy(isRetrieving = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun refreshOutdated() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("refreshing outdated knowledge") ?: return@launch
            _state.update { it.copy(isRefreshingOutdated = true, errorMessage = null) }
            gateway.refreshOutdatedKnowledge(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { summary ->
                    _state.update {
                        it.copy(isRefreshingOutdated = false, lastRefreshSummary = summary, errorMessage = null)
                    }
                    onNotice(
                        "Checked ${summary.checkedCount}: ${summary.updatedCount} updated, " +
                            "${summary.conflictCount} conflict, ${summary.failedCount} failed."
                    )
                    refreshStatus()
                    onMemoryItemsChanged()
                }
                .onFailure { err ->
                    val apiEx = err as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: err.localizedMessage ?: "Refresh outdated failed."
                    _state.update { it.copy(isRefreshingOutdated = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun loadVersions(itemId: String, title: String) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("loading revision history") ?: return@launch
            _state.update {
                it.copy(isLoadingVersions = true, activeVersionTitle = title, activeVersions = null)
            }
            gateway.fetchMemoryItemVersions(s.workerBaseUrl, s.timeoutSeconds, itemId)
                .onSuccess { versions ->
                    _state.update {
                        it.copy(isLoadingVersions = false, activeVersionTitle = title, activeVersions = versions)
                    }
                }
                .onFailure { err ->
                    val apiEx = err as? BackendApiException
                    if (apiEx?.httpCode == 401) onRequireSignedOutState()
                    val msg = apiEx?.message ?: err.localizedMessage ?: "Unable to load revision history."
                    _state.update { it.copy(isLoadingVersions = false, errorMessage = msg) }
                    onNotice(msg)
                }
        }
    }

    fun dismissVersions() {
        _state.update { it.copy(activeVersionTitle = null, activeVersions = null, isLoadingVersions = false) }
    }
}
