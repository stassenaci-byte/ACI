package com.example.ui.screens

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material.icons.outlined.AutoStories
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Psychology
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.MemoryLayer
import com.example.core.model.MemoryRecord
import com.example.ui.MemoryTelemetryState
import com.example.ui.MemoryWorkspaceState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer

@Composable
fun KnowledgeScreen(
    connectionState: BackendConnectionState,
    memoryState: MemoryTelemetryState,
    workspaceState: MemoryWorkspaceState,
    stagedFileCount: Int,
    sessionTurnCount: Int,
    onRefreshMemory: () -> Unit,
    onSearchMemory: (String, MemoryLayer?) -> Unit,
    onSaveMemoryRecord: (String?, MemoryLayer, String, String) -> Unit,
    onDeleteMemoryRecord: (String) -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isConnected = connectionState is BackendConnectionState.Connected
    var searchText by remember { mutableStateOf("") }
    var filterLayer by remember { mutableStateOf<MemoryLayer?>(null) }
    var filterMenuExpanded by remember { mutableStateOf(false) }
    var editorOpen by remember { mutableStateOf(false) }
    var editingRecord by remember { mutableStateOf<MemoryRecord?>(null) }
    var titleDraft by remember { mutableStateOf("") }
    var summaryDraft by remember { mutableStateOf("") }
    var selectedLayer by remember { mutableStateOf(MemoryLayer.Semantic) }
    var layerMenuExpanded by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<MemoryRecord?>(null) }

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
            item(key = "memory_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Knowledge & Memory",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Four-layer cognitive memory architecture bridging local session context with Cloudflare D1 persistence.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (memoryState.isLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp,
                                color = AciBluePrimary
                            )
                        } else {
                            IconButton(
                                onClick = onRefreshMemory,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("memory_refresh_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Refresh,
                                    contentDescription = stringResource(R.string.cd_refresh_status),
                                    tint = AciBlueBright
                                )
                            }
                        }
                    }
                }
            }

            item(key = "memory_workspace") {
                AciCard(elevated = true) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Saved memory records", style = MaterialTheme.typography.titleMedium)
                            TextButton(
                                onClick = {
                                    editingRecord = null
                                    titleDraft = ""
                                    summaryDraft = ""
                                    selectedLayer = MemoryLayer.Semantic
                                    editorOpen = true
                                },
                                enabled = isConnected && !workspaceState.isSaving
                            ) { Text("Add memory") }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            OutlinedTextField(
                                value = searchText,
                                onValueChange = { searchText = it },
                                label = { Text("Search saved memory") },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                            Button(
                                onClick = { onSearchMemory(searchText, filterLayer) },
                                enabled = isConnected && !workspaceState.isLoading
                            ) { Text("Search") }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Filter:", style = MaterialTheme.typography.labelMedium)
                            Box {
                                TextButton(
                                    onClick = { filterMenuExpanded = true },
                                    enabled = isConnected && !workspaceState.isLoading
                                ) { Text(filterLayer?.title ?: "All memory layers") }
                                DropdownMenu(
                                    expanded = filterMenuExpanded,
                                    onDismissRequest = { filterMenuExpanded = false }
                                ) {
                                    DropdownMenuItem(
                                        text = { Text("All memory layers") },
                                        onClick = {
                                            filterLayer = null
                                            filterMenuExpanded = false
                                        }
                                    )
                                    MemoryLayer.entries.forEach { layer ->
                                        DropdownMenuItem(
                                            text = { Text(layer.title) },
                                            onClick = {
                                                filterLayer = layer
                                                filterMenuExpanded = false
                                            }
                                        )
                                    }
                                }
                            }
                            TextButton(
                                onClick = {
                                    filterLayer = null
                                    searchText = ""
                                    onSearchMemory("", null)
                                },
                                enabled = isConnected && !workspaceState.isLoading &&
                                    (filterLayer != null || searchText.isNotBlank())
                            ) { Text("Clear") }
                        }
                        if (workspaceState.isLoading) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                                Text("Loading owner memory…", style = MaterialTheme.typography.bodySmall)
                            }
                        } else if (workspaceState.records.isEmpty()) {
                            Text(
                                if (workspaceState.errorMessage == null) "No saved records found. Add a memory or search again."
                                else "Saved records could not be loaded.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        } else {
                            Text(
                                "${workspaceState.records.size} record(s) · owner-private D1 memory",
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright
                            )
                        }
                    }
                }
            }

            if (workspaceState.errorMessage != null) {
                item(key = "memory_workspace_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.ErrorOutline,
                        title = "Memory workspace issue",
                        body = workspaceState.errorMessage,
                        badgeLabel = "NOT SYNCED",
                        actionLabel = "Retry",
                        onActionClick = onRefreshMemory,
                        actionTestTag = "memory_workspace_retry"
                    )
                }
            }

            items(workspaceState.records, key = { it.id }) { record ->
                AciCard {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(record.title, style = MaterialTheme.typography.titleMedium)
                        Text(
                            "${record.layer.title} · Updated ${java.text.DateFormat.getDateTimeInstance().format(java.util.Date(record.updatedAtMillis))}",
                            style = MaterialTheme.typography.labelSmall,
                            color = AciBlueBright
                        )
                        Text(record.contentSummary, style = MaterialTheme.typography.bodyMedium)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(onClick = {
                                editingRecord = record
                                titleDraft = record.title
                                summaryDraft = record.contentSummary
                                selectedLayer = record.layer
                                editorOpen = true
                            }) { Text("Edit") }
                            TextButton(onClick = { deleteTarget = record }) { Text("Delete") }
                        }
                    }
                }
            }

            if (memoryState.errorMessage != null) {
                item(key = "memory_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.ErrorOutline,
                        title = "Remote Memory Index Unavailable",
                        body = memoryState.errorMessage,
                        badgeLabel = "D1 UNSYNCED",
                        actionLabel = if (!isConnected) "Open Settings" else "Retry Query",
                        onActionClick = if (!isConnected) onNavigateToSettings else onRefreshMemory,
                        actionTestTag = "memory_error_action",
                        isError = connectionState is BackendConnectionState.Error
                    )
                }
            }

            items(MemoryLayer.entries, key = { it.name }) { layer ->
                val icon = when (layer) {
                    MemoryLayer.Working -> Icons.Outlined.Memory
                    MemoryLayer.Episodic -> Icons.Outlined.AutoStories
                    MemoryLayer.Semantic -> Icons.Outlined.AccountTree
                    MemoryLayer.Procedural -> Icons.Outlined.Psychology
                }

                val countLabel = when (layer) {
                    MemoryLayer.Working -> "$stagedFileCount staged · $sessionTurnCount turn(s)"
                    MemoryLayer.Episodic -> memoryState.episodicCount?.let { "$it records" } ?: "Not synced"
                    MemoryLayer.Semantic -> memoryState.semanticCount?.let { "$it entities" } ?: "Not synced"
                    MemoryLayer.Procedural -> memoryState.proceduralCount?.let { "$it workflows" } ?: "Not synced"
                }

                val isLayerActive = layer == MemoryLayer.Working ||
                    (isConnected && countLabel != "Not synced")

                AciCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(AciBlueContainer),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = icon,
                                contentDescription = null,
                                tint = AciBlueBright,
                                modifier = Modifier.size(20.dp)
                            )
                        }

                        Column(modifier = Modifier.weight(1f)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = layer.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.onBackground
                                )
                                StatusPill(
                                    label = countLabel.uppercase(),
                                    dotColor = if (isLayerActive) StatusVerified else StatusIdle,
                                    containerColor = if (isLayerActive) StatusVerifiedContainer else StatusIdleContainer,
                                    contentColor = if (isLayerActive) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = layer.subtitle,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(
                                text = "Store: ${layer.backingStore}",
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright
                            )
                        }
                    }
                }
            }
        }
    }
    if (editorOpen) {
        AlertDialog(
            onDismissRequest = { if (!workspaceState.isSaving) editorOpen = false },
            title = { Text(if (editingRecord == null) "Save a memory" else "Edit memory") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = titleDraft,
                        onValueChange = { titleDraft = it },
                        label = { Text("Title") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = summaryDraft,
                        onValueChange = { summaryDraft = it },
                        label = { Text("Memory content") },
                        minLines = 3,
                        maxLines = 6
                    )
                    Box {
                        TextButton(onClick = { layerMenuExpanded = true }) {
                            Text("Layer: ${selectedLayer.title}")
                        }
                        DropdownMenu(
                            expanded = layerMenuExpanded,
                            onDismissRequest = { layerMenuExpanded = false }
                        ) {
                            MemoryLayer.entries.forEach { layer ->
                                DropdownMenuItem(
                                    text = { Text(layer.title) },
                                    onClick = {
                                        selectedLayer = layer
                                        layerMenuExpanded = false
                                    }
                                )
                            }
                        }
                    }
                    Text(
                        "Saved to your private D1 memory. This does not automatically extract facts from chats or files.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSaveMemoryRecord(editingRecord?.id, selectedLayer, titleDraft.trim(), summaryDraft.trim())
                        editorOpen = false
                    },
                    enabled = !workspaceState.isSaving && titleDraft.isNotBlank() && summaryDraft.isNotBlank()
                ) { Text(if (workspaceState.isSaving) "Saving…" else "Save") }
            },
            dismissButton = {
                TextButton(onClick = { editorOpen = false }, enabled = !workspaceState.isSaving) { Text("Cancel") }
            }
        )
    }

    deleteTarget?.let { record ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("Delete this memory?") },
            text = { Text("“${record.title}” will be permanently removed from your saved memory records.") },
            confirmButton = {
                Button(onClick = {
                    onDeleteMemoryRecord(record.id)
                    deleteTarget = null
                }) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("Cancel") } }
        )
    }

}
