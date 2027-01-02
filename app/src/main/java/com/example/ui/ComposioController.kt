package com.example.ui

import com.example.core.model.AciSettings
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.ComposioAuditItemDto
import com.example.core.network.ComposioConnectedAccountDto
import com.example.core.network.ComposioDiscoverResponseDto
import com.example.core.network.ComposioStatusResponseDto
import com.example.core.network.ComposioSyncRequestDto
import com.example.core.network.ComposioSyncResponseDto
import com.example.core.network.ComposioToolDto
import com.example.core.network.ComposioToolkitDetailResponseDto
import com.example.core.network.ComposioToolkitDto
import com.example.core.network.disconnectComposioAccount
import com.example.core.network.discoverComposio
import com.example.core.network.executeComposioActionRaw
import com.example.core.network.fetchComposioAccounts
import com.example.core.network.fetchComposioAudit
import com.example.core.network.fetchComposioStatus
import com.example.core.network.fetchComposioToolSchemaRaw
import com.example.core.network.fetchComposioToolkitDetail
import com.example.core.network.fetchComposioToolkits
import com.example.core.network.initiateComposioAccount
import com.example.core.network.refreshComposioAccounts
import com.example.core.network.syncComposioCatalog
import com.example.core.network.uploadComposioFile
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ComposioReturnedFile(val url: String, val name: String, val mimeType: String)

enum class ComposioTab(val label: String) {
    CATALOG("Catalogue"),
    DISCOVER("Discover"),
    ACCOUNTS("Accounts"),
    AUDIT("Audit")
}

data class ComposioUiState(
    val selectedTab: ComposioTab = ComposioTab.CATALOG,
    val isLoading: Boolean = false,
    val isSyncing: Boolean = false,
    val status: ComposioStatusResponseDto? = null,
    val lastSyncResult: ComposioSyncResponseDto? = null,
    val searchQuery: String = "",
    val toolkits: List<ComposioToolkitDto> = emptyList(),
    val toolkitsTotal: Int = 0,
    val toolkitsOffset: Int = 0,
    val hasMoreToolkits: Boolean = false,
    val selectedToolkitDetail: ComposioToolkitDetailResponseDto? = null,
    val selectedTool: ComposioToolDto? = null,
    val selectedToolSchemaJson: String? = null,
    val isLoadingToolSchema: Boolean = false,
    val actionArgumentsJson: String = "{}",
    val ownerApprovedExecution: Boolean = false,
    val isExecutingAction: Boolean = false,
    val lastExecutionResultJson: String? = null,
    val isStagingFile: Boolean = false,
    val stagedFileLabel: String? = null,
    val lastReturnedFile: ComposioReturnedFile? = null,
    val discoverQuery: String = "",
    val isDiscovering: Boolean = false,
    val discoverResult: ComposioDiscoverResponseDto? = null,
    val accounts: List<ComposioConnectedAccountDto> = emptyList(),
    val auditItems: List<ComposioAuditItemDto> = emptyList(),
    val errorMessage: String? = null
)

