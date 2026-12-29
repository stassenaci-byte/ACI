package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.VideoFile
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.data.LocalFileRepository
import com.example.core.model.DriveFileItem
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairlineSubtle
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer

@Composable
fun DriveFileRow(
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
