package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AutoAwesomeMosaic
import androidx.compose.material.icons.outlined.Brush
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.example.ui.theme.CharcoalElevated
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.ui.CreationsUiState
import com.example.ui.components.LongFormVideoCard
import com.example.ui.components.YouTubeSourceCard
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer

@Composable
fun CreationsScreen(
    creationsState: CreationsUiState,
    selectedCategory: CreationCategory,
    connectionState: BackendConnectionState,
    onSelectCategory: (CreationCategory) -> Unit,
    onRefreshCreations: () -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier,
    onDownloadCreation: (CreationArtifact) -> Unit = {},
    onCreateCreation: (title: String, category: String, summary: String, artifactFormat: String?) -> Unit = { _, _, _, _ -> },
    youtubeSourceState: String? = null,
    onResolveYouTubeSource: (String, String) -> Unit = { _, _ -> },
    longFormPlanState: String? = null,
    onBuildLongFormPlan: (String, String, Int) -> Unit = { _, _, _ -> },
    onPublishToDrive: (creationId: String, slotIndex: Int) -> Unit = { _, _ -> },
    onOpenDrawingStudio: () -> Unit = {},
    writableDriveSlotIndexes: List<Int> = emptyList()
) {
    val isBackendConfigured = connectionState !is BackendConnectionState.NotConfigured
    var showCreateDialog by remember { mutableStateOf(false) }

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
            item(key = "creations_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Creations & Outputs",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Create documents, presentations, websites, original procedural motion scenes, vector art, 3D meshes and audio. Motion scenes are editable standalone HTML and need no paid generation service.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefreshCreations,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("creations_refresh_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Refresh,
                                contentDescription = stringResource(R.string.cd_refresh_status),
                                tint = AciBlueBright
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        items(CreationCategory.entries, key = { it.name }) { category ->
                            val selected = category == selectedCategory
                            FilterChip(
                                selected = selected,
                                onClick = { onSelectCategory(category) },
                                label = {
                                    Text(
                                        text = category.label,
                                        style = MaterialTheme.typography.labelLarge
                                    )
                                },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = AciBlueContainer,
                                    selectedLabelColor = AciBlueBright,
                                    containerColor = CharcoalSurface,
                                    labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                                ),
                                border = BorderStroke(
                                    1.dp,
                                    if (selected) AciBluePrimary.copy(alpha = 0.6f) else CharcoalHairline
                                ),
                                modifier = Modifier.testTag("creation_filter_${category.name.lowercase()}")
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Button(
                            onClick = { showCreateDialog = true },
                            enabled = isBackendConfigured,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("creations_new_button")
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Generate File")
                        }
                        FilterChip(
                            selected = false,
                            onClick = onOpenDrawingStudio,
                            label = { Text("Drawing Studio") },
                            leadingIcon = {
                                Icon(Icons.Outlined.Brush, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("creations_open_drawing_button")
                        )
                    }
                }
            }

            item(key = "youtube_source_import") { YouTubeSourceCard(youtubeSourceState, onResolveYouTubeSource) }
            item(key = "longform_video_studio") { LongFormVideoCard(longFormPlanState, onBuildLongFormPlan) }

            when (creationsState) {
                is CreationsUiState.NotConfigured -> {
                    item(key = "creations_unconfigured") {
                        HonestStateCard(
                            icon = Icons.Outlined.CloudOff,
                            title = "Creations Index Not Linked",
                            body = "Creations are persisted in Cloudflare D1 with binary artifacts in R2. Connect your Worker endpoint in Settings to sync real project outputs.",
                            badgeLabel = "D1 / R2 UNLINKED",
                            actionLabel = if (!isBackendConfigured) "Configure Worker" else "Sync Now",
                            onActionClick = if (!isBackendConfigured) onNavigateToSettings else onRefreshCreations,
                            actionTestTag = "creations_setup_action"
                        )
                    }
                }

                is CreationsUiState.ReadyToSync -> {
                    item(key = "creations_ready_to_sync") {
                        HonestStateCard(
                            icon = Icons.Outlined.AutoAwesomeMosaic,
                            title = "Creations Not Synced Yet",
                            body = "Query GET /v1/creations on your configured Cloudflare Worker to load project artifacts from D1 and R2.",
                            badgeLabel = "READY TO SYNC",
                            actionLabel = "Sync Creations",
                            onActionClick = onRefreshCreations,
                            actionTestTag = "creations_sync_now_button"
                        )
                    }
                }

                is CreationsUiState.Loading -> {
                    item(key = "creations_loading") {
                        AciCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(20.dp),
                                    strokeWidth = 2.dp,
                                    color = AciBluePrimary
                                )
                                Text(
                                    text = "Fetching creations from GET /v1/creations...",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }

                is CreationsUiState.Error -> {
                    item(key = "creations_error") {
                        HonestStateCard(
                            icon = Icons.Outlined.ErrorOutline,
                            title = "Creations Sync Failed",
                            body = creationsState.message,
                            badgeLabel = "SYNC ERROR",
                            actionLabel = "Retry Sync",
                            onActionClick = onRefreshCreations,
                            actionTestTag = "creations_retry_button",
                            isError = true
                        )
                    }
                }

                is CreationsUiState.Ready -> {
                    val filtered = creationsState.items.filter {
                        selectedCategory == CreationCategory.All || it.category == selectedCategory
                    }
                    if (filtered.isEmpty()) {
                        item(key = "creations_empty") {
                            HonestStateCard(
                                icon = Icons.Outlined.AutoAwesomeMosaic,
                                title = "No Creations Found",
                                body = "Connected endpoint returned 0 artifacts for '${selectedCategory.label}'. New outputs generated by ACI will appear here.",
                                badgeLabel = "0 ITEMS",
                                actionLabel = "Refresh",
                                onActionClick = onRefreshCreations,
                                actionTestTag = "creations_empty_refresh"
                            )
                        }
                    } else {
                        items(filtered, key = { it.id }) { artifact ->
                            CreationArtifactCard(
                                artifact = artifact,
                                writableDriveSlotIndexes = writableDriveSlotIndexes,
                                onDownload = { onDownloadCreation(artifact) },
                                onPublishDrive = { slotIdx -> onPublishToDrive(artifact.id, slotIdx) }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showCreateDialog) {
        var title by remember { mutableStateOf("") }
        var category by remember { mutableStateOf("document") }
        var artifactFormat by remember { mutableStateOf("docx") }
        var summary by remember { mutableStateOf("") }
        val options = listOf(
            "document" to "Document / Book",
            "code" to "Code / App",
            "media" to "SVG / 3D / Audio",
            "system" to "System Spec"
        )
        val formats = listOf("docx", "xlsx", "csv", "pptx", "html", "motion", "svg", "obj", "stl", "wav", "mid", "md", "json")

        AlertDialog(
            onDismissRequest = { showCreateDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Generate Real Creation File") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text("Project title") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("creation_dialog_title")
                    )
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(options, key = { it.first }) { (wire, label) ->
                            FilterChip(
                                selected = category == wire,
                                onClick = { category = wire },
                                label = { Text(label) }
                            )
                        }
                    }
                    Text(
                        text = "Output format (real downloadable file)",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    LazyRow(
                        modifier = Modifier.testTag("creation_format_row"),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        items(formats, key = { it }) { fmt ->
                            FilterChip(
                                selected = artifactFormat == fmt,
                                onClick = { artifactFormat = fmt },
                                label = { Text(".${fmt.uppercase()}") },
                                modifier = Modifier.testTag("creation_format_$fmt")
                            )
                        }
                    }
                    OutlinedTextField(
                        value = summary,
                        onValueChange = { summary = it },
                        label = { Text("Content / sections / CSV rows / notes") },
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (artifactFormat in listOf("svg", "motion", "obj", "stl", "wav", "mid")) {
                        Text(
                            text = if (artifactFormat == "motion") "Creates an original animated scene as self-contained HTML using CSS motion graphics. No paid video AI or external assets." else "Generates real procedural .${artifactFormat.uppercase()} files directly in the backend (no paid APIs).",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (title.isNotBlank()) {
                            onCreateCreation(title, category, summary, artifactFormat)
                            showCreateDialog = false
                        }
                    },
                    modifier = Modifier.testTag("creation_dialog_save")
                ) {
                    Text("Generate .${artifactFormat.uppercase()}", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCreateDialog = false }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun CreationArtifactCard(
    artifact: CreationArtifact,
    writableDriveSlotIndexes: List<Int>,
    onDownload: () -> Unit,
    onPublishDrive: (Int) -> Unit
) {
    val updatedText = remember(artifact.updatedAtMillis) {
        if (artifact.updatedAtMillis <= 0L) "Synced"
        else java.text.SimpleDateFormat("MMM d, HH:mm", java.util.Locale.getDefault())
            .format(java.util.Date(artifact.updatedAtMillis))
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = artifact.title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f)
            )
            StatusPill(
                label = artifact.category.label.uppercase(),
                dotColor = StatusIdle,
                containerColor = StatusIdleContainer,
                contentColor = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = artifact.summary,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = buildString {
                    append(updatedText)
                    artifact.r2Key?.let { append(" · Artifact: $it") }
                },
                style = MaterialTheme.typography.labelSmall,
                color = AciBlueBright,
                modifier = Modifier.weight(1f)
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (writableDriveSlotIndexes.isNotEmpty()) {
                    val targetSlot = writableDriveSlotIndexes.first()
                    IconButton(
                        onClick = { onPublishDrive(targetSlot) },
                        modifier = Modifier
                            .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                            .minimumInteractiveComponentSize()
                            .testTag("publish_creation_${artifact.id}")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.CloudUpload,
                            contentDescription = "Publish to Google Drive slot DRV-0$targetSlot",
                            tint = AciBlueBright
                        )
                    }
                }
                IconButton(
                    onClick = onDownload,
                    modifier = Modifier
                        .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                        .minimumInteractiveComponentSize()
                        .testTag("download_creation_${artifact.id}")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.CloudDownload,
                        contentDescription = stringResource(R.string.cd_download_creation),
                        tint = AciBlueBright
                    )
                }
            }
        }
    }
}