class ComposioController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onPendingOAuthUrl: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val _state = MutableStateFlow(ComposioUiState())
    val state: StateFlow<ComposioUiState> = _state.asStateFlow()

    fun selectTab(tab: ComposioTab) {
        _state.update { it.copy(selectedTab = tab, errorMessage = null) }
        when (tab) {
            ComposioTab.ACCOUNTS -> refreshAccounts()
            ComposioTab.AUDIT -> refreshAudit()
            else -> Unit
        }
    }

    fun updateSearchQuery(value: String) {
        _state.update { it.copy(searchQuery = value) }
    }

    fun updateDiscoverQuery(value: String) {
        _state.update { it.copy(discoverQuery = value) }
    }

    fun updateActionArgumentsJson(value: String) {
        _state.update { it.copy(actionArgumentsJson = value) }
    }

    fun setOwnerApprovedExecution(approved: Boolean) {
        _state.update { it.copy(ownerApprovedExecution = approved) }
    }

    fun clearSelectedToolkit() {
        _state.update {
            it.copy(
                selectedToolkitDetail = null,
                selectedTool = null,
                selectedToolSchemaJson = null,
                lastExecutionResultJson = null,
                lastReturnedFile = null,
                stagedFileLabel = null,
                isStagingFile = false,
                ownerApprovedExecution = false
            )
        }
    }

    fun clearSelectedTool() {
        _state.update {
            it.copy(
                selectedTool = null,
                selectedToolSchemaJson = null,
                lastExecutionResultJson = null,
                lastReturnedFile = null,
                stagedFileLabel = null,
                isStagingFile = false,
                ownerApprovedExecution = false
            )
        }
    }

    fun refreshAll() {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            val statusResult = gateway.fetchComposioStatus(workerUrl)
            statusResult.onSuccess { status ->
                _state.update { it.copy(status = status) }
            }.onFailure { err ->
                handleFailure(err)
            }
            val toolkitsResult = gateway.fetchComposioToolkits(
                rawUrl = workerUrl,
                search = _state.value.searchQuery,
                limit = 30,
                offset = 0
            )
            toolkitsResult.onSuccess { page ->
                _state.update {
                    it.copy(
                        isLoading = false,
                        toolkits = page.items,
                        toolkitsTotal = page.total,
                        toolkitsOffset = page.items.size,
                        hasMoreToolkits = page.hasMore
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(isLoading = false) }
                handleFailure(err)
            }
        }
    }

    fun searchToolkits(loadMore: Boolean = false) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            val current = _state.value
            val offset = if (loadMore) current.toolkitsOffset else 0
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.fetchComposioToolkits(
                rawUrl = workerUrl,
                search = current.searchQuery,
                limit = 30,
                offset = offset
            ).onSuccess { page ->
                _state.update {
                    it.copy(
                        isLoading = false,
                        toolkits = if (loadMore) it.toolkits + page.items else page.items,
                        toolkitsTotal = page.total,
                        toolkitsOffset = if (loadMore) it.toolkitsOffset + page.items.size else page.items.size,
                        hasMoreToolkits = page.hasMore
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(isLoading = false) }
                handleFailure(err)
            }
        }
    }

    fun triggerCatalogSync(resumeFromCursor: Boolean = false) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            val cursor = if (resumeFromCursor) {
                _state.value.lastSyncResult?.nextCursor ?: _state.value.status?.latestSyncRun?.nextCursor
            } else {
                null
            }
            _state.update { it.copy(isSyncing = true, errorMessage = null) }
            gateway.syncComposioCatalog(
                rawUrl = workerUrl,
                request = ComposioSyncRequestDto(
                    scope = "full",
                    includeTools = true,
                    maxPages = 20,
                    startCursor = cursor
                )
            ).onSuccess { syncRes ->
                _state.update { it.copy(isSyncing = false, lastSyncResult = syncRes) }
                onNotice(
                    "Composio sync ${syncRes.status}: ${syncRes.toolkitsStored} new / ${syncRes.toolkitsUpdated} updated toolkits, ${syncRes.actionsStored} new actions."
                )
                refreshAll()
            }.onFailure { err ->
                _state.update { it.copy(isSyncing = false) }
                handleFailure(err)
            }
        }
    }

    fun syncAndOpenToolkit(slug: String) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isSyncing = true, errorMessage = null) }
            gateway.syncComposioCatalog(
                rawUrl = workerUrl,
                request = ComposioSyncRequestDto(
                    scope = "toolkit",
                    toolkitSlug = slug,
                    includeTools = true,
                    maxPages = 5
                )
            ).onSuccess { syncRes ->
                _state.update { it.copy(isSyncing = false, lastSyncResult = syncRes) }
                onNotice("Loaded ${syncRes.actionsStored + syncRes.actionsUpdated} ${slug} actions from Composio.")
                refreshAll()
                openToolkitDetail(slug)
            }.onFailure { err ->
                _state.update { it.copy(isSyncing = false) }
                handleFailure(err)
            }
        }
    }

    fun openToolkitDetail(slug: String) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update {
                it.copy(
                    isLoading = true,
                    selectedTool = null,
                    selectedToolSchemaJson = null,
                    lastExecutionResultJson = null,
                    errorMessage = null
                )
            }
            gateway.fetchComposioToolkitDetail(workerUrl, slug, limit = 50, offset = 0)
                .onSuccess { detail ->
                    _state.update { it.copy(isLoading = false, selectedToolkitDetail = detail) }
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false) }
                    handleFailure(err)
                }
        }
    }

    fun inspectTool(tool: ComposioToolDto) {
        val defaultArgs = if (tool.requiredParams.isEmpty()) {
            "{}"
        } else {
            val entries = tool.requiredParams.joinToString(",\n  ") { "\"$it\": \"\"" }
            "{\n  $entries\n}"
        }
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update {
                it.copy(
                    selectedTool = tool,
                    selectedToolSchemaJson = null,
                    isLoadingToolSchema = true,
                    actionArgumentsJson = defaultArgs,
                    ownerApprovedExecution = false,
                    lastExecutionResultJson = null,
                    lastReturnedFile = null,
                    stagedFileLabel = null,
                    isStagingFile = false,
                    errorMessage = null
                )
            }
            gateway.fetchComposioToolSchemaRaw(workerUrl, tool.slug)
                .onSuccess { rawJson ->
                    _state.update { it.copy(isLoadingToolSchema = false, selectedToolSchemaJson = rawJson) }
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoadingToolSchema = false) }
                    handleFailure(err)
                }
        }
    }

    fun inspectDiscoveredTool(slug: String, toolkitSlug: String, name: String, description: String, riskLevel: String, requiredParams: List<String>, optionalParams: List<String>, authRequired: Boolean) {
        inspectTool(
            ComposioToolDto(
                slug = slug,
                toolkitSlug = toolkitSlug,
                name = name,
                description = description,
                requiredParams = requiredParams,
                optionalParams = optionalParams,
                authRequired = authRequired,
                riskLevel = riskLevel
            )
        )
    }

    fun stageFileForSelectedTool(fileName: String, mimeType: String, bytes: ByteArray) {
        val tool = _state.value.selectedTool ?: return
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isStagingFile = true, errorMessage = null) }
            gateway.uploadComposioFile(
                rawUrl = workerUrl,
                toolkitSlug = tool.toolkitSlug,
                toolSlug = tool.slug,
                connectedAccountId = null,
                fileName = fileName,
                mimeType = mimeType,
                bytes = bytes
            ).onSuccess { staged ->
                try {
                    val args = JSONObject(_state.value.actionArgumentsJson.ifBlank { "{}" })
                    val fileReference = JSONObject().apply {
                        staged.fileRef.forEach { (key, value) -> put(key, value) }
                    }
                    putJsonPath(args, staged.fileField, fileReference)
                    _state.update {
                        it.copy(
                            isStagingFile = false,
                            actionArgumentsJson = args.toString(2),
                            stagedFileLabel = fileName
                        )
                    }
                    onNotice("Staged ${fileName} for ${tool.slug}.")
                } catch (error: Exception) {
                    _state.update { it.copy(isStagingFile = false) }
                    handleFailure(error)
                }
            }.onFailure { err ->
                _state.update { it.copy(isStagingFile = false) }
                handleFailure(err)
            }
        }
    }

    fun executeSelectedTool() {
        val tool = _state.value.selectedTool ?: return
        val argsJson = _state.value.actionArgumentsJson
        val approved = _state.value.ownerApprovedExecution
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update {
                it.copy(
                    isExecutingAction = true,
                    errorMessage = null,
                    lastExecutionResultJson = null,
                    lastReturnedFile = null
                )
            }
            gateway.executeComposioActionRaw(
                rawUrl = workerUrl,
                toolSlug = tool.slug,
                argumentsJson = argsJson,
                ownerApproved = approved
            ).onSuccess { resultJson ->
                _state.update {
                    it.copy(
                        isExecutingAction = false,
                        lastExecutionResultJson = resultJson,
                        lastReturnedFile = extractComposioReturnedFile(resultJson)
                    )
                }
                onNotice("Executed ${tool.slug}.")
                refreshAudit()
            }.onFailure { err ->
                _state.update { it.copy(isExecutingAction = false) }
                handleFailure(err)
            }
        }
    }

    private fun putJsonPath(root: JSONObject, path: String, value: JSONObject) {
        val segments = path.split('.').filter { it.isNotBlank() }
        if (segments.isEmpty()) throw IllegalArgumentException("Composio file field path is empty.")
        var cursor = root
        for (segment in segments.dropLast(1)) {
            val child = cursor.optJSONObject(segment) ?: JSONObject().also { cursor.put(segment, it) }
            cursor = child
        }
        cursor.put(segments.last(), value)
    }

    private fun extractComposioReturnedFile(raw: String): ComposioReturnedFile? {
        fun visit(value: Any?, depth: Int): ComposioReturnedFile? {
            if (depth > 8) return null
            if (value is JSONObject) {
                val binary = value.optJSONObject("binary_data")
                if (binary != null) {
                    val url = binary.optString("url").takeIf { it.startsWith("https://") }
                    if (url != null) {
                        return ComposioReturnedFile(
                            url = url,
                            name = value.optString("filename", value.optString("name", "composio-download.bin")),
                            mimeType = binary.optString("content_type", value.optString("mimetype", "application/octet-stream"))
                        )
                    }
                }
                val directUrl = listOf("s3url", "download_url", "file_download_url")
                    .firstNotNullOfOrNull { key -> value.optString(key).takeIf { it.startsWith("https://") } }
                if (directUrl != null) {
                    return ComposioReturnedFile(
                        url = directUrl,
                        name = value.optString("filename", value.optString("name", "composio-download.bin")),
                        mimeType = value.optString("mimetype", value.optString("mime_type", "application/octet-stream"))
                    )
                }
                val keys = value.keys()
                while (keys.hasNext()) {
                    val found = visit(value.opt(keys.next()), depth + 1)
                    if (found != null) return found
                }
            } else if (value is JSONArray) {
                for (index in 0 until value.length()) {
                    val found = visit(value.opt(index), depth + 1)
                    if (found != null) return found
                }
            }
            return null
        }
        return try { visit(JSONObject(raw), 0) } catch (_: Exception) { null }
    }

    fun runDiscover() {
        val query = _state.value.discoverQuery.trim()
        if (query.isEmpty()) {
            _state.update { it.copy(errorMessage = "Enter a request to discover matching connectors and actions.") }
            return
        }
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isDiscovering = true, errorMessage = null) }
            gateway.discoverComposio(workerUrl, query, limit = 12)
                .onSuccess { res ->
                    _state.update { it.copy(isDiscovering = false, discoverResult = res) }
                }
                .onFailure { err ->
                    _state.update { it.copy(isDiscovering = false) }
                    handleFailure(err)
                }
        }
    }

    fun refreshAccounts(syncRemote: Boolean = false) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            val result = if (syncRemote) {
                gateway.refreshComposioAccounts(workerUrl)
            } else {
                gateway.fetchComposioAccounts(workerUrl)
            }
            result.onSuccess { res ->
                _state.update { it.copy(isLoading = false, accounts = res.items) }
                if (syncRemote) onNotice("Refreshed ${res.items.size} owner-scoped account(s).")
            }.onFailure { err ->
                _state.update { it.copy(isLoading = false) }
                handleFailure(err)
            }
        }
    }

    fun initiateAccountConnection(toolkitSlug: String) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.initiateComposioAccount(workerUrl, toolkitSlug)
                .onSuccess { res ->
                    _state.update { it.copy(isLoading = false) }
                    if (!res.redirectUrl.isNullOrBlank()) {
                        onPendingOAuthUrl(res.redirectUrl)
                        onNotice("Opening browser authorization for $toolkitSlug.")
                    } else {
                        onNotice(res.note.ifBlank { "Authorization initiated for $toolkitSlug." })
                    }
                    refreshAccounts()
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false) }
                    handleFailure(err)
                }
        }
    }

    fun disconnectAccount(accountId: String) {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.disconnectComposioAccount(workerUrl, accountId)
                .onSuccess {
                    _state.update { it.copy(isLoading = false) }
                    onNotice("Account disconnected inside ACI.")
                    refreshAccounts()
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false) }
                    handleFailure(err)
                }
        }
    }

    fun refreshAudit() {
        scope.launch {
            val workerUrl = effectiveSettings().workerBaseUrl
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.fetchComposioAudit(workerUrl, limit = 40)
                .onSuccess { res ->
                    _state.update { it.copy(isLoading = false, auditItems = res.items) }
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false) }
                    handleFailure(err)
                }
        }
    }

    private fun handleFailure(err: Throwable) {
        if (err is BackendApiException && err.httpCode == 401) {
            onRequireSignedOutState()
        }
        val msg = err.message?.takeIf { it.isNotBlank() } ?: "Request failed."
        _state.update { it.copy(errorMessage = msg) }
        onNotice(msg)
    }
}
