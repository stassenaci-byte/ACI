package com.example.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.CloudQueue
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.data.LocalFileRepository
import com.example.core.model.BackendConnectionState
import com.example.core.model.FileSyncState
import com.example.core.model.RemoteFileItem
import com.example.core.model.StagedFile
import com.example.ui.MovieAnalysisUiState
import com.example.ui.YouTubeImportUiState
import com.example.ui.components.YouTubeSourceCard
import org.json.JSONObject
import com.example.ui.RemoteFilesUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun FilesScreen(
    stagedFiles: List<StagedFile>,
    attachedFileIds: Set<String>,
    connectionState: BackendConnectionState,
    onStageUris: (List<Uri>) -> Unit,
    onToggleAttachToPrompt: (String) -> Unit,
    onRemoveFile: (String) -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier,
    remoteFilesState: RemoteFilesUiState = RemoteFilesUiState(),
    onUploadToR2: (StagedFile) -> Unit = {},
    onRefreshRemoteFiles: () -> Unit = {},
    onDownloadRemoteFile: (RemoteFileItem) -> Unit = {},
    onDeleteRemoteFile: (RemoteFileItem) -> Unit = {},
    movieAnalysisState: MovieAnalysisUiState = MovieAnalysisUiState(),
    onAnalyseMovie: (Uri) -> Unit = {},
    youtubeImportState: YouTubeImportUiState = YouTubeImportUiState(),
    onImportYouTubeCaptions: (String, String) -> Unit = { _, _ -> }
) {
    val documentLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) onStageUris(uris)
    }

    val mediaLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia()
    ) { uris ->
        if (uris.isNotEmpty()) onStageUris(uris)
    }

    val movieLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri -> uri?.let(onAnalyseMovie) }

    val totalSize = remember(stagedFiles) {
        stagedFiles.filter { it.sizeBytes > 0 }.sumOf { it.sizeBytes }
    }
    val isConnected = connectionState is BackendConnectionState.Connected
    var pendingDeleteRemoteFile by remember { mutableStateOf<RemoteFileItem?>(null) }

    Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
        ) {
            item(key = "files_upload_entry") {
                AciCard(elevated = true) {
                    Text(
                        text = "File Upload & Staging Library",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "Stage documents or media directly from your device using zero-permission Android system pickers. Upload staged files to Cloudflare R2 via signed presigned transfers without deleting local copies on failures.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(14.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(
                            onClick = { documentLauncher.launch(arrayOf("*/*")) },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = AciBluePrimary,
                                contentColor = MaterialTheme.colorScheme.onPrimary
                            ),
                            modifier = Modifier
                                .weight(1f)
                                .minimumInteractiveComponentSize()
                                .testTag("files_stage_documents_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Description,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Documents")
                        }

                        OutlinedButton(
                            onClick = {
                                mediaLauncher.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                                )
                            },
                            border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.5f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = AciBlueBright),
                            modifier = Modifier
                                .weight(1f)
                                .minimumInteractiveComponentSize()
                                .testTag("files_stage_media_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.PhotoLibrary,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Media")
                        }
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    OutlinedButton(
                        onClick = { movieLauncher.launch(arrayOf("video/*")) },
                        enabled = !movieAnalysisState.isRunning,
                        modifier = Modifier.fillMaxWidth().minimumInteractiveComponentSize().testTag("files_analyse_movie_button")
                    ) {
                        if (movieAnalysisState.isRunning) {
                            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                            Spacer(modifier = Modifier.size(8.dp))
                            Text("Analysing movie…")
                        } else {
                            Text("Analyse a movie")
                        }
                    }
                }
            }

            item(key = "movie_analysis_result") {
                val report = movieAnalysisState.result
                if (movieAnalysisState.errorMessage != null || report != null) {
                    AciCard(elevated = true) {
                        Text(
                            text = if (report != null) "Movie understanding: ${report.title}" else "Movie analysis failed",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        if (report != null) {
                            Text(
                                text = "${report.sampledFrameCount} frames sampled · ${report.durationMs / 1000}s duration · visual analysis only",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            val formatted = remember(report.reportJson) {
                                runCatching { JSONObject(report.reportJson).toString(2) }.getOrDefault(report.reportJson)
                            }
                            Text(text = formatted, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface)
                        } else {
                            Text(movieAnalysisState.errorMessage.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = StatusError)
                        }
                    }
                }
            }

            item(key = "youtube_caption_import") {
                YouTubeSourceCard(
                    resultText = youtubeImportState.message ?: youtubeImportState.errorMessage,
                    isLoading = youtubeImportState.isLoading,
                    onResolve = onImportYouTubeCaptions
                )
            }

            item(key = "r2_sync_status") {
                val r2Bound = (connectionState as? BackendConnectionState.Connected)?.r2Ready
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = MaterialTheme.shapes.medium,
                    border = BorderStroke(1.dp, CharcoalHairline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "CLOUDFLARE R2 OBJECT PIPELINE",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = when {
                                    isConnected && r2Bound == true ->
                                        "Worker + R2 buckets bound · ${remoteFilesState.items.size} remote file(s) synced"
                                    isConnected ->
                                        "Worker connected · R2 is unavailable/unbound on this Worker. Local staging and Google Drive remain available; remote R2 upload/download requires R2 bindings."
                                    else ->
                                        "Not connected · ${stagedFiles.size} file(s) staged locally (${LocalFileRepository.formatBytes(totalSize)})"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        StatusPill(
                            label = when {
                                isConnected && r2Bound == true -> "R2 BOUND"
                                isConnected -> "WORKER READY"
                                else -> "LOCAL ONLY"
                            },
                            dotColor = if (isConnected && r2Bound == true) StatusVerified else if (isConnected) StatusWarning else StatusIdle,
                            containerColor = if (isConnected && r2Bound == true) StatusVerifiedContainer else if (isConnected) StatusWarningContainer else StatusIdleContainer,
                            contentColor = if (isConnected && r2Bound == true) StatusVerified else if (isConnected) StatusWarning else MaterialTheme.colorScheme.onSurfaceVariant,
                            onClick = if (!isConnected) onNavigateToSettings else null
                        )
                    }
                }
            }

            if (stagedFiles.isEmpty()) {
                item(key = "files_empty") {
                    HonestStateCard(
                        icon = Icons.Outlined.FolderOpen,
                        title = "No Staged Files Yet",
                        body = "Select documents or media above to inspect real file metadata and stage them in your local ACI library.",
                        badgeLabel = "EMPTY LIBRARY"
                    )
                }
            } else {
                item(key = "files_list_header") {
                    Text(
                        text = "STAGED LIBRARY · ${stagedFiles.size} ITEM(S)",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                items(stagedFiles, key = { it.id }) { file ->
                    StagedFileRow(
                        file = file,
                        isAttached = file.id in attachedFileIds,
                        isBackendReady = isConnected,
                        isUploading = file.id in remoteFilesState.uploadingStagedIds,
                        onUploadToR2 = { onUploadToR2(file) },
                        onToggleAttach = { onToggleAttachToPrompt(file.id) },
                        onRemove = { onRemoveFile(file.id) }
                    )
                }
            }

            item(key = "remote_files_header") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "CLOUDFLARE R2 FILES · ${remoteFilesState.items.size} ITEM(S)",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    IconButton(
                        onClick = onRefreshRemoteFiles,
                        modifier = Modifier
                            .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                            .minimumInteractiveComponentSize()
                            .testTag("remote_files_refresh_button")
                    ) {
                        if (remoteFilesState.isLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = AciBlueBright
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Outlined.Refresh,
                                contentDescription = stringResource(R.string.cd_refresh_status),
                                tint = AciBlueBright
                            )
                        }
                    }
                }
            }

            if (remoteFilesState.errorMessage != null) {
                item(key = "remote_files_error") {
                    Surface(
                        color = StatusErrorContainer,
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, StatusError.copy(alpha = 0.4f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = remoteFilesState.errorMessage,
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusError,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }

            if (remoteFilesState.items.isEmpty()) {
                item(key = "remote_files_empty") {
                    HonestStateCard(
                        icon = Icons.Outlined.CloudQueue,
                        title = if (isConnected) "No Remote R2 Files Loaded" else "Connect Worker for R2 Sync",
                        body = if (isConnected) {
                            "Tap Refresh above to load owner-scoped files stored in Cloudflare R2, or upload any staged file directly."
                        } else {
                            "Connect and authenticate with your Cloudflare Worker in Settings to list, upload, and download R2 objects."
                        },
                        badgeLabel = if (isConnected) "R2 LIBRARY" else "OFFLINE",
                        actionLabel = if (isConnected) "Refresh R2" else "Open Settings",
                        onActionClick = if (isConnected) onRefreshRemoteFiles else onNavigateToSettings,
                        actionTestTag = if (isConnected) "remote_files_empty_refresh" else "remote_files_open_settings"
                    )
                }
            } else {
                items(remoteFilesState.items, key = { it.id }) { remote ->
                    RemoteR2FileRow(
                        file = remote,
                        onDownload = { onDownloadRemoteFile(remote) },
                        onRequestDelete = { pendingDeleteRemoteFile = remote }
                    )
                }
            }
        }
    }

    pendingDeleteRemoteFile?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingDeleteRemoteFile = null },
            containerColor = CharcoalElevated,
            title = { Text("Delete Remote R2 File?") },
            text = {
                Text(
                    "Permanently delete \"${target.originalFilename}\" from bucket ${target.r2Bucket} and remove its D1 metadata record? Local staged copies on this device will not be removed."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingDeleteRemoteFile = null
                        onDeleteRemoteFile(target)
                    },
                    modifier = Modifier.testTag("confirm_delete_remote_file")
                ) {
                    Text("Delete", color = StatusError)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteRemoteFile = null }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun StagedFileRow(
    file: StagedFile,
    isAttached: Boolean,
    isBackendReady: Boolean,
    isUploading: Boolean,
    onUploadToR2: () -> Unit,
    onToggleAttach: () -> Unit,
    onRemove: () -> Unit
) {
    val dateLabel = remember(file.addedAtMillis) {
        SimpleDateFormat("MMM d, HH:mm", Locale.getDefault()).format(Date(file.addedAtMillis))
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(AciBlueContainer),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Outlined.CloudUpload,
                    contentDescription = null,
                    tint = AciBlueBright,
                    modifier = Modifier.size(20.dp)
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = file.displayName,
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "${LocalFileRepository.formatBytes(file.sizeBytes)} · ${file.mimeType}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Staged $dateLabel",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    when (file.syncState) {
                        FileSyncState.Synced -> StatusPill(
                            label = "SYNCED R2",
                            dotColor = StatusVerified,
                            containerColor = StatusVerifiedContainer,
                            contentColor = StatusVerified
                        )
                        FileSyncState.Uploading -> StatusPill(
                            label = "UPLOADING",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                        FileSyncState.Error -> StatusPill(
                            label = "UPLOAD ERROR",
                            dotColor = StatusError,
                            containerColor = StatusErrorContainer,
                            contentColor = StatusError
                        )
                        else -> Unit
                    }
                }
            }

            IconButton(
                onClick = onUploadToR2,
                enabled = isBackendReady && !isUploading,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("upload_file_r2_${file.id}")
            ) {
                if (isUploading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = AciBlueBright
                    )
                } else {
                    Icon(
                        imageVector = Icons.Outlined.CloudUpload,
                        contentDescription = stringResource(R.string.cd_upload_to_r2),
                        tint = if (isBackendReady) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            IconButton(
                onClick = onToggleAttach,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("attach_file_${file.id}")
            ) {
                Icon(
                    imageVector = if (isAttached) Icons.Outlined.Check else Icons.Outlined.AttachFile,
                    contentDescription = stringResource(R.string.cd_attach_file),
                    tint = if (isAttached) StatusVerified else AciBlueBright
                )
            }

            IconButton(
                onClick = onRemove,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("remove_file_${file.id}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.DeleteOutline,
                    contentDescription = stringResource(R.string.cd_remove_file),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun RemoteR2FileRow(
    file: RemoteFileItem,
    onDownload: () -> Unit,
    onRequestDelete: () -> Unit
) {
    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (file.isQuarantined) StatusWarningContainer else StatusVerifiedContainer),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Outlined.CloudQueue,
                    contentDescription = null,
                    tint = if (file.isQuarantined) StatusWarning else StatusVerified,
                    modifier = Modifier.size(20.dp)
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = file.originalFilename,
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "${LocalFileRepository.formatBytes(file.sizeBytes)} · ${file.r2Bucket}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(4.dp))
                StatusPill(
                    label = if (file.isQuarantined) "QUARANTINED" else file.processingStatus.uppercase(),
                    dotColor = if (file.isQuarantined) StatusWarning else StatusVerified,
                    containerColor = if (file.isQuarantined) StatusWarningContainer else StatusVerifiedContainer,
                    contentColor = if (file.isQuarantined) StatusWarning else StatusVerified
                )
            }

            IconButton(
                onClick = onDownload,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("download_r2_file_${file.id}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.CloudDownload,
                    contentDescription = stringResource(R.string.cd_download_file),
                    tint = AciBlueBright
                )
            }

            IconButton(
                onClick = onRequestDelete,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("delete_r2_file_${file.id}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.DeleteOutline,
                    contentDescription = stringResource(R.string.cd_delete_remote_file),
                    tint = StatusError
                )
            }
        }
    }
}
