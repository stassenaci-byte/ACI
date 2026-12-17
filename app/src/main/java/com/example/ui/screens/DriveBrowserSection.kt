package com.example.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material.icons.outlined.VideoFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.data.LocalFileRepository
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveIngestionReport
import com.example.ui.AttachedDriveFile
import com.example.ui.DriveBrowserState
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalHairlineSubtle
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

@Composable
fun DriveBrowserSection(
    activeSlot: DriveAccountSlot,
    browserState: DriveBrowserState,
    attachedDriveFiles: List<AttachedDriveFile>,
    onSearchQueryChange: (String) -> Unit,
    onSearchSubmit: () -> Unit,
    onNavigateBreadcrumb: (Int) -> Unit,
    onOpenFolder: (DriveFileItem) -> Unit,
    onLoadMore: () -> Unit,
    onSyncSlot: (Int) -> Unit,
    onCreateFolder: (String) -> Unit,
    onUploadUri: (Uri) -> Unit,
    onDownloadAndStage: (Int, DriveFileItem, String?) -> Unit,
    onRenameFile: (Int, String, String) -> Unit,
    onDeleteFile: (Int, DriveFileItem, Boolean) -> Unit,
    onInspectIngestion: (Int, DriveFileItem) -> Unit,
    onDismissIngestionReport: () -> Unit,
    onToggleAttachToPrompt: (Int, DriveFileItem) -> Unit
) {
    var showNewFolderDialog by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<DriveFileItem?>(null) }
    var deleteTarget by remember { mutableStateOf<DriveFileItem?>(null) }

    val uploadPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            onUploadUri(uri)
        }
    }

    AciCard(elevated = true) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "${activeSlot.slotCode} · Drive Explorer",
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground
                )
                val emailText = browserState.accountInfo?.emailAddress ?: activeSlot.linkedEmail ?: "Linked account"
                val quotaText = browserState.accountInfo?.let { info ->
                    val used = info.usageInDriveBytes ?: info.usageBytes
                    val limit = info.limitBytes
                    if (used != null && limit != null && limit > 0) {
                        "${LocalFileRepository.formatBytes(used)} / ${LocalFileRepository.formatBytes(limit)}"
                    } else null
                }
                Text(
                    text = if (quotaText != null) "$emailText · $quotaText" else emailText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            OutlinedButton(
                onClick = { onSyncSlot(activeSlot.slotIndex) },
                enabled = !browserState.isSyncing,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("drive_sync_button")
            ) {
                if (browserState.isSyncing) {
                    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Outlined.Sync, contentDescription = null, modifier = Modifier.size(16.dp))
                }
                Spacer(modifier = Modifier.size(4.dp))
                Text("Sync")
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Breadcrumbs
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            browserState.breadcrumbs.forEachIndexed { index, crumb ->
                Surface(
                    color = if (index == browserState.breadcrumbs.lastIndex) AciBlueContainer else CharcoalSurface,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .clickable { onNavigateBreadcrumb(index) }
                ) {
                    Text(
                        text = crumb.name,
                        style = MaterialTheme.typography.labelMedium,
                        color = if (index == browserState.breadcrumbs.lastIndex) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Search + Write actions
        OutlinedTextField(
            value = browserState.searchQuery,
            onValueChange = onSearchQueryChange,
            placeholder = { Text("Search files in ${activeSlot.slotCode}...") },
            singleLine = true,
            leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
            trailingIcon = {
                TextButton(
                    onClick = onSearchSubmit,
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) {
                    Text("Go", color = AciBlueBright)
                }
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearchSubmit() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = CharcoalSurface,
                unfocusedContainerColor = CharcoalSurface,
                focusedBorderColor = AciBluePrimary,
                unfocusedBorderColor = CharcoalHairline
            ),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("drive_search_input")
        )

        if (activeSlot.canWrite) {
            Spacer(modifier = Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = { showNewFolderDialog = true },
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("drive_new_folder_button")
                ) {
                    Icon(Icons.Outlined.CreateNewFolder, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("New Folder")
                }
                Button(
                    onClick = { uploadPicker.launch(arrayOf("*/*")) },
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("drive_upload_button")
                ) {
                    Icon(Icons.Outlined.UploadFile, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Upload File")
                }
            }
        }

        if (browserState.errorMessage != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = browserState.errorMessage,
                style = MaterialTheme.typography.bodySmall,
                color = StatusError
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        if (browserState.isLoading && browserState.files.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 20.dp),
                contentAlignment = Alignment.Center
            ) {
                CircularProgressIndicator(color = AciBlueBright)
            }
        } else if (browserState.files.isEmpty()) {
            Text(
                text = "No files found in this folder.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(vertical = 12.dp)
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                browserState.files.forEach { file ->
                    val isAttached = attachedDriveFiles.any {
                        it.slotIndex == activeSlot.slotIndex && it.file.id == file.id
                    }
                    DriveFileRow(
                        file = file,
                        canWriteSlot = activeSlot.canWrite,
                        isAttachedToPrompt = isAttached,
                        onRowClick = {
                            if (file.isFolder) {
                                onOpenFolder(file)
                            } else {
                                onInspectIngestion(activeSlot.slotIndex, file)
                            }
                        },
                        onDownloadAndStage = { exportMime ->
                            onDownloadAndStage(activeSlot.slotIndex, file, exportMime)
                        },
                        onInspect = { onInspectIngestion(activeSlot.slotIndex, file) },
                        onToggleAttach = { onToggleAttachToPrompt(activeSlot.slotIndex, file) },
                        onRenameRequest = { renameTarget = file },
                        onDeleteRequest = { deleteTarget = file }
                    )
                }
            }

            if (browserState.nextPageToken != null) {
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedButton(
                    onClick = onLoadMore,
                    enabled = !browserState.isLoading,
                    modifier = Modifier
                        .fillMaxWidth()
                        .minimumInteractiveComponentSize()
                ) {
                    Text(if (browserState.isLoading) "Loading..." else "Load more files")
                }
            }
        }
    }

    if (showNewFolderDialog) {
        var folderName by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showNewFolderDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("New Drive Folder") },
            text = {
                OutlinedTextField(
                    value = folderName,
                    onValueChange = { folderName = it },
                    label = { Text("Folder name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (folderName.isNotBlank()) {
                            onCreateFolder(folderName.trim())
                            showNewFolderDialog = false
                        }
                    }
                ) {
                    Text("Create", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showNewFolderDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    renameTarget?.let { target ->
        var updatedName by remember(target.id) { mutableStateOf(target.name) }
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            containerColor = CharcoalElevated,
            title = { Text("Rename Drive Item") },
            text = {
                OutlinedTextField(
                    value = updatedName,
                    onValueChange = { updatedName = it },
                    label = { Text("New name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (updatedName.isNotBlank()) {
                            onRenameFile(activeSlot.slotIndex, target.id, updatedName.trim())
                            renameTarget = null
                        }
                    }
                ) {
                    Text("Save", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { renameTarget = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    deleteTarget?.let { target ->
        var permanentDelete by remember(target.id) { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            containerColor = CharcoalElevated,
            title = { Text("Confirm Drive Deletion") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Confirm deleting \"${target.name}\" from ${activeSlot.slotCode}?")
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clickable { permanentDelete = !permanentDelete }
                    ) {
                        androidx.compose.material3.Checkbox(
                            checked = permanentDelete,
                            onCheckedChange = { permanentDelete = it }
                        )
                        Text("Permanently delete (skip Trash)")
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onDeleteFile(activeSlot.slotIndex, target, permanentDelete)
                        deleteTarget = null
                    }
                ) {
                    Text("Delete", color = StatusError)
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteTarget = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    browserState.lastIngestionReport?.let { report ->
        IngestionReportDialog(
            report = report,
            onDismiss = onDismissIngestionReport
        )
    }
}

@Composable
private fun DriveFileRow(
    file: DriveFileItem,
    canWriteSlot: Boolean,
    isAttachedToPrompt: Boolean,
    onRowClick: () -> Unit,
    onDownloadAndStage: (String?) -> Unit,
    onInspect: () -> Unit,
    onToggleAttach: () -> Unit,
    onRenameRequest: () -> Unit,
    onDeleteRequest: () -> Unit
) {
    var menuExpanded by remember { mutableStateOf(false) }

    val icon = when {
        file.isFolder -> Icons.Outlined.Folder
        file.contentCategory == "image" -> Icons.Outlined.Image
        file.contentCategory == "audio" -> Icons.Outlined.AudioFile
        file.contentCategory == "video" -> Icons.Outlined.VideoFile
        file.contentCategory == "zip_archive" || file.contentCategory == "app_package" -> Icons.Outlined.Archive
        file.contentCategory == "source_code" -> Icons.Outlined.Code
        file.contentCategory == "text_markdown" || file.contentCategory == "pdf_office" -> Icons.Outlined.Description
        else -> Icons.Outlined.InsertDriveFile
    }

    Surface(
        color = CharcoalSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(
            1.dp,
            if (isAttachedToPrompt) AciBluePrimary else CharcoalHairlineSubtle
        ),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onRowClick)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (file.isFolder) AciBlueContainer else CharcoalElevated),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = if (file.isFolder) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = file.name,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                val sizeLabel = if (file.isFolder) {
                    "Folder"
                } else if (file.isGoogleWorkspaceDoc) {
                    "Workspace Doc"
                } else {
                    LocalFileRepository.formatBytes(file.sizeBytes)
                }
                Text(
                    text = "$sizeLabel · ${file.contentCategory.replace('_', ' ')}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (isAttachedToPrompt) {
                    Spacer(modifier = Modifier.height(4.dp))
                    StatusPill(
                        label = "ATTACHED TO GEMINI",
                        dotColor = StatusVerified,
                        containerColor = StatusVerifiedContainer,
                        contentColor = StatusVerified
                    )
                }
            }

            if (!file.isFolder) {
                Box {
                    IconButton(
                        onClick = { menuExpanded = true },
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.MoreVert,
                            contentDescription = "File actions for ${file.name}",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    DropdownMenu(
                        expanded = menuExpanded,
                        onDismissRequest = { menuExpanded = false },
                        containerColor = CharcoalElevated
                    ) {
                        DropdownMenuItem(
                            text = { Text(if (isAttachedToPrompt) "Detach from Gemini" else "Attach to Gemini") },
                            leadingIcon = { Icon(Icons.Outlined.AutoAwesome, contentDescription = null) },
                            onClick = {
                                menuExpanded = false
                                onToggleAttach()
                            }
                        )
                        DropdownMenuItem(
                            text = { Text("Inspect Content & Status") },
                            leadingIcon = { Icon(Icons.Outlined.Description, contentDescription = null) },
                            onClick = {
                                menuExpanded = false
                                onInspect()
                            }
                        )
                        DropdownMenuItem(
                            text = { Text(if (file.isGoogleWorkspaceDoc) "Export & Stage Locally" else "Download & Stage Locally") },
                            leadingIcon = { Icon(Icons.Outlined.Download, contentDescription = null) },
                            onClick = {
                                menuExpanded = false
                                onDownloadAndStage(file.exportFormats.firstOrNull())
                            }
                        )
                        if (canWriteSlot) {
                            DropdownMenuItem(
                                text = { Text("Rename") },
                                leadingIcon = { Icon(Icons.Outlined.DriveFileRenameOutline, contentDescription = null) },
                                onClick = {
                                    menuExpanded = false
                                    onRenameRequest()
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Delete", color = StatusError) },
                                leadingIcon = { Icon(Icons.Outlined.DeleteOutline, contentDescription = null, tint = StatusError) },
                                onClick = {
                                    menuExpanded = false
                                    onDeleteRequest()
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun IngestionReportDialog(
    report: DriveIngestionReport,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = CharcoalElevated,
        title = { Text(report.fileName, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Category: ${report.contentCategory} · Size: ${LocalFileRepository.formatBytes(report.sizeBytes)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                StatusPill(
                    label = "${report.extractionStatus.uppercase()} · ${report.intelligenceStatus.uppercase()}",
                    dotColor = StatusVerified,
                    containerColor = StatusVerifiedContainer,
                    contentColor = StatusVerified
                )
                if (report.archiveEntryCount > 0) {
                    Text(
                        text = "Archive entries inspected: ${report.archiveEntryCount}",
                        style = MaterialTheme.typography.bodySmall,
                        color = AciBlueBright
                    )
                }
                report.limitationsNote?.let { note ->
                    Surface(
                        color = StatusWarningContainer,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = note,
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusWarning,
                            modifier = Modifier.padding(8.dp)
                        )
                    }
                }
                report.textExcerpt?.let { excerpt ->
                    Surface(
                        color = CharcoalSurface,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = excerpt,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onBackground,
                            maxLines = 10,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = AciBlueBright)
            }
        }
    )
}
