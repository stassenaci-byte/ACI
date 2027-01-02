package com.example.ui.screens

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddLink
import androidx.compose.material.icons.outlined.CloudQueue
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Save
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.network.ComposioConnectedAccountDto
import com.example.core.model.BackendConnectionState
import com.example.core.model.DriveAccessMode
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveSlotStatus
import com.example.ui.AttachedDriveFile
import com.example.ui.AutonomousStorageUiState
import com.example.ui.GitHubKnowledgeUiState
import com.example.ui.DriveBrowserState
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

@Composable
fun StorageScreen(
    driveSlots: List<DriveAccountSlot>,
    connectionState: BackendConnectionState,
    onInitiateSlotLink: (Int) -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier,
    onInitiateSlotLinkWithMode: (Int, DriveAccessMode) -> Unit = { idx, _ -> onInitiateSlotLink(idx) },
    onDisconnectSlot: (Int) -> Unit = {},
    onRefreshSlotToken: (Int) -> Unit = {},
    onBrowseSlot: (Int) -> Unit = {},
    onSyncSlot: (Int) -> Unit = {},
    browserState: DriveBrowserState = DriveBrowserState(),
    attachedDriveFiles: List<AttachedDriveFile> = emptyList(),
    onSearchQueryChange: (String) -> Unit = {},
    onSearchSubmit: () -> Unit = {},
    onNavigateBreadcrumb: (Int) -> Unit = {},
    onOpenFolder: (DriveFileItem) -> Unit = {},
    onLoadMore: () -> Unit = {},
    onCreateFolder: (String) -> Unit = {},
    onUploadUri: (Uri) -> Unit = {},
    onDownloadAndStage: (Int, DriveFileItem, String?) -> Unit = { _, _, _ -> },
    onRenameFile: (Int, String, String) -> Unit = { _, _, _ -> },
    onDeleteFile: (Int, DriveFileItem, Boolean) -> Unit = { _, _, _ -> },
    onInspectIngestion: (Int, DriveFileItem) -> Unit = { _, _ -> },
    onDismissIngestionReport: () -> Unit = {},
    onToggleAttachToPrompt: (Int, DriveFileItem) -> Unit = { _, _ -> },
    storageManagerState: AutonomousStorageUiState = AutonomousStorageUiState(),
    onCheckStorageHealth: () -> Unit = {},
    onRunStorageMaintenance: () -> Unit = {},
    onLoadStorageAudit: () -> Unit = {},
    githubKnowledgeState: GitHubKnowledgeUiState = GitHubKnowledgeUiState(),
    onRefreshGitHubKnowledge: () -> Unit = {},
    onReadGitHubKnowledge: (String) -> Unit = {},
    onDismissOpenedGitHubDocument: () -> Unit = {},
    onSaveGitHubKnowledge: (String, String, String?) -> Unit = { _, _, _ -> },
    isOwnerAuthenticated: Boolean = true,
    composioAccounts: List<ComposioConnectedAccountDto> = emptyList(),
    isComposioLoading: Boolean = false,
    onRefreshComposioAccounts: () -> Unit = {},
    onConnectComposioDrive: () -> Unit = {},
    onDisconnectComposioDrive: (String) -> Unit = {},
    onOpenComposioDriveTools: () -> Unit = {}
) {
    val driveAccounts = remember(composioAccounts) {
        composioAccounts.filter { it.toolkitSlug.equals("googledrive", ignoreCase = true) }
    }
    val connectedDriveAccounts = remember(driveAccounts) {
        driveAccounts.filter {
            it.status.equals("connected", ignoreCase = true) || it.status.equals("active", ignoreCase = true)
        }
    }
    var disconnectComposioAccountId by remember { mutableStateOf<String?>(null) }
    var githubKnowledgePath by remember { mutableStateOf("notes/aci-knowledge.md") }
    var githubKnowledgeContent by remember { mutableStateOf("") }
    var editingSha by remember { mutableStateOf<String?>(null) }
    var editingPath by remember { mutableStateOf<String?>(null) }

    Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
        ) {
            item(key = "github_knowledge_storage") {
                val isWorkerConfigured = connectionState !is BackendConnectionState.NotConfigured
                val pillStyle = when {
                    !isWorkerConfigured -> listOf("NOT CONFIGURED", StatusWarning, StatusWarningContainer, StatusWarning)
                    !isOwnerAuthenticated -> listOf("SIGN IN REQ", StatusWarning, StatusWarningContainer, StatusWarning)
                    githubKnowledgeState.isLoading || githubKnowledgeState.isSaving || githubKnowledgeState.isReading ->
                        listOf("SYNCING", AciBlueBright, AciBlueContainer, AciBlueBright)
                    githubKnowledgeState.errorMessage != null ->
                        listOf("ERROR", StatusError, StatusErrorContainer, StatusError)
                    githubKnowledgeState.hasLoadedOnce ->
                        listOf("CONNECTED", StatusVerified, StatusVerifiedContainer, StatusVerified)
                    else ->
                        listOf("READY", StatusIdle, StatusIdleContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                }

                AciCard(elevated = true, modifier = Modifier.testTag("github_knowledge_card")) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "GitHub Knowledge Storage",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = "Private, SHA-protected markdown storage for notes and conversation backups. Local phone archive remains authoritative.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        StatusPill(
                            label = pillStyle[0] as String,
                            dotColor = pillStyle[1] as Color,
                            containerColor = pillStyle[2] as Color,
                            contentColor = pillStyle[3] as Color
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    val repoText = githubKnowledgeState.repository ?: "Configured on Worker"
                    val branchText = githubKnowledgeState.branch ?: "aci-knowledge"
                    Surface(
                        color = CharcoalSurface,
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, CharcoalHairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                text = "Repo: $repoText · Branch: $branchText",
                                style = MaterialTheme.typography.labelMedium,
                                color = AciBlueBright
                            )
                            Text(
                                text = "${githubKnowledgeState.items.size} stored item(s) · 256 KiB max per document",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (githubKnowledgeState.truncated) {
                                Text(
                                    text = "Listing truncated by repository tree limit; open specific documents by path.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = StatusWarning
                                )
                            }
                        }
                    }

                    if (githubKnowledgeState.isLoading || githubKnowledgeState.isReading || githubKnowledgeState.isSaving) {
                        Spacer(modifier = Modifier.height(8.dp))
                        LinearProgressIndicator(
                            modifier = Modifier.fillMaxWidth(),
                            color = AciBlueBright,
                            trackColor = CharcoalHairline
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedButton(
                            onClick = onRefreshGitHubKnowledge,
                            enabled = !githubKnowledgeState.isLoading,
                            modifier = Modifier
                                .weight(1f)
                                .minimumInteractiveComponentSize()
                                .testTag("github_knowledge_refresh_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Refresh,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text(if (githubKnowledgeState.isLoading) "Refreshing…" else "Refresh")
                        }
                        if (!isWorkerConfigured || !isOwnerAuthenticated) {
                            OutlinedButton(
                                onClick = onNavigateToSettings,
                                border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.6f)),
                                modifier = Modifier
                                    .weight(1f)
                                    .minimumInteractiveComponentSize()
                                    .testTag("github_knowledge_settings_button")
                            ) {
                                Text("Open Settings", color = AciBlueBright)
                            }
                        } else if (editingSha != null) {
                            OutlinedButton(
                                onClick = {
                                    editingSha = null
                                    editingPath = null
                                    githubKnowledgePath = "notes/aci-knowledge.md"
                                    githubKnowledgeContent = ""
                                },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("github_knowledge_new_button")
                            ) {
                                Text("New File")
                            }
                        }
                    }

                    githubKnowledgeState.errorMessage?.let { err ->
                        Spacer(modifier = Modifier.height(8.dp))
                        Surface(
                            color = StatusErrorContainer,
                            shape = MaterialTheme.shapes.small,
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("github_knowledge_error_banner")
                        ) {
                            Text(
                                text = err,
                                color = StatusError,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    }

                    githubKnowledgeState.lastSavedPath?.let { savedPath ->
                        Spacer(modifier = Modifier.height(8.dp))
                        val shaSuffix = githubKnowledgeState.lastSavedSha?.take(7)?.let { " (SHA $it)" } ?: ""
                        Text(
                            text = "Last saved: $savedPath$shaSuffix",
                            color = StatusVerified,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.testTag("github_knowledge_last_saved")
                        )
                    }

                    if (githubKnowledgeState.isBackingUp ||
                        githubKnowledgeState.backupErrorMessage != null ||
                        githubKnowledgeState.backupStatusMessage != null
                    ) {
                        Spacer(modifier = Modifier.height(6.dp))
                        val backupText = when {
                            githubKnowledgeState.isBackingUp -> githubKnowledgeState.backupStatusMessage ?: "Backing up conversation…"
                            githubKnowledgeState.backupErrorMessage != null -> githubKnowledgeState.backupErrorMessage
                            else -> githubKnowledgeState.backupStatusMessage ?: ""
                        }
                        Text(
                            text = "Auto-backup: $backupText",
                            color = if (githubKnowledgeState.backupErrorMessage != null) StatusWarning else MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.testTag("github_knowledge_backup_status")
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    HorizontalDivider(color = CharcoalHairline)
                    Spacer(modifier = Modifier.height(12.dp))

                    val isUpdateMode = editingSha != null && editingPath == githubKnowledgePath.trim()
                    Text(
                        text = if (isUpdateMode) {
                            "Updating ${editingPath} (expected SHA ${editingSha?.take(7)})"
                        } else {
                            "Create new document (.md, .txt, .json, .csv)"
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = if (isUpdateMode) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.testTag("github_knowledge_mode_label")
                    )
                    Spacer(modifier = Modifier.height(8.dp))

                    OutlinedTextField(
                        value = githubKnowledgePath,
                        onValueChange = { updated ->
                            githubKnowledgePath = updated
                            if (editingPath != null && updated.trim() != editingPath) {
                                editingSha = null
                                editingPath = null
                            }
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("github_knowledge_path_input"),
                        singleLine = true,
                        label = { Text("Relative file path") },
                        placeholder = { Text("notes/project-summary.md") }
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = githubKnowledgeContent,
                        onValueChange = { githubKnowledgeContent = it },
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("github_knowledge_content_input"),
                        minLines = 3,
                        maxLines = 8,
                        label = { Text("Knowledge content") },
                        placeholder = { Text("Write markdown, JSON, CSV, or plain text notes…") }
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = {
                            val expectedShaForWrite = if (editingPath == githubKnowledgePath.trim()) editingSha else null
                            onSaveGitHubKnowledge(githubKnowledgePath, githubKnowledgeContent, expectedShaForWrite)
                        },
                        enabled = !githubKnowledgeState.isSaving &&
                            githubKnowledgePath.isNotBlank() &&
                            githubKnowledgeContent.isNotBlank(),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AciBluePrimary,
                            contentColor = MaterialTheme.colorScheme.onPrimary
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .minimumInteractiveComponentSize()
                            .testTag("github_knowledge_save_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Save,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            when {
                                githubKnowledgeState.isSaving -> "Saving…"
                                isUpdateMode -> "Update document (SHA-checked)"
                                else -> "Save new document to GitHub"
                            }
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    HorizontalDivider(color = CharcoalHairline)
                    Spacer(modifier = Modifier.height(10.dp))

                    Text(
                        text = "Saved documents (${githubKnowledgeState.items.size})",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(6.dp))

                    when {
                        githubKnowledgeState.isLoading && githubKnowledgeState.items.isEmpty() -> {
                            Text(
                                text = "Loading documents from GitHub…",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        githubKnowledgeState.hasLoadedOnce &&
                            githubKnowledgeState.items.isEmpty() &&
                            githubKnowledgeState.errorMessage == null -> {
                            Text(
                                text = "No documents stored yet. Create a note above to verify end-to-end saving.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.testTag("github_knowledge_empty_state")
                            )
                        }
                        !githubKnowledgeState.hasLoadedOnce && githubKnowledgeState.items.isEmpty() -> {
                            Text(
                                text = "Tap Refresh to load documents from your private GitHub knowledge branch.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        else -> {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                githubKnowledgeState.items.forEach { item ->
                                    Surface(
                                        color = CharcoalSurface,
                                        shape = MaterialTheme.shapes.small,
                                        border = BorderStroke(1.dp, CharcoalHairline),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .minimumInteractiveComponentSize()
                                            .clip(MaterialTheme.shapes.small)
                                            .clickable(enabled = !githubKnowledgeState.isReading) {
                                                onReadGitHubKnowledge(item.path)
                                            }
                                            .testTag("github_knowledge_item_${item.path}")
                                    ) {
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(horizontal = 12.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Outlined.Description,
                                                contentDescription = null,
                                                tint = AciBlueBright,
                                                modifier = Modifier.size(18.dp)
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = item.path,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    color = MaterialTheme.colorScheme.onBackground,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                                val shaLabel = item.sha?.take(7)?.let { " · SHA $it" } ?: ""
                                                Text(
                                                    text = "${formatKnowledgeBytes(item.sizeBytes)}$shaLabel",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                            Text(
                                                text = "Open",
                                                style = MaterialTheme.typography.labelMedium,
                                                color = AciBlueBright
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            item(key = "composio_drive_storage") {
                AciCard(elevated = true, modifier = Modifier.testTag("composio_google_drive_storage")) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Google Drive · Composio",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Google Drive uses ACI's shared Composio plugin system. Composio handles authorization and account credentials; ACI does not run a separate Google OAuth flow.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        StatusPill(
                            label = if (connectedDriveAccounts.isNotEmpty()) "CONNECTED" else "NOT CONNECTED",
                            dotColor = if (connectedDriveAccounts.isNotEmpty()) StatusVerified else StatusIdle,
                            containerColor = if (connectedDriveAccounts.isNotEmpty()) StatusVerifiedContainer else StatusIdleContainer,
                            contentColor = if (connectedDriveAccounts.isNotEmpty()) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    if (driveAccounts.isEmpty()) {
                        Text(
                            text = "No Google Drive account is linked to this ACI owner yet.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        driveAccounts.forEach { account ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = account.displayLabel.ifBlank { "Google Drive account" },
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onBackground
                                    )
                                    Text(
                                        text = account.status.replace('_', ' ').uppercase(),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (account.status.equals("connected", true)) StatusVerified else StatusWarning
                                    )
                                }
                                TextButton(onClick = { disconnectComposioAccountId = account.id }) {
                                    Text("Disconnect", color = StatusError)
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = onRefreshComposioAccounts,
                            enabled = !isComposioLoading,
                            modifier = Modifier.weight(1f).minimumInteractiveComponentSize()
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.size(4.dp))
                            Text("Refresh")
                        }
                        Button(
                            onClick = onConnectComposioDrive,
                            enabled = !isComposioLoading && isOwnerAuthenticated,
                            modifier = Modifier.weight(1f).minimumInteractiveComponentSize()
                        ) {
                            Icon(Icons.Outlined.AddLink, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.size(4.dp))
                            Text(if (connectedDriveAccounts.isEmpty()) "Connect" else "Reconnect")
                        }
                    }
                    if (connectedDriveAccounts.isNotEmpty()) {
                        OutlinedButton(
                            onClick = onOpenComposioDriveTools,
                            modifier = Modifier.fillMaxWidth().minimumInteractiveComponentSize()
                        ) {
                            Icon(Icons.Outlined.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.size(4.dp))
                            Text("Open Google Drive tools")
                        }
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "Use ACI chat or the Composio tools panel to search and work with Drive files. File writes, uploads, sharing and deletion remain approval-gated.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            item(key = "autonomous_storage_manager") {
                AutonomousStorageSection(
                    connectionState = connectionState,
                    state = storageManagerState,
                    onCheckHealth = onCheckStorageHealth,
                    onRunMaintenance = onRunStorageMaintenance,
                    onLoadAudit = onLoadStorageAudit
                )
            }

            if (activeSlot != null && activeSlot.status == DriveSlotStatus.Linked) {
                item(key = "active_drive_browser") {
                    DriveBrowserSection(
                        activeSlot = activeSlot,
                        browserState = browserState,
                        attachedDriveFiles = attachedDriveFiles,
                        onSearchQueryChange = onSearchQueryChange,
                        onSearchSubmit = onSearchSubmit,
                        onNavigateBreadcrumb = onNavigateBreadcrumb,
                        onOpenFolder = onOpenFolder,
                        onLoadMore = onLoadMore,
                        onSyncSlot = onSyncSlot,
                        onCreateFolder = onCreateFolder,
                        onUploadUri = onUploadUri,
                        onDownloadAndStage = onDownloadAndStage,
                        onRenameFile = onRenameFile,
                        onDeleteFile = onDeleteFile,
                        onInspectIngestion = onInspectIngestion,
                        onDismissIngestionReport = onDismissIngestionReport,
                        onToggleAttachToPrompt = onToggleAttachToPrompt
                    )
                }
            }



            items(driveSlots, key = { it.slotIndex }) { slot ->
                DriveSlotCard(
                    slot = slot,
                    isActiveBrowser = browserState.activeSlotIndex == slot.slotIndex,
                    onLinkClick = {
                        if (connectionState is BackendConnectionState.NotConfigured) {
                            onInitiateSlotLink(slot.slotIndex)
                            brokerDialogSlot = slot.slotIndex
                        } else {
                            scopePickerSlot = slot.slotIndex
                        }
                    },
                    onBrowseClick = { onBrowseSlot(slot.slotIndex) },
                    onSyncClick = { onSyncSlot(slot.slotIndex) },
                    onRefreshClick = { onRefreshSlotToken(slot.slotIndex) },
                    onDisconnectClick = { disconnectConfirmSlot = slot }
                )
            }
        }
    }

    if (brokerDialogSlot != null) {
        AlertDialog(
            onDismissRequest = { brokerDialogSlot = null },
            containerColor = CharcoalElevated,
            titleContentColor = MaterialTheme.colorScheme.onBackground,
            textContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
            title = {
                Text("Google Drive OAuth Broker Required")
            },
            text = {
                Text(
                    "To keep OAuth client secrets and Drive refresh tokens off this device, linking Slot 0${brokerDialogSlot} calls POST /v1/drive/slots/${brokerDialogSlot}/oauth/start on your Cloudflare Worker.\n\nConfigure your Worker HTTPS URL in Settings first."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        brokerDialogSlot = null
                        onNavigateToSettings()
                    },
                    modifier = Modifier.testTag("dialog_go_settings")
                ) {
                    Text("Open Settings", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { brokerDialogSlot = null }) {
                    Text("Dismiss", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        )
    }

    if (scopePickerSlot != null) {
        val targetSlot = scopePickerSlot!!
        AlertDialog(
            onDismissRequest = { scopePickerSlot = null },
            containerColor = CharcoalElevated,
            title = { Text("Authorize Drive Slot 0$targetSlot") },
            text = {
                Text(
                    "Choose OAuth permission level for Slot 0$targetSlot:\n\n" +
                        "• Read-Only: Browse, search, download, sync, and ground Gemini chats safely.\n" +
                        "• Read & Write: Also allows creating folders, uploading files, renaming, and confirmed deletion."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        scopePickerSlot = null
                        onInitiateSlotLinkWithMode(targetSlot, DriveAccessMode.ReadWrite)
                    },
                    modifier = Modifier.testTag("dialog_oauth_readwrite")
                ) {
                    Text("Read & Write", color = AciBlueBright)
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { scopePickerSlot = null }) {
                        Text("Cancel", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    TextButton(
                        onClick = {
                            scopePickerSlot = null
                            onInitiateSlotLinkWithMode(targetSlot, DriveAccessMode.ReadOnly)
                        },
                        modifier = Modifier.testTag("dialog_oauth_readonly")
                    ) {
                        Text("Read-Only", color = StatusVerified)
                    }
                }
            }
        )
    }

    disconnectConfirmSlot?.let { target ->
        AlertDialog(
            onDismissRequest = { disconnectConfirmSlot = null },
            containerColor = CharcoalElevated,
            title = { Text("Disconnect ${target.slotCode}?") },
            text = {
                Text(
                    "Remove the Google Drive connection for ${target.linkedEmail ?: target.displayLabel ?: "Slot ${target.slotIndex}"}. Stored OAuth tokens will be revoked and deleted from the backend. Your files in Google Drive are never deleted."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        disconnectConfirmSlot = null
                        onDisconnectSlot(target.slotIndex)
                    },
                    modifier = Modifier.testTag("dialog_confirm_disconnect_drive")
                ) {
                    Text("Disconnect", color = StatusError)
                }
            },
            dismissButton = {
                TextButton(onClick = { disconnectConfirmSlot = null }) {
                    Text("Cancel", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        )
    }

    githubKnowledgeState.openedDocument?.let { doc ->
        AlertDialog(
            onDismissRequest = onDismissOpenedGitHubDocument,
            containerColor = CharcoalElevated,
            modifier = Modifier.testTag("github_knowledge_reader_dialog"),
            title = {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = doc.path,
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = "${formatKnowledgeBytes(doc.sizeBytes)} · SHA ${doc.sha.take(7)}" +
                            (doc.branch?.let { " · $it" } ?: ""),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            },
            text = {
                Surface(
                    color = CharcoalSurface,
                    shape = MaterialTheme.shapes.small,
                    border = BorderStroke(1.dp, CharcoalHairline),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 120.dp, max = 380.dp)
                ) {
                    Column(
                        modifier = Modifier
                            .padding(12.dp)
                            .verticalScroll(rememberScrollState())
                    ) {
                        Text(
                            text = doc.content,
                            style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.testTag("github_knowledge_reader_content")
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        githubKnowledgePath = doc.path
                        githubKnowledgeContent = doc.content
                        editingSha = doc.sha
                        editingPath = doc.path
                        onDismissOpenedGitHubDocument()
                    },
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("github_knowledge_edit_button")
                ) {
                    Text("Edit & Update", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(
                    onClick = onDismissOpenedGitHubDocument,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("github_knowledge_close_reader_button")
                ) {
                    Text("Close", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        )
    }
}

private fun formatKnowledgeBytes(bytes: Long): String = when {
    bytes >= 1024L -> String.format("%.1f KiB", bytes / 1024.0)
    else -> "$bytes B"
}

private data class DriveSlotBadgeStyle(
    val label: String,
    val dotColor: Color,
    val containerColor: Color,
    val textColor: Color
)

@Composable
private fun DriveSlotCard(
    slot: DriveAccountSlot,
    isActiveBrowser: Boolean,
    onLinkClick: () -> Unit,
    onBrowseClick: () -> Unit,
    onSyncClick: () -> Unit,
    onRefreshClick: () -> Unit,
    onDisconnectClick: () -> Unit
) {
    val badgeStyle = when (slot.status) {
        DriveSlotStatus.Unlinked -> DriveSlotBadgeStyle(
            "UNLINKED",
            StatusIdle,
            StatusIdleContainer,
            MaterialTheme.colorScheme.onSurfaceVariant
        )
        DriveSlotStatus.WorkerBrokerRequired -> DriveSlotBadgeStyle(
            "BROKER REQ",
            StatusWarning,
            StatusWarningContainer,
            StatusWarning
        )
        DriveSlotStatus.Linked -> DriveSlotBadgeStyle(
            if (slot.canWrite) "LINKED · R/W" else "LINKED · RO",
            StatusVerified,
            StatusVerifiedContainer,
            StatusVerified
        )
        DriveSlotStatus.TokenExpired -> DriveSlotBadgeStyle(
            "RECONNECT REQ",
            StatusWarning,
            StatusWarningContainer,
            StatusWarning
        )
        DriveSlotStatus.Error -> DriveSlotBadgeStyle(
            "ERROR",
            StatusError,
            StatusErrorContainer,
            StatusError
        )
    }

    AciCard(elevated = isActiveBrowser) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(AciBlueContainer),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Outlined.CloudQueue,
                    contentDescription = null,
                    tint = AciBlueBright,
                    modifier = Modifier.size(20.dp)
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = slot.slotCode,
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBlueBright
                    )
                    Text(
                        text = slot.linkedEmail ?: (slot.displayLabel ?: "Drive Slot ${slot.slotIndex}"),
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                }
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = slot.statusNote,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(modifier = Modifier.height(6.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                ) {
                    StatusPill(
                        label = badgeStyle.label,
                        dotColor = badgeStyle.dotColor,
                        containerColor = badgeStyle.containerColor,
                        contentColor = badgeStyle.textColor
                    )
                    if (slot.indexedFileCount > 0) {
                        StatusPill(
                            label = "${slot.indexedFileCount} INDEXED",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                    }
                    when (slot.tokenHealth?.lowercase()) {
                        "temporary_error" -> StatusPill(
                            label = "TEMP ERROR",
                            dotColor = StatusWarning,
                            containerColor = StatusWarningContainer,
                            contentColor = StatusWarning
                        )
                        "configuration_error" -> StatusPill(
                            label = "CONFIG ERROR",
                            dotColor = StatusError,
                            containerColor = StatusErrorContainer,
                            contentColor = StatusError
                        )
                        "expiring_soon" -> StatusPill(
                            label = "EXPIRING SOON",
                            dotColor = StatusWarning,
                            containerColor = StatusWarningContainer,
                            contentColor = StatusWarning
                        )
                        else -> Unit
                    }
                    if (slot.syncHasMorePages) {
                        StatusPill(
                            label = "PARTIAL · ${slot.syncPagesProcessed}P",
                            dotColor = StatusWarning,
                            containerColor = StatusWarningContainer,
                            contentColor = StatusWarning
                        )
                    }
                }
                if (slot.lastRefreshedAtMillis != null || slot.lastSyncedAtMillis != null) {
                    Spacer(modifier = Modifier.height(4.dp))
                    val parts = buildList {
                        slot.lastRefreshedAtMillis?.let { add("Refreshed ${formatRelativeDriveTime(it)}") }
                        slot.lastSyncedAtMillis?.let { add("Synced ${formatRelativeDriveTime(it)}") }
                    }
                    Text(
                        text = parts.joinToString(" · "),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                val errorNote = slot.lastRefreshError ?: slot.syncLastError
                if (!errorNote.isNullOrBlank() && slot.status != DriveSlotStatus.Unlinked) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Surface(
                        color = StatusWarningContainer,
                        shape = MaterialTheme.shapes.small,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = errorNote,
                            style = MaterialTheme.typography.labelSmall,
                            color = StatusWarning,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            OutlinedButton(
                onClick = onLinkClick,
                border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.5f)),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = AciBlueBright),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("drive_slot_link_${slot.slotIndex}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.AddLink,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(4.dp))
                Text(
                    when (slot.status) {
                        DriveSlotStatus.Linked -> "Scope"
                        DriveSlotStatus.TokenExpired -> "Reconnect"
                        else -> "Link"
                    }
                )
            }
        }

        if (slot.status == DriveSlotStatus.Linked || slot.status == DriveSlotStatus.TokenExpired) {
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (slot.status == DriveSlotStatus.Linked) {
                    OutlinedButton(
                        onClick = onBrowseClick,
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                            .testTag("drive_slot_browse_${slot.slotIndex}")
                    ) {
                        Icon(Icons.Outlined.FolderOpen, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.size(4.dp))
                        Text(if (isActiveBrowser) "Reload" else "Browse")
                    }
                    OutlinedButton(
                        onClick = onSyncClick,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("drive_slot_sync_${slot.slotIndex}")
                    ) {
                        Icon(Icons.Outlined.Refresh, contentDescription = "Sync slot ${slot.slotIndex}", modifier = Modifier.size(15.dp))
                        if (slot.syncHasMorePages) {
                            Spacer(modifier = Modifier.size(4.dp))
                            Text("Resume")
                        }
                    }
                } else {
                    OutlinedButton(
                        onClick = onRefreshClick,
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                    ) {
                        Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.size(4.dp))
                        Text("Retry Refresh")
                    }
                }

                OutlinedButton(
                    onClick = onDisconnectClick,
                    border = BorderStroke(1.dp, StatusError.copy(alpha = 0.4f)),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = StatusError),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("drive_slot_disconnect_${slot.slotIndex}")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.LinkOff,
                        contentDescription = "Disconnect slot ${slot.slotIndex}",
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
    }
}

private fun formatRelativeDriveTime(timestampMs: Long): String {
    val deltaMs = (System.currentTimeMillis() - timestampMs).coerceAtLeast(0L)
    val mins = deltaMs / 60_000L
    val hours = mins / 60L
    val days = hours / 24L
    return when {
        mins < 1L -> "just now"
        mins < 60L -> "${mins}m ago"
        hours < 24L -> "${hours}h ago"
        else -> "${days}d ago"
    }
}
