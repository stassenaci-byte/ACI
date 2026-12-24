package com.example.ui.screens

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddLink
import androidx.compose.material.icons.outlined.CloudQueue
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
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
import androidx.compose.ui.unit.dp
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
    onSaveGitHubKnowledge: (String, String) -> Unit = { _, _ -> }
) {
    val linkedCount = remember(driveSlots) {
        driveSlots.count { it.status == DriveSlotStatus.Linked }
    }
    var brokerDialogSlot by remember { mutableStateOf<Int?>(null) }
    var scopePickerSlot by remember { mutableStateOf<Int?>(null) }
    var githubKnowledgePath by remember { mutableStateOf("notes/aci-knowledge.md") }
    var githubKnowledgeContent by remember { mutableStateOf("") }

    val activeSlot = remember(driveSlots, browserState.activeSlotIndex) {
        driveSlots.firstOrNull { it.slotIndex == browserState.activeSlotIndex }
    }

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
            item(key = "storage_overview") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Connected Drive Storage",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Multi-account architecture supporting five independent Google Drive pools.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        StatusPill(
                            label = "$linkedCount / 5 LINKED",
                            dotColor = if (linkedCount > 0) StatusVerified else StatusIdle,
                            containerColor = if (linkedCount > 0) StatusVerifiedContainer else StatusIdleContainer,
                            contentColor = if (linkedCount > 0) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    Surface(
                        color = CharcoalSurface,
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, CharcoalHairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Lock,
                                contentDescription = null,
                                tint = AciBlueBright,
                                modifier = Modifier.size(18.dp)
                            )
                            Text(
                                text = "Zero-secret mobile posture: OAuth 2.0 client secrets and refresh tokens are encrypted and refreshed exclusively by your Cloudflare Worker backend.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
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


            item(key = "github_knowledge_storage") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("GitHub Knowledge Storage", style = MaterialTheme.typography.titleLarge)
                            Text(
                                "Private, versioned storage for compact notes, summaries and project knowledge.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        OutlinedButton(
                            onClick = onRefreshGitHubKnowledge,
                            enabled = !githubKnowledgeState.isLoading
                        ) {
                            Text(if (githubKnowledgeState.isLoading) "Loading…" else "Refresh")
                        }
                    }
                    Text(
                        "${githubKnowledgeState.items.size} stored item(s) · 256 KiB maximum per text document",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    OutlinedTextField(
                        value = githubKnowledgePath,
                        onValueChange = { githubKnowledgePath = it },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text("File path") }
                    )
                    OutlinedTextField(
                        value = githubKnowledgeContent,
                        onValueChange = { githubKnowledgeContent = it },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 3,
                        label = { Text("Knowledge to save") }
                    )
                    OutlinedButton(
                        onClick = {
                            onSaveGitHubKnowledge(githubKnowledgePath, githubKnowledgeContent)
                        },
                        enabled = !githubKnowledgeState.isSaving && githubKnowledgePath.isNotBlank() && githubKnowledgeContent.isNotBlank(),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(if (githubKnowledgeState.isSaving) "Saving…" else "Save to private GitHub repository")
                    }
                    githubKnowledgeState.errorMessage?.let {
                        Text(it, color = StatusError, style = MaterialTheme.typography.bodySmall)
                    }
                    githubKnowledgeState.lastSavedPath?.let {
                        Text("Last saved: $it", color = StatusVerified, style = MaterialTheme.typography.bodySmall)
                    }
                    githubKnowledgeState.items.take(8).forEach { item ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(item.path, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                            Text("${item.sizeBytes} B", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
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
                    onDisconnectClick = { onDisconnectSlot(slot.slotIndex) }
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
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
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
