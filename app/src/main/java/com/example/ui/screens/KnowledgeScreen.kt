package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.AutoStories
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Psychology
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.KnowledgeFreshnessUiState
import com.example.core.model.MemoryLayer
import com.example.core.model.MemoryVerificationState
import com.example.core.model.PersistentMemoryItem
import com.example.core.model.PersistentMemoryType
import com.example.ui.MemoryTelemetryState
import com.example.ui.PersistentMemoryUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalHairlineSubtle
import com.example.ui.theme.CharcoalSurface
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
fun KnowledgeScreen(
    connectionState: BackendConnectionState,
    memoryState: MemoryTelemetryState,
    stagedFileCount: Int,
    sessionTurnCount: Int,
    onRefreshMemory: () -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToImprovements: () -> Unit = {},
    persistentMemoryState: PersistentMemoryUiState = PersistentMemoryUiState(),
    onSelectMemoryFilter: (PersistentMemoryType?) -> Unit = {},
    onMemorySearchChange: (String) -> Unit = {},
    onRefreshMemoryItems: () -> Unit = {},
    onCreateMemoryItem: (PersistentMemoryType, String, String, String?, Int) -> Unit = { _, _, _, _, _ -> },
    onUpdateMemoryVerification: (PersistentMemoryItem, MemoryVerificationState) -> Unit = { _, _ -> },
    onArchiveMemoryItem: (PersistentMemoryItem) -> Unit = {},
    knowledgeFreshnessState: KnowledgeFreshnessUiState = KnowledgeFreshnessUiState(),
    onRefreshFreshnessStatus: () -> Unit = {},
    onKnowledgeLiveQueryChange: (String) -> Unit = {},
    onRunLiveRetrieval: () -> Unit = {},
    onRefreshOutdatedKnowledge: () -> Unit = {},
    onOpenMemoryVersions: (PersistentMemoryItem) -> Unit = {},
    onDismissMemoryVersions: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val isConnected = connectionState is BackendConnectionState.Connected
    var showAddDialog by remember { mutableStateOf(false) }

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
                                text = "Separated memory layers synced between local Room cache and Cloudflare D1.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (memoryState.isLoading || persistentMemoryState.isLoading) {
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

            item(key = "knowledge_intelligence") {
                KnowledgeIntelligenceCard(
                    state = knowledgeFreshnessState,
                    onRefreshStatus = onRefreshFreshnessStatus,
                    onLiveQueryChange = onKnowledgeLiveQueryChange,
                    onRunLiveRetrieval = onRunLiveRetrieval,
                    onRefreshOutdated = onRefreshOutdatedKnowledge
                )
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

            item(key = "self_improvement_entry") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Self-Improvement Engine",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            val evalNote = memoryState.evaluationsCount?.let { total ->
                                val weak = memoryState.weakEvaluationsCount ?: 0
                                " · $total eval(s), $weak flagged"
                            } ?: ""
                            Text(
                                text = "Inspect discoveries, approve proposals, control missions, and review verified progress$evalNote.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Spacer(modifier = Modifier.size(8.dp))
                        Button(
                            onClick = onNavigateToImprovements,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("open_self_improvement_button")
                        ) {
                            Text("Open")
                        }
                    }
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

            item(key = "persistent_memory_header") {
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "PERSISTENT MEMORY LAYERS",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Button(
                        onClick = { showAddDialog = true },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("memory_add_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Add,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.size(4.dp))
                        Text("Add Memory")
                    }
                }
            }

            item(key = "persistent_memory_controls") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = persistentMemoryState.searchQuery,
                        onValueChange = {
                            onMemorySearchChange(it)
                            if (it.isBlank()) {
                                onRefreshMemoryItems()
                            }
                        },
                        placeholder = { Text("Search personal, project, procedure memories...") },
                        singleLine = true,
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Outlined.Search,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        },
                        trailingIcon = {
                            if (persistentMemoryState.searchQuery.isNotEmpty()) {
                                IconButton(
                                    onClick = {
                                        onMemorySearchChange("")
                                        onRefreshMemoryItems()
                                    },
                                    modifier = Modifier.minimumInteractiveComponentSize()
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Close,
                                        contentDescription = "Clear memory search",
                                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { onRefreshMemoryItems() }),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = CharcoalSurface,
                            unfocusedContainerColor = CharcoalSurface,
                            focusedBorderColor = AciBluePrimary,
                            unfocusedBorderColor = CharcoalHairline
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("memory_search_input")
                    )

                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "filter_all") {
                            FilterChip(
                                selected = persistentMemoryState.selectedTypeFilter == null,
                                onClick = { onSelectMemoryFilter(null) },
                                label = { Text("All") },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = AciBlueContainer,
                                    selectedLabelColor = AciBlueBright
                                ),
                                modifier = Modifier.minimumInteractiveComponentSize()
                            )
                        }
                        items(PersistentMemoryType.entries, key = { it.name }) { type ->
                            val countSuffix = when (type) {
                                PersistentMemoryType.PersonalMemory -> memoryState.personalMemoryCount
                                PersistentMemoryType.ProjectKnowledge -> memoryState.projectKnowledgeCount
                                PersistentMemoryType.LearnedProcedure -> memoryState.learnedProcedureCount
                                PersistentMemoryType.VerifiedImprovement -> memoryState.verifiedImprovementCount
                            }?.let { " ($it)" } ?: ""
                            FilterChip(
                                selected = persistentMemoryState.selectedTypeFilter == type,
                                onClick = { onSelectMemoryFilter(type) },
                                label = { Text("${type.label}$countSuffix") },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = AciBlueContainer,
                                    selectedLabelColor = AciBlueBright
                                ),
                                modifier = Modifier.minimumInteractiveComponentSize()
                            )
                        }
                    }
                }
            }

            if (persistentMemoryState.errorMessage != null && memoryState.errorMessage == null) {
                item(key = "persistent_memory_error") {
                    Text(
                        text = persistentMemoryState.errorMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = StatusWarning
                    )
                }
            }

            if (persistentMemoryState.items.isEmpty()) {
                item(key = "persistent_memory_empty") {
                    AciCard {
                        Text(
                            text = if (persistentMemoryState.searchQuery.isNotBlank()) {
                                "No memories match \"${persistentMemoryState.searchQuery}\"."
                            } else {
                                "No persistent memory entries loaded yet. Add a personal note, project fact, learned procedure, or refresh from D1."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            } else {
                items(persistentMemoryState.items, key = { it.id }) { item ->
                    PersistentMemoryItemCard(
                        item = item,
                        onVerify = { onUpdateMemoryVerification(item, MemoryVerificationState.Verified) },
                        onArchive = { onArchiveMemoryItem(item) },
                        onOpenHistory = { onOpenMemoryVersions(item) }
                    )
                }
            }
        }
    }

    if (showAddDialog) {
        AddPersistentMemoryDialog(
            initialType = persistentMemoryState.selectedTypeFilter ?: PersistentMemoryType.ProjectKnowledge,
            onDismiss = { showAddDialog = false },
            onSave = { type, title, content, sourceRef, confidence ->
                onCreateMemoryItem(type, title, content, sourceRef, confidence)
                showAddDialog = false
            }
        )
    }

    knowledgeFreshnessState.activeVersionTitle?.let { versionTitle ->
        KnowledgeVersionHistoryDialog(
            title = versionTitle,
            isLoading = knowledgeFreshnessState.isLoadingVersions,
            versions = knowledgeFreshnessState.activeVersions,
            onDismiss = onDismissMemoryVersions
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PersistentMemoryItemCard(
    item: PersistentMemoryItem,
    onVerify: () -> Unit,
    onArchive: () -> Unit,
    onOpenHistory: () -> Unit
) {
    val updatedLabel = remember(item.updatedAtMillis) {
        if (item.updatedAtMillis > 0L) {
            SimpleDateFormat("MMM d, HH:mm", Locale.getDefault()).format(Date(item.updatedAtMillis))
        } else {
            "Unsynced"
        }
    }
    val (dotColor, bgColor, fgColor) = when (item.verificationStatus) {
        MemoryVerificationState.Verified -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
        MemoryVerificationState.Corroborated -> Triple(AciBlueBright, AciBlueContainer, AciBlueBright)
        MemoryVerificationState.Disputed -> Triple(StatusError, StatusErrorContainer, StatusError)
        MemoryVerificationState.Deprecated -> Triple(StatusIdle, StatusIdleContainer, MaterialTheme.colorScheme.onSurfaceVariant)
        MemoryVerificationState.Unverified -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top
        ) {
            Column(modifier = Modifier.weight(1f)) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    StatusPill(
                        label = item.memoryType.label.uppercase(),
                        dotColor = AciBlueBright,
                        containerColor = AciBlueContainer,
                        contentColor = AciBlueBright
                    )
                    StatusPill(
                        label = item.verificationStatus.label.uppercase(),
                        dotColor = dotColor,
                        containerColor = bgColor,
                        contentColor = fgColor
                    )
                    val (fDot, fBg, fFg) = freshnessBadgeColors(item.freshnessStatus)
                    StatusPill(
                        label = item.freshnessStatus.label.uppercase(),
                        dotColor = fDot,
                        containerColor = fBg,
                        contentColor = fFg
                    )
                }
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = item.title,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = onOpenHistory,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("memory_history_button_${item.id}")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.History,
                        contentDescription = "View revision history",
                        tint = AciBlueBright,
                        modifier = Modifier.size(18.dp)
                    )
                }
                if (item.verificationStatus != MemoryVerificationState.Verified) {
                    IconButton(
                        onClick = onVerify,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("verify_memory_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.CheckCircle,
                            contentDescription = "Mark verified",
                            tint = StatusVerified,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
                IconButton(
                    onClick = onArchive,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("archive_memory_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Archive,
                        contentDescription = "Archive memory",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = item.content,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(6.dp))
        val sourceText = item.sourceUrl?.takeIf { it.isNotBlank() }
            ?: item.sourceRef?.takeIf { it.isNotBlank() }
            ?: item.sourceType
        val verifiedPart = item.lastVerifiedAtMillis?.takeIf { it > 0L }?.let {
            " · Verified ${formatUtcTimestamp(it)}"
        } ?: ""
        Text(
            text = "Source: $sourceText · Confidence: ${item.confidence}% · Rev ${item.revisionNumber}$verifiedPart · $updatedLabel",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        item.lastRefreshError?.takeIf { it.isNotBlank() }?.let { err ->
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Refresh warning: $err",
                style = MaterialTheme.typography.labelSmall,
                color = StatusWarning
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AddPersistentMemoryDialog(
    initialType: PersistentMemoryType,
    onDismiss: () -> Unit,
    onSave: (PersistentMemoryType, String, String, String?, Int) -> Unit
) {
    var selectedType by remember { mutableStateOf(initialType) }
    var title by remember { mutableStateOf("") }
    var content by remember { mutableStateOf("") }
    var sourceRef by remember { mutableStateOf("") }
    var confidenceText by remember { mutableStateOf("80") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = CharcoalElevated,
        title = { Text("Add Persistent Memory") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    PersistentMemoryType.entries.forEach { type ->
                        val selected = selectedType == type
                        Surface(
                            color = if (selected) AciBlueContainer else CharcoalSurface,
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(
                                1.dp,
                                if (selected) AciBluePrimary else CharcoalHairlineSubtle
                            ),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .clickable { selectedType = type }
                        ) {
                            Text(
                                text = type.label,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (selected) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = content,
                    onValueChange = { content = it },
                    label = { Text("Memory content") },
                    minLines = 2,
                    maxLines = 5,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = sourceRef,
                    onValueChange = { sourceRef = it },
                    label = { Text("Source (optional)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = confidenceText,
                    onValueChange = { input -> confidenceText = input.filter { it.isDigit() }.take(3) },
                    label = { Text("Confidence (0-100)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val confidence = confidenceText.toIntOrNull()?.coerceIn(0, 100) ?: 80
                    if (title.isNotBlank() && content.isNotBlank()) {
                        onSave(
                            selectedType,
                            title.trim(),
                            content.trim(),
                            sourceRef.trim().takeIf { it.isNotEmpty() },
                            confidence
                        )
                    }
                },
                modifier = Modifier.minimumInteractiveComponentSize()
            ) {
                Text("Save", color = AciBlueBright)
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.minimumInteractiveComponentSize()
            ) {
                Text("Cancel")
            }
        }
    )
}
