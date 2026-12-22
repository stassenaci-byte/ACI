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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.MemoryLayer
import com.example.ui.MemoryTelemetryState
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
    stagedFileCount: Int,
    sessionTurnCount: Int,
    onRefreshMemory: () -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToImprovements: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val isConnected = connectionState is BackendConnectionState.Connected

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
                                text = "Development Partnership",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Work with ACI to identify what it needs, set its growth mission, and help it improve through the app.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        androidx.compose.material3.Button(
                            onClick = onNavigateToImprovements,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("open_development_partnership_button")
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
        }
    }
}
