package com.example.ui

import android.net.Uri
import com.example.core.data.LocalFileRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.AiConfigInfo
import com.example.core.model.DriveAccessMode
import com.example.core.model.DriveAccountInfo
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveFolderBreadcrumb
import com.example.core.model.DriveIngestionReport
import com.example.core.model.DriveSlotStatus
import com.example.core.network.BackendApiException
import com.example.core.network.createDriveFolder
import com.example.core.network.deleteDriveFile
import com.example.core.network.disconnectDriveSlot
import com.example.core.network.downloadDriveFile
import com.example.core.network.fetchAiConfig
import com.example.core.network.fetchDriveAccountAbout
import com.example.core.network.fetchDriveSlots
import com.example.core.network.ingestDriveFile
import com.example.core.network.listDriveFiles
import com.example.core.network.refreshDriveSlot
import com.example.core.network.startDriveOAuthWithAccessMode
import com.example.core.network.syncDriveSlot
import com.example.core.network.updateDriveFile
import com.example.core.network.uploadDriveFile
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AttachedDriveFile(
    val slotIndex: Int,
    val file: DriveFileItem
)

data class DriveBrowserState(
    val activeSlotIndex: Int? = null,
    val accountInfo: DriveAccountInfo? = null,
    val breadcrumbs: List<DriveFolderBreadcrumb> = listOf(DriveFolderBreadcrumb("root", "My Drive")),
    val searchQuery: String = "",
    val files: List<DriveFileItem> = emptyList(),
    val nextPageToken: String? = null,
    val isLoading: Boolean = false,
    val isSyncing: Boolean = false,
    val lastIngestionReport: DriveIngestionReport? = null,
    val errorMessage: String? = null
) {
    val currentFolderId: String
        get() = breadcrumbs.lastOrNull()?.folderId ?: "root"
}

