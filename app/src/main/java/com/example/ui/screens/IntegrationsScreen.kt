package com.example.ui.screens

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
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.device.DeviceCapabilityInspector
import com.example.core.model.AiUsageSummary
import com.example.core.model.BackendConnectionState
import com.example.core.model.IntegrationCatalogItem
import com.example.core.network.UpdateAiSettingsRequestDto
import com.example.ui.WorkspaceUiState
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
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun IntegrationsScreen(
    connectionState: BackendConnectionState,
    state: WorkspaceUiState,
    onRefresh: () -> Unit,
    onToggleApproval: (providerKey: String, approved: Boolean) -> Unit,
    onTestRoute: (prompt: String, requiresMultimodal: Boolean) -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToMicroworker: () -> Unit = {},
    onNavigateToOpportunities: () -> Unit = {},
    onNavigateToComposio: () -> Unit = {},
    aiUsage: AiUsageSummary = AiUsageSummary(),
    isLoadingAiUsage: Boolean = false,
    isSavingAiSettings: Boolean = false,
    aiUsageError: String? = null,
    onRefreshAiUsage: () -> Unit = {},
    onSaveAiSettings: (UpdateAiSettingsRequestDto) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val deviceReport = remember(context) { DeviceCapabilityInspector.inspect(context) }
    var routePrompt by remember { mutableStateOf("Refactor a Kotlin Compose screen") }
    var requiresMultimodal by remember { mutableStateOf(false) }
    val isConfigured = connectionState !is BackendConnectionState.NotConfigured

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
        ) {
            item(key = "integrations_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Integrations & AI Router",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Secret-free catalog of connected services, provider-independent AI routing, and real device capability telemetry.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefresh,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("integrations_refresh_button")
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh integrations", tint = AciBlueBright)
                        }
                    }
                }
            }

            item(key = "composio_capabilities") {
                ComposioCapabilitiesSection()
            }

            item(key = "connected_hubs_card") {
                AciCard(modifier = Modifier.testTag("integrations_connected_hubs_card")) {
                    Text(
                        text = "Connected Hubs",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Jump directly to Microworker (REST + Official Employer MCP) or worker-side Opportunities monitoring — available even while catalog sync is idle or offline.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = onNavigateToMicroworker,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("integrations_hub_microworker")
                        ) {
                            Text("Microworker (REST + MCP)")
                        }
                        OutlinedButton(
                            onClick = onNavigateToOpportunities,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("integrations_hub_opportunities")
                        ) {
                            Text("Opportunities (Worker-Side)")
                        }
                        OutlinedButton(
                            onClick = onNavigateToComposio,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("integrations_hub_composio")
                        ) {
                            Text("Composio Connectors")
                        }
                    }
                }
            }

            item(key = "device_capability_card") {
                AciCard {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Outlined.Memory, contentDescription = null, tint = AciBlueBright)
                        Text("On-Device Hardware Capability", style = MaterialTheme.typography.titleMedium)
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        StatusPill(
                            label = deviceReport.recommendedTier.uppercase().replace("_", " "),
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                        StatusPill(
                            label = "${deviceReport.totalRamMb} MB RAM (${deviceReport.availableRamMb} free)",
                            dotColor = StatusIdle,
                            containerColor = StatusIdleContainer,
                            contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        StatusPill(
                            label = "${deviceReport.cpuCores} CORES · ${deviceReport.availableStorageMb} MB FREE",
                            dotColor = StatusIdle,
                            containerColor = StatusIdleContainer,
                            contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = deviceReport.explanation,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            item(key = "openai_safeguards_card") {
                OpenAiSafeguardsCard(
                    usage = aiUsage,
                    isLoading = isLoadingAiUsage,
                    isSaving = isSavingAiSettings,
                    errorMessage = aiUsageError,
                    isBackendConfigured = isConfigured,
                    onRefresh = onRefreshAiUsage,
                    onSave = onSaveAiSettings
                )
            }

            item(key = "ai_router_card") {
                AciCard {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Outlined.Route, contentDescription = null, tint = AciBlueBright)
                        Text("AI Model Router Preview", style = MaterialTheme.typography.titleMedium)
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    state.aiProviders.forEach { provider ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 3.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(provider.displayName, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                            StatusPill(
                                label = if (provider.configured) "READY" else "UNCONFIGURED",
                                dotColor = if (provider.configured) StatusVerified else StatusWarning,
                                containerColor = if (provider.configured) StatusVerifiedContainer else StatusWarningContainer,
                                contentColor = if (provider.configured) StatusVerified else StatusWarning
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = routePrompt,
                        onValueChange = { routePrompt = it },
                        label = { Text("Sample task prompt") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("router_prompt_input")
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Checkbox(checked = requiresMultimodal, onCheckedChange = { requiresMultimodal = it })
                        Text("Requires multimodal (image/audio/video)", style = MaterialTheme.typography.bodySmall)
                    }
                    Button(
                        onClick = { onTestRoute(routePrompt, requiresMultimodal) },
                        enabled = isConfigured && !state.isTestingRoute,
                        colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("router_test_button")
                    ) {
                        if (state.isTestingRoute) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        } else {
                            Text("Preview Routing Decision")
                        }
                    }
                    state.lastRouteDecision?.let { d ->
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = "Task: ${d.taskType} → ${d.selectedProvider ?: "QUEUE"} (${d.selectedModel ?: "none"})\n${d.reason}",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (d.shouldQueue) StatusWarning else StatusVerified
                        )
                    }
                }
            }

            if (!isConfigured) {
                item(key = "integrations_unlinked") {
                    HonestStateCard(
                        icon = Icons.Outlined.Hub,
                        title = "Backend Not Configured",
                        body = "Connect your Worker URL in Settings to inspect live integrations and manage owner approvals.",
                        badgeLabel = "UNLINKED",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "integrations_open_settings"
                    )
                }
            } else if (state.isLoadingIntegrations) {
                item(key = "integrations_loading") {
                    AciCard {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = AciBluePrimary)
                            Text("Loading integration catalog...")
                        }
                    }
                }
            } else if (state.integrationsError != null) {
                item(key = "integrations_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.Hub,
                        title = "Could Not Load Integrations",
                        body = state.integrationsError,
                        badgeLabel = "ERROR",
                        actionLabel = "Retry",
                        onActionClick = onRefresh,
                        actionTestTag = "integrations_retry",
                        isError = true
                    )
                }
            } else {
                items(state.integrations, key = { it.providerKey }) { item ->
                    IntegrationRowCard(
                        item = item,
                        onToggleApproval = { approved -> onToggleApproval(item.providerKey, approved) },
                        onOpenMicroworker = if (item.providerKey == "microworker") onNavigateToMicroworker else null
                    )
                }
                if (state.discoveredResources.isNotEmpty()) {
                    item(key = "discover_header") {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = "Zero-Cost Resource Directory",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                    items(state.discoveredResources, key = { "res_${it.id}" }) { res ->
                        AciCard {
                            Text(res.name, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onBackground)
                            Text(
                                text = "${res.category} · ${if (res.zeroCostTier) "Zero-cost tier" else "Paid"} · ${if (res.requiresApproval) "Approval required" else "Ready"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(res.pricingNote, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(modifier = Modifier.height(2.dp))
                            Text("Namibia note: ${res.namibiaNotes}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(modifier = Modifier.height(2.dp))
                            Text("Limitations: ${res.limitations}", style = MaterialTheme.typography.labelSmall, color = StatusWarning)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun IntegrationRowCard(
    item: IntegrationCatalogItem,
    onToggleApproval: (Boolean) -> Unit,
    onOpenMicroworker: (() -> Unit)? = null
) {
    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.displayName, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                Text(
                    text = "${item.category} · auth: ${item.authMode}" + if (item.zeroCostTier) " · zero-cost tier" else "",
                    style = MaterialTheme.typography.labelSmall,
                    color = AciBlueBright
                )
            }
            StatusPill(
                label = if (item.runtimeConfigured) "CONFIGURED" else "NOT SET",
                dotColor = if (item.runtimeConfigured) StatusVerified else StatusIdle,
                containerColor = if (item.runtimeConfigured) StatusVerifiedContainer else StatusIdleContainer,
                contentColor = if (item.runtimeConfigured) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(item.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = if (item.ownerApproved) "Owner Approved" else "Awaiting Owner Approval",
                style = MaterialTheme.typography.labelMedium,
                color = if (item.ownerApproved) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
            )
            Switch(
                checked = item.ownerApproved,
                onCheckedChange = onToggleApproval,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("integration_approval_${item.providerKey}")
            )
        }
        if (onOpenMicroworker != null) {
            Spacer(modifier = Modifier.height(6.dp))
            OutlinedButton(
                onClick = onOpenMicroworker,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("integration_open_microworker")
            ) {
                Text("Open Microworker")
            }
        }
    }
}
