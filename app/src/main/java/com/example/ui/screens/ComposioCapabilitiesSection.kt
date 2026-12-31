package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.weight
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

/** UI-only view model. Backend responses can be mapped into this without exposing credentials. */
data class ComposioConnectorUiModel(
    val slug: String,
    val name: String,
    val description: String,
    val category: String = "Other",
    val actionCount: Int? = null,
    val connectionStatus: String = "Not connected",
    val actionNames: List<String> = emptyList()
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposioCapabilitiesSection(
    connectors: List<ComposioConnectorUiModel> = emptyList(),
    isSyncing: Boolean = false,
    syncComplete: Boolean = false,
    lastSyncedLabel: String? = null,
    errorMessage: String? = null,
    onRefreshCatalogue: () -> Unit = {},
    onConnect: (String) -> Unit = {},
    onOpenAction: (String, String) -> Unit = {},
    modifier: Modifier = Modifier
) {
    var query by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf("All") }
    var expandedSlug by remember { mutableStateOf<String?>(null) }

    val categories = listOf("All") + connectors.map { it.category }.distinct().sorted()
    val filtered = connectors.filter { connector ->
        (selectedCategory == "All" || connector.category == selectedCategory) &&
            (query.isBlank() ||
                connector.name.contains(query, ignoreCase = true) ||
                connector.description.contains(query, ignoreCase = true) ||
                connector.actionNames.any { it.contains(query, ignoreCase = true) })
    }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AciCard(elevated = true) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = AciBluePrimary.copy(alpha = 0.16f)
                    ) {
                        Icon(
                            Icons.Outlined.Extension,
                            contentDescription = null,
                            tint = AciBlueBright,
                            modifier = Modifier.padding(10.dp).size(22.dp)
                        )
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Composio capabilities", style = MaterialTheme.typography.titleLarge)
                        Text(
                            "Discover thousands of integrations and their actions",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                OutlinedButton(
                    onClick = onRefreshCatalogue,
                    enabled = !isSyncing,
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                ) {
                    if (isSyncing) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else {
                        Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                    }
                    Spacer(Modifier.size(6.dp))
                    Text(if (isSyncing) "Syncing" else "Sync")
                }
            }

            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MetricTile("Integrations", connectors.size.toString(), Modifier.weight(1f))
                MetricTile("Actions", connectors.sumOf { it.actionCount ?: it.actionNames.size }.toString(), Modifier.weight(1f))
                MetricTile("Connected", connectors.count { it.connectionStatus.equals("Connected", true) }.toString(), Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusPill(
                    label = when {
                        isSyncing -> "SYNCING"
                        errorMessage != null -> "SYNC ERROR"
                        syncComplete -> "CATALOGUE READY"
                        connectors.isNotEmpty() -> "CATALOGUE CACHED"
                        else -> "AWAITING SYNC"
                    },
                    dotColor = when {
                        errorMessage != null -> StatusWarning
                        syncComplete || connectors.isNotEmpty() -> StatusVerified
                        else -> StatusIdle
                    },
                    containerColor = when {
                        errorMessage != null -> StatusWarningContainer
                        syncComplete || connectors.isNotEmpty() -> StatusVerifiedContainer
                        else -> StatusIdleContainer
                    },
                    contentColor = when {
                        errorMessage != null -> StatusWarning
                        syncComplete || connectors.isNotEmpty() -> StatusVerified
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    }
                )
                Text(
                    lastSyncedLabel?.let { "Last synced $it" } ?: "Catalogue discovery is separate from account authorization",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (errorMessage != null) {
                Spacer(Modifier.height(8.dp))
                Text(errorMessage, color = StatusWarning, style = MaterialTheme.typography.bodySmall)
            }
        }

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            placeholder = { Text("Search integrations or actions") },
            leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
            shape = RoundedCornerShape(14.dp)
        )

        if (categories.size > 1) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                categories.forEach { category ->
                    FilterChip(
                        selected = selectedCategory == category,
                        onClick = { selectedCategory = category },
                        label = { Text(category) }
                    )
                }
            }
        }

        if (connectors.isEmpty()) {
            AciCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(Icons.Outlined.Extension, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(28.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Composio catalogue not loaded yet", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Once the backend catalogue sync is available, integrations and their real action schemas will appear here. No external accounts are connected by this screen.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text("Your account connections remain under your control.", style = MaterialTheme.typography.labelMedium, color = AciBlueBright)
            }
        } else if (filtered.isEmpty()) {
            AciCard {
                Text("No matching integrations", style = MaterialTheme.typography.titleSmall)
                Text("Try another name, action, or category.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            filtered.forEach { connector ->
                val expanded = expandedSlug == connector.slug
                AciCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.Top
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(connector.name, style = MaterialTheme.typography.titleMedium)
                            Text(connector.category, style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
                        }
                        StatusPill(
                            label = connector.connectionStatus.uppercase(),
                            dotColor = if (connector.connectionStatus.equals("Connected", true)) StatusVerified else StatusIdle,
                            containerColor = if (connector.connectionStatus.equals("Connected", true)) StatusVerifiedContainer else StatusIdleContainer,
                            contentColor = if (connector.connectionStatus.equals("Connected", true)) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        connector.description,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("${connector.actionCount ?: connector.actionNames.size} actions", style = MaterialTheme.typography.labelMedium)
                        Spacer(Modifier.weight(1f))
                        OutlinedButton(onClick = { expandedSlug = if (expanded) null else connector.slug }) {
                            Text(if (expanded) "Hide actions" else "View actions")
                        }
                        if (!connector.connectionStatus.equals("Connected", true)) {
                            Button(
                                onClick = { onConnect(connector.slug) },
                                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary)
                            ) { Text("Connect") }
                        }
                    }
                    if (expanded) {
                        Spacer(Modifier.height(8.dp))
                        if (connector.actionNames.isEmpty()) {
                            Text("Action definitions will be shown when loaded.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        } else {
                            connector.actionNames.forEach { action ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(action, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                                    Text(
                                        "Inspect",
                                        color = AciBlueBright,
                                        style = MaterialTheme.typography.labelMedium,
                                        modifier = Modifier.padding(start = 8.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        AciCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Outlined.Lock, contentDescription = null, tint = AciBlueBright)
                Column(modifier = Modifier.weight(1f)) {
                    Text("You control account access", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "Discovering integrations never authorizes them. ACI only connects an account when you choose to start authorization.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun MetricTile(label: String, value: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(value, style = MaterialTheme.typography.titleLarge, color = AciBlueBright)
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