class GoogleConnectorController(
    private val container: AciDependencies,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val taskTracker: TaskTracker,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onPendingOAuthUrl: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val gateway = container.backendGateway

    private val _aiConfig = MutableStateFlow(AiConfigInfo())
    val aiConfig: StateFlow<AiConfigInfo> = _aiConfig.asStateFlow()

    private val _selectedModel = MutableStateFlow("gemini-3.5-flash-lite")
    val selectedModel: StateFlow<String> = _selectedModel.asStateFlow()

    private val _driveSlots = MutableStateFlow(createInitialDriveSlots())
    val driveSlots: StateFlow<List<DriveAccountSlot>> = _driveSlots.asStateFlow()

    private val _driveBrowserState = MutableStateFlow(DriveBrowserState())
    val driveBrowserState: StateFlow<DriveBrowserState> = _driveBrowserState.asStateFlow()

    private val _attachedDriveFiles = MutableStateFlow<List<AttachedDriveFile>>(emptyList())
    val attachedDriveFiles: StateFlow<List<AttachedDriveFile>> = _attachedDriveFiles.asStateFlow()

    private val _saveReplyToDriveSlot = MutableStateFlow<Int?>(null)
    val saveReplyToDriveSlot: StateFlow<Int?> = _saveReplyToDriveSlot.asStateFlow()

    private val _saveReplyToDriveName = MutableStateFlow("aci-summary.md")
    val saveReplyToDriveName: StateFlow<String> = _saveReplyToDriveName.asStateFlow()

    fun resetOnUrlClearedOrSignOut() {
        _driveSlots.value = createInitialDriveSlots()
        _driveBrowserState.value = DriveBrowserState()
        _attachedDriveFiles.value = emptyList()
        _aiConfig.value = AiConfigInfo()
        _saveReplyToDriveSlot.value = null
    }

    fun selectGeminiModel(model: String) {
        val allowed = _aiConfig.value.allowedModels
        if (allowed.isEmpty() || model in allowed) {
            _selectedModel.value = model
        }
    }

    fun configureSaveReplyToDrive(slotIndex: Int?, fileName: String? = null) {
        _saveReplyToDriveSlot.value = slotIndex
        if (!fileName.isNullOrBlank()) {
            _saveReplyToDriveName.value = fileName.trim()
        }
    }

    fun toggleAttachDriveFile(slotIndex: Int, file: DriveFileItem) {
        if (file.isFolder) return
        _attachedDriveFiles.update { current ->
            val exists = current.any { it.slotIndex == slotIndex && it.file.id == file.id }
            if (exists) {
                current.filterNot { it.slotIndex == slotIndex && it.file.id == file.id }
            } else {
                // Enforce single-slot clean grounding or replace prior slot when switching pools
                val sameSlot = current.filter { it.slotIndex == slotIndex }
                (sameSlot + AttachedDriveFile(slotIndex, file)).takeLast(5)
            }
        }
    }

    fun clearAttachedDriveFiles() {
        _attachedDriveFiles.value = emptyList()
    }

    fun refreshMetadataSilently() {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            val session = sessionStore.hydrateCacheIfNeeded() ?: return@launch

            if (session.sessionToken.isNotBlank()) {
                gateway.fetchAiConfig(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds)
                    .onSuccess { cfg ->
                        _aiConfig.value = cfg
                        if (_selectedModel.value !in cfg.allowedModels) {
                            _selectedModel.value = cfg.defaultModel
                        }
                    }

                // Read legacy slots only to preserve existing chat attachments for accounts
                // linked by older app builds. New Google Drive authorization is Composio-only.
                gateway.fetchDriveSlots(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds)
                    .onSuccess { slots ->
                        if (slots.isNotEmpty()) _driveSlots.value = slots
                    }
            }
        }
    }

    fun refreshDriveSlots() {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            if (sessionStore.hydrateCacheIfNeeded() == null) {
                onRequireSignedOutState()
                onNotice("Owner sign-in required. Open Settings to sign in.")
                return@launch
            }
            val taskId = taskTracker.startTask("Refreshing Drive slots", "GET /v1/drive/slots")
            gateway.fetchDriveSlots(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds)
                .onSuccess { slots ->
                    if (slots.isNotEmpty()) {
                        _driveSlots.value = slots
                    }
                    taskTracker.completeTask(taskId, "Loaded ${slots.size} Drive slot(s)")
                }
                .onFailure { err ->
                    taskTracker.failTask(taskId, err.localizedMessage ?: "Failed to load Drive slots")
                }
        }
    }

    fun initiateDriveSlotLink(slotIndex: Int, accessMode: DriveAccessMode = DriveAccessMode.ReadOnly) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _driveSlots.update { list ->
                    list.map {
                        if (it.slotIndex == slotIndex) {
                            it.copy(
                                status = DriveSlotStatus.WorkerBrokerRequired,
                                statusNote = "Configure Cloudflare Worker OAuth broker URL in Settings first."
                            )
                        } else it
                    }
                }
                return@launch
            }

            if (sessionStore.hydrateCacheIfNeeded() == null) {
                onRequireSignedOutState()
                val msg = "Owner sign-in required. Open Settings to sign in before linking Google Drive."
                _driveSlots.update { list ->
                    list.map {
                        if (it.slotIndex == slotIndex) {
                            it.copy(status = DriveSlotStatus.Error, statusNote = msg)
                        } else it
                    }
                }
                onNotice(msg)
                return@launch
            }

            val taskId = taskTracker.startTask(
                title = "Drive OAuth Slot 0$slotIndex",
                detail = "POST /v1/drive/slots/$slotIndex/oauth/start (${accessMode.apiValue})"
            )
            val result = if (accessMode == DriveAccessMode.ReadOnly) {
                gateway.startDriveOAuth(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    slotIndex = slotIndex
                )
            } else {
                gateway.startDriveOAuthWithAccessMode(
                    rawUrl = currentSettings.workerBaseUrl,
                    timeoutSeconds = currentSettings.timeoutSeconds,
                    slotIndex = slotIndex,
                    accessMode = accessMode
                )
            }

            result.onSuccess { authUrl ->
                taskTracker.completeTask(taskId, "Received OAuth authorization URL")
                onPendingOAuthUrl(authUrl)
            }.onFailure { err ->
                val msg = err.localizedMessage ?: "OAuth broker unavailable"
                taskTracker.failTask(taskId, msg)
                _driveSlots.update { list ->
                    list.map {
                        if (it.slotIndex == slotIndex) {
                            it.copy(status = DriveSlotStatus.Error, statusNote = msg)
                        } else it
                    }
                }
            }
        }
    }

    fun disconnectDriveSlot(slotIndex: Int) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            if (sessionStore.hydrateCacheIfNeeded() == null) return@launch

            val taskId = taskTracker.startTask("Disconnecting Drive Slot 0$slotIndex", "POST disconnect")
            gateway.disconnectDriveSlot(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, slotIndex)
                .onSuccess {
                    taskTracker.completeTask(taskId, "Slot DRV-0$slotIndex disconnected")
                    _attachedDriveFiles.update { it.filterNot { f -> f.slotIndex == slotIndex } }
                    if (_driveBrowserState.value.activeSlotIndex == slotIndex) {
                        _driveBrowserState.value = DriveBrowserState()
                    }
                    onNotice("Disconnected Google Drive Slot 0$slotIndex.")
                    refreshDriveSlots()
                }
                .onFailure { err ->
                    val msg = err.localizedMessage ?: "Disconnect failed"
                    taskTracker.failTask(taskId, msg)
                    onNotice(msg)
                }
        }
    }

    fun refreshDriveSlotToken(slotIndex: Int) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            if (sessionStore.hydrateCacheIfNeeded() == null) return@launch

            val taskId = taskTracker.startTask("Refreshing Drive Slot 0$slotIndex", "POST refresh")
            gateway.refreshDriveSlot(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, slotIndex)
                .onSuccess {
                    taskTracker.completeTask(taskId, "Slot DRV-0$slotIndex token refreshed")
                    onNotice("Drive Slot 0$slotIndex authorization refreshed.")
                    refreshDriveSlots()
                }
                .onFailure { err ->
                    handleDriveApiFailure(slotIndex, err, taskId)
                }
        }
    }

    fun openDriveSlotBrowser(slotIndex: Int) {
        _driveBrowserState.value = DriveBrowserState(
            activeSlotIndex = slotIndex,
            isLoading = true
        )
        loadAccountAndFiles(slotIndex = slotIndex, folderId = "root", query = null, pageToken = null, append = false)
    }

    fun openDriveFolder(folder: DriveFileItem) {
        val slotIndex = _driveBrowserState.value.activeSlotIndex ?: return
        if (!folder.isFolder) return
        val nextCrumbs = _driveBrowserState.value.breadcrumbs + DriveFolderBreadcrumb(folder.id, folder.name)
        _driveBrowserState.update {
            it.copy(
                breadcrumbs = nextCrumbs,
                searchQuery = "",
                isLoading = true,
                errorMessage = null
            )
        }
        loadAccountAndFiles(slotIndex = slotIndex, folderId = folder.id, query = null, pageToken = null, append = false)
    }

    fun navigateDriveBreadcrumb(index: Int) {
        val state = _driveBrowserState.value
        val slotIndex = state.activeSlotIndex ?: return
        if (index < 0 || index >= state.breadcrumbs.size) return
        val sliced = state.breadcrumbs.take(index + 1)
        val targetFolder = sliced.last().folderId
        _driveBrowserState.update {
            it.copy(breadcrumbs = sliced, searchQuery = "", isLoading = true, errorMessage = null)
        }
        loadAccountAndFiles(slotIndex = slotIndex, folderId = targetFolder, query = null, pageToken = null, append = false)
    }

    fun updateDriveSearchQuery(query: String) {
        _driveBrowserState.update { it.copy(searchQuery = query) }
    }

    fun searchActiveDriveSlot() {
        val state = _driveBrowserState.value
        val slotIndex = state.activeSlotIndex ?: return
        val cleanQuery = state.searchQuery.trim().takeIf { it.isNotEmpty() }
        _driveBrowserState.update { it.copy(isLoading = true, errorMessage = null) }
        loadAccountAndFiles(
            slotIndex = slotIndex,
            folderId = if (cleanQuery != null) null else state.currentFolderId,
            query = cleanQuery,
            pageToken = null,
            append = false
        )
    }

    fun loadMoreDriveFiles() {
        val state = _driveBrowserState.value
        val slotIndex = state.activeSlotIndex ?: return
        val token = state.nextPageToken ?: return
        if (state.isLoading) return
        val cleanQuery = state.searchQuery.trim().takeIf { it.isNotEmpty() }
        _driveBrowserState.update { it.copy(isLoading = true) }
        loadAccountAndFiles(
            slotIndex = slotIndex,
            folderId = if (cleanQuery != null) null else state.currentFolderId,
            query = cleanQuery,
            pageToken = token,
            append = true
        )
    }

    private fun loadAccountAndFiles(
        slotIndex: Int,
        folderId: String?,
        query: String?,
        pageToken: String?,
        append: Boolean
    ) {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) {
                _driveBrowserState.update { it.copy(isLoading = false, errorMessage = "Backend URL not configured.") }
                return@launch
            }
            if (sessionStore.hydrateCacheIfNeeded() == null) {
                onRequireSignedOutState()
                _driveBrowserState.update { it.copy(isLoading = false, errorMessage = "Owner sign-in required.") }
                return@launch
            }

            if (!append && _driveBrowserState.value.accountInfo?.slotIndex != slotIndex) {
                gateway.fetchDriveAccountAbout(currentSettings.workerBaseUrl, currentSettings.timeoutSeconds, slotIndex)
                    .onSuccess { info ->
                        _driveBrowserState.update { it.copy(accountInfo = info) }
                    }
            }

            gateway.listDriveFiles(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                folderId = folderId,
                query = query,
                pageToken = pageToken
            ).onSuccess { page ->
                _driveBrowserState.update { state ->
                    val merged = if (append) (state.files + page.files).distinctBy { it.id } else page.files
                    state.copy(
                        files = merged,
                        nextPageToken = page.nextPageToken,
                        isLoading = false,
                        errorMessage = null
                    )
                }
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, null)
                _driveBrowserState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = err.localizedMessage ?: "Failed to load Drive files."
                    )
                }
            }
        }
    }

    fun createDriveFolder(name: String) {
        val state = _driveBrowserState.value
        val slotIndex = state.activeSlotIndex ?: return
        val clean = name.trim()
        if (clean.isEmpty()) return

        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask("Creating Drive folder", clean)
            gateway.createDriveFolder(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                name = clean,
                parentId = state.currentFolderId
            ).onSuccess { folder ->
                taskTracker.completeTask(taskId, "Created folder ${folder.name}")
                onNotice("Created folder \"${folder.name}\".")
                searchActiveDriveSlot()
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun uploadUriToActiveDrive(uri: Uri) {
        val state = _driveBrowserState.value
        val slotIndex = state.activeSlotIndex ?: return

        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask("Uploading file to Drive", "Reading picked file")
            val payloadResult = container.readUploadPayload(uri)
            if (payloadResult.isFailure) {
                val msg = payloadResult.exceptionOrNull()?.localizedMessage ?: "Unable to read local file."
                taskTracker.failTask(taskId, msg)
                onNotice(msg)
                return@launch
            }
            val payload = payloadResult.getOrThrow()
            taskTracker.startTask(
                title = "Uploading ${payload.displayName}",
                detail = "Slot DRV-0$slotIndex (${LocalFileRepository.formatBytes(payload.bytes.size.toLong())})"
            )
            gateway.uploadDriveFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                fileName = payload.displayName,
                mimeType = payload.mimeType,
                bytes = payload.bytes,
                parentId = state.currentFolderId
            ).onSuccess { uploaded ->
                taskTracker.completeTask(taskId, "Uploaded ${uploaded.name}")
                onNotice("Uploaded \"${uploaded.name}\" to DRV-0$slotIndex.")
                searchActiveDriveSlot()
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun downloadAndStageDriveFile(slotIndex: Int, file: DriveFileItem, exportMimeType: String? = null) {
        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask("Downloading from Drive", file.name)
            gateway.downloadDriveFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                fileId = file.id,
                exportMimeType = exportMimeType
            ).onSuccess { downloaded ->
                val staged = container.stageDownloadedFile(
                    displayName = file.name,
                    mimeType = downloaded.contentType,
                    bytes = downloaded.bytes
                )
                if (staged.isSuccess) {
                    taskTracker.completeTask(taskId, "Staged ${file.name} locally")
                    onNotice("Downloaded & staged \"${file.name}\" in Files.")
                } else {
                    val msg = staged.exceptionOrNull()?.localizedMessage ?: "Local staging failed"
                    taskTracker.failTask(taskId, msg)
                    onNotice(msg)
                }
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun renameDriveFile(slotIndex: Int, fileId: String, newName: String) {
        val clean = newName.trim()
        if (clean.isEmpty()) return
        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask("Renaming Drive item", clean)
            gateway.updateDriveFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                fileId = fileId,
                newName = clean
            ).onSuccess { updated ->
                taskTracker.completeTask(taskId, "Renamed to ${updated.name}")
                onNotice("Renamed item to \"${updated.name}\".")
                searchActiveDriveSlot()
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun deleteDriveFile(slotIndex: Int, file: DriveFileItem, permanent: Boolean = false) {
        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask(
                if (permanent) "Deleting Drive file permanently" else "Moving Drive file to trash",
                file.name
            )
            gateway.deleteDriveFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                fileId = file.id,
                permanent = permanent
            ).onSuccess {
                taskTracker.completeTask(taskId, "Removed ${file.name}")
                _attachedDriveFiles.update { it.filterNot { f -> f.slotIndex == slotIndex && f.file.id == file.id } }
                onNotice(if (permanent) "Deleted \"${file.name}\" permanently." else "Moved \"${file.name}\" to Drive trash.")
                searchActiveDriveSlot()
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun inspectDriveIngestion(slotIndex: Int, file: DriveFileItem, persistKnowledge: Boolean = false) {
        scope.launch {
            val currentSettings = effectiveSettings()
            val taskId = taskTracker.startTask("Inspecting Drive content", file.name)
            gateway.ingestDriveFile(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                fileId = file.id,
                persistKnowledge = persistKnowledge
            ).onSuccess { report ->
                taskTracker.completeTask(taskId, "Inspected ${report.fileName} (${report.extractionStatus})")
                _driveBrowserState.update { it.copy(lastIngestionReport = report) }
            }.onFailure { err ->
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    fun dismissIngestionReport() {
        _driveBrowserState.update { it.copy(lastIngestionReport = null) }
    }

    fun syncDriveSlot(slotIndex: Int, mode: String = "auto") {
        scope.launch {
            val currentSettings = effectiveSettings()
            if (currentSettings.workerBaseUrl.isBlank()) return@launch
            if (sessionStore.hydrateCacheIfNeeded() == null) return@launch

            _driveBrowserState.update { it.copy(isSyncing = true) }
            val taskId = taskTracker.startTask("Syncing Drive Slot 0$slotIndex", "mode=$mode")
            gateway.syncDriveSlot(
                rawUrl = currentSettings.workerBaseUrl,
                timeoutSeconds = currentSettings.timeoutSeconds,
                slotIndex = slotIndex,
                mode = mode
            ).onSuccess { report ->
                val summary = if (report.hasMorePages) {
                    "Partial sync (${report.mode}): ${report.totalActiveIndexed} indexed, ${report.totalPagesProcessed} page(s) done — more pending"
                } else {
                    "Indexed ${report.totalActiveIndexed} files (${report.mode})"
                }
                taskTracker.completeTask(taskId, summary)
                _driveBrowserState.update { it.copy(isSyncing = false) }
                onNotice(
                    if (report.hasMorePages) {
                        "DRV-0$slotIndex partial sync: ${report.totalActiveIndexed} items indexed (${report.totalPagesProcessed} pages done). Tap Resume or wait for automatic continuation."
                    } else {
                        "DRV-0$slotIndex sync (${report.mode}): ${report.totalActiveIndexed} active items indexed."
                    }
                )
                refreshDriveSlots()
                if (_driveBrowserState.value.activeSlotIndex == slotIndex) {
                    searchActiveDriveSlot()
                }
            }.onFailure { err ->
                _driveBrowserState.update { it.copy(isSyncing = false) }
                handleDriveApiFailure(slotIndex, err, taskId)
            }
        }
    }

    private fun handleDriveApiFailure(slotIndex: Int, err: Throwable, taskId: String?) {
        val apiErr = err as? BackendApiException
        val msg = apiErr?.message ?: err.localizedMessage ?: "Drive operation failed."
        if (taskId != null) {
            taskTracker.failTask(taskId, msg)
        }
        if (apiErr?.code == "DRIVE_AUTH_EXPIRED") {
            _driveSlots.update { list ->
                list.map {
                    if (it.slotIndex == slotIndex) {
                        it.copy(
                            status = DriveSlotStatus.TokenExpired,
                            statusNote = msg
                        )
                    } else it
                }
            }
        }
        onNotice(msg)
    }

    private fun createInitialDriveSlots(): List<DriveAccountSlot> =
        (1..5).map { idx ->
            DriveAccountSlot(
                slotIndex = idx,
                slotCode = "DRV-0$idx",
                linkedEmail = null,
                displayLabel = "Drive Slot $idx",
                status = DriveSlotStatus.Unlinked,
                statusNote = "Unlinked · OAuth brokered server-side",
                accessMode = DriveAccessMode.None,
                canWrite = false
            )
        }
}
