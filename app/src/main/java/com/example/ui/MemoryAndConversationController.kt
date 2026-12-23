package com.example.ui

import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.ConversationSummary
import com.example.core.model.ConversationTurn
import com.example.core.model.MemoryVerificationState
import com.example.core.model.PersistentMemoryItem
import com.example.core.model.PersistentMemoryType
import com.example.core.network.archiveRemoteMemoryItem
import com.example.core.network.createRemoteMemoryItem
import com.example.core.network.deleteRemoteConversation
import com.example.core.network.fetchConversationTurns
import com.example.core.network.listConversations
import com.example.core.network.listRemoteMemoryItems
import com.example.core.network.updateConversationMeta
import com.example.core.network.updateRemoteMemoryItem
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PersistentMemoryUiState(
    val isLoading: Boolean = false,
    val items: List<PersistentMemoryItem> = emptyList(),
    val selectedTypeFilter: PersistentMemoryType? = null,
    val searchQuery: String = "",
    val errorMessage: String? = null
)

class MemoryAndConversationController(
    private val container: AciDependencies,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit
) {
    private val gateway = container.backendGateway
    private val localChatRepo = container.localChatRepository

    private val _conversations = MutableStateFlow<List<ConversationSummary>>(emptyList())
    val conversations: StateFlow<List<ConversationSummary>> = _conversations.asStateFlow()

    private val _conversationSearchQuery = MutableStateFlow("")
    val conversationSearchQuery: StateFlow<String> = _conversationSearchQuery.asStateFlow()

    private val _isLoadingConversations = MutableStateFlow(false)
    val isLoadingConversations: StateFlow<Boolean> = _isLoadingConversations.asStateFlow()

    private val _memoryUiState = MutableStateFlow(PersistentMemoryUiState())
    val memoryUiState: StateFlow<PersistentMemoryUiState> = _memoryUiState.asStateFlow()

    private val _isRestoredFromCache = MutableStateFlow(false)
    val isRestoredFromCache: StateFlow<Boolean> = _isRestoredFromCache.asStateFlow()

    init {
        localChatRepo?.let { repo ->
            scope.launch {
                repo.conversationsFlow.collect { cached ->
                    _conversations.value = filterLocalConversations(cached, _conversationSearchQuery.value)
                }
            }
            scope.launch {
                repo.memoryItemsFlow.collect { cached ->
                    _memoryUiState.update { state ->
                        if (state.items.isEmpty() && cached.isNotEmpty()) {
                            state.copy(items = cached)
                        } else {
                            state
                        }
                    }
                }
            }
        }
    }

    fun markRestoredFromCache(value: Boolean) {
        _isRestoredFromCache.value = value
    }

    fun updateConversationSearchQuery(query: String) {
        _conversationSearchQuery.value = query
    }

    fun refreshConversations(overrideQuery: String? = null) {
        val query = (overrideQuery ?: _conversationSearchQuery.value).trim()
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            if (sessionStore.hydrateCacheIfNeeded() == null) return@launch

            _isLoadingConversations.value = true
            gateway.listConversations(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                query = query.takeIf { it.isNotEmpty() }
            ).onSuccess { list ->
                if (query.isEmpty()) {
                    localChatRepo?.replaceConversations(list)
                }
                _conversations.value = list
            }.onFailure { err ->
                if (query.isNotEmpty()) {
                    onNotice(err.localizedMessage ?: "Unable to search conversations.")
                }
            }
            _isLoadingConversations.value = false
        }
    }

    suspend fun loadRemoteTurnsAndReconcile(
        conversationId: String
    ): Result<List<ConversationTurn>> {
        val currentSettings = effectiveSettings()
        if (currentSettings.workerBaseUrl.isBlank()) {
            return Result.failure(IllegalStateException("Backend URL not configured."))
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            return Result.failure(IllegalStateException("Owner sign-in required."))
        }
        val result = gateway.fetchConversationTurns(
            rawUrl = currentSettings.workerBaseUrl,
            timeoutSeconds = currentSettings.timeoutSeconds,
            conversationId = conversationId
        )
        return result.map { payload ->
            _isRestoredFromCache.value = false
            localChatRepo?.upsertConversationSummary(payload.conversation)
            localChatRepo?.reconcileRemoteTurns(conversationId, payload.turns) ?: payload.turns
        }
    }

    fun renameConversation(conversationId: String, newTitle: String) {
        val clean = newTitle.trim()
        if (clean.isEmpty()) return
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) return@launch
            gateway.updateConversationMeta(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                conversationId = conversationId,
                title = clean
            ).onSuccess { updated ->
                localChatRepo?.upsertConversationSummary(updated)
                _conversations.update { list ->
                    list.map { if (it.id == conversationId) updated else it }
                }
                onNotice("Renamed conversation.")
            }.onFailure { err ->
                onNotice(err.localizedMessage ?: "Unable to rename conversation.")
            }
        }
    }

    fun deleteConversation(
        conversationId: String,
        onDeletedIfActive: () -> Unit
    ) {
        scope.launch {
            val currentSettings = effectiveSettings()
            localChatRepo?.deleteConversation(conversationId)
            _conversations.update { list -> list.filterNot { it.id == conversationId } }
            if (currentSettings.workerBaseUrl.isNotBlank() && sessionStore.hydrateCacheIfNeeded() != null) {
                gateway.deleteRemoteConversation(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    conversationId = conversationId
                ).onFailure { err ->
                    onNotice("Removed locally; cloud delete failed: ${err.localizedMessage ?: "error"}")
                }
            }
            onDeletedIfActive()
            onNotice("Conversation removed.")
        }
    }

    fun selectMemoryTypeFilter(type: PersistentMemoryType?) {
        _memoryUiState.update { it.copy(selectedTypeFilter = type) }
        refreshMemoryItems(overrideType = type)
    }

    fun updateMemorySearchQuery(query: String) {
        _memoryUiState.update { it.copy(searchQuery = query) }
    }

    fun refreshMemoryItems(overrideType: PersistentMemoryType? = _memoryUiState.value.selectedTypeFilter) {
        val query = _memoryUiState.value.searchQuery.trim()
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _memoryUiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = "Configure your Cloudflare Worker URL to sync persistent memory."
                    )
                }
                return@launch
            }
            if (sessionStore.hydrateCacheIfNeeded() == null) {
                _memoryUiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = "Owner sign-in required to sync persistent memory."
                    )
                }
                return@launch
            }
            _memoryUiState.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.listRemoteMemoryItems(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                memoryType = overrideType,
                query = query.takeIf { it.isNotEmpty() }
            ).onSuccess { items ->
                if (overrideType == null && query.isEmpty()) {
                    localChatRepo?.upsertMemoryItems(items)
                }
                _memoryUiState.update { it.copy(isLoading = false, items = items, errorMessage = null) }
            }.onFailure { err ->
                _memoryUiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = err.localizedMessage ?: "Unable to load persistent memory items."
                    )
                }
            }
        }
    }

    fun createMemoryItem(
        memoryType: PersistentMemoryType,
        title: String,
        content: String,
        sourceRef: String? = null,
        confidence: Int = 80
    ) {
        val cleanTitle = title.trim()
        val cleanContent = content.trim()
        if (cleanTitle.isEmpty() || cleanContent.isEmpty()) return
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) {
                onNotice("Sign in to Cloudflare Worker before saving persistent memory.")
                return@launch
            }
            gateway.createRemoteMemoryItem(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                memoryType = memoryType,
                title = cleanTitle,
                content = cleanContent,
                sourceRef = sourceRef,
                confidence = confidence,
                verificationStatus = MemoryVerificationState.Unverified
            ).onSuccess { created ->
                localChatRepo?.upsertMemoryItem(created)
                _memoryUiState.update { state ->
                    val matches = state.selectedTypeFilter == null || state.selectedTypeFilter == created.memoryType
                    if (matches) state.copy(items = listOf(created) + state.items) else state
                }
                onNotice("Saved to ${memoryType.label} memory.")
            }.onFailure { err ->
                onNotice(err.localizedMessage ?: "Failed to save memory item.")
            }
        }
    }

    fun updateMemoryVerification(item: PersistentMemoryItem, status: MemoryVerificationState) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) return@launch
            gateway.updateRemoteMemoryItem(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                itemId = item.id,
                verificationStatus = status
            ).onSuccess { updated ->
                localChatRepo?.upsertMemoryItem(updated)
                _memoryUiState.update { state ->
                    state.copy(items = state.items.map { if (it.id == updated.id) updated else it })
                }
                onNotice("Marked memory as ${status.label}.")
            }.onFailure { err ->
                onNotice(err.localizedMessage ?: "Unable to update verification status.")
            }
        }
    }

    fun archiveMemoryItem(item: PersistentMemoryItem) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) return@launch
            gateway.archiveRemoteMemoryItem(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                itemId = item.id
            ).onSuccess {
                localChatRepo?.deleteMemoryItem(item.id)
                _memoryUiState.update { state ->
                    state.copy(items = state.items.filterNot { it.id == item.id })
                }
                onNotice("Archived memory item.")
            }.onFailure { err ->
                onNotice(err.localizedMessage ?: "Unable to archive memory item.")
            }
        }
    }

    fun resetOnSignOut() {
        _conversations.value = emptyList()
        _conversationSearchQuery.value = ""
        _memoryUiState.value = PersistentMemoryUiState()
        _isRestoredFromCache.value = false
        scope.launch {
            localChatRepo?.clearAllOnSignOut()
        }
    }

    private fun filterLocalConversations(
        items: List<ConversationSummary>,
        query: String
    ): List<ConversationSummary> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return items
        return items.filter {
            it.title.lowercase().contains(q) || (it.lastMessagePreview?.lowercase()?.contains(q) == true)
        }
    }
}
