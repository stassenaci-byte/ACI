package com.example.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts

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
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Tab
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.network.ComposioConnectedAccountDto
import com.example.core.network.ComposioDiscoveredActionDto
import com.example.core.network.ComposioToolDto
import com.example.core.network.ComposioToolkitDto
import com.example.ui.ComposioReturnedFile
import com.example.ui.ComposioTab
import com.example.ui.ComposioUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposioScreen(
    connectionState: BackendConnectionState,
    state: ComposioUiState,
    onSelectTab: (ComposioTab) -> Unit,
    onRefreshAll: () -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onSearchToolkits: (loadMore: Boolean) -> Unit,
    onTriggerSync: (resumeFromCursor: Boolean) -> Unit,
    onOpenToolkit: (String) -> Unit,
    onCloseToolkit: () -> Unit,
    onInspectTool: (ComposioToolDto) -> Unit,
    onInspectDiscovered: (ComposioDiscoveredActionDto) -> Unit,
    onCloseTool: () -> Unit,
    onActionArgumentsChange: (String) -> Unit,
    onOwnerApprovedChange: (Boolean) -> Unit,
    onExecuteSelectedTool: () -> Unit,
    onDiscoverQueryChange: (String) -> Unit,
    onRunDiscover: () -> Unit,
    onRefreshAccounts: (syncRemote: Boolean) -> Unit,
    onConnectToolkit: (String) -> Unit,
    onDisconnectAccount: (String) -> Unit,
    onRefreshAudit: () -> Unit,
    onNavigateToSettings: () -> Unit,
    onStageFile: (Uri) -> Unit = {},
    onDownloadReturnedFile: (ComposioReturnedFile) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val filePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri -> if (uri != null) onStageFile(uri) }
    var pendingConnectSlug by remember { mutableStateOf<String?>(null) }
    var pendingDisconnectAccount by remember { mutableStateOf<ComposioConnectedAccountDto?>(null) }

    val isConfigured = connectionState !is BackendConnectionState.NotConfigured

    if (pendingConnectSlug != null) {
        val slug = pendingConnectSlug!!
        AlertDialog(
            onDismissRequest = { pendingConnectSlug = null },
            title = { Text("Authorize $slug?") },
            text = {
                Text(
                    "ACI never auto-connects external accounts. Confirm to request an authorization link for '$slug' through the Worker. You will finish signing in inside your browser."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        pendingConnectSlug = null
                        onConnectToolkit(slug)
                    },
                    modifier = Modifier.testTag("composio_confirm_connect_button")
                ) {
                    Text("Request Link")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingConnectSlug = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (pendingDisconnectAccount != null) {
        val acc = pendingDisconnectAccount!!
        AlertDialog(
            onDismissRequest = { pendingDisconnectAccount = null },
            title = { Text("Disconnect ${acc.toolkitSlug}?") },
            text = {
                Text("This marks the connection as revoked inside ACI. You can also revoke access in your Composio dashboard.")
            },
            confirmButton = {
                Button(
                    onClick = {
                        pendingDisconnectAccount = null
                        onDisconnectAccount(acc.id)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = StatusError),
                    modifier = Modifier.testTag("composio_confirm_disconnect_button")
                ) {
                    Text("Disconnect")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDisconnectAccount = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier
                .widthIn(max = 760.dp)
                .fillMaxSize()
        ) {
            if (!isConfigured) {
                Box(modifier = Modifier.padding(16.dp)) {
                    HonestStateCard(
                        icon = Icons.Outlined.Extension,
                        title = "Backend not configured",
                        body = "Configure your ACI test Worker URL and sign in to discover and operate Composio connectors.",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "composio_not_configured_action",
                        modifier = Modifier.testTag("composio_not_configured_card")
                    )
                }
                return@Column
            }

            // Header summary card
            Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Icon(Icons.Outlined.Extension, contentDescription = null, tint = AciBlueBright)
                                Text(
                                    text = "Composio Connectors",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = MaterialTheme.colorScheme.onBackground
                                )
                            }
                            Spacer(modifier = Modifier.height(4.dp))
                            val counts = state.status?.counts
                            Text(
                                text = if (state.status?.configured == true) {
                                    "${counts?.toolkitsTotal ?: 0} toolkits · ${counts?.toolsTotal ?: 0} actions · ${counts?.activeAccountsTotal ?: 0} authorized"
                                } else {
                                    state.status?.note ?: "Worker secret status not yet loaded."
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefreshAll,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("composio_refresh_button")
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh Composio status", tint = AciBlueBright)
                        }
                    }

                    Spacer(modifier = Modifier.height(8.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        val configured = state.status?.configured == true
                        StatusPill(
                            label = if (configured) "API KEY READY" else "NOT CONFIGURED",
                            dotColor = if (configured) StatusVerified else StatusWarning,
                            containerColor = if (configured) StatusVerifiedContainer else StatusWarningContainer,
                            contentColor = if (configured) StatusVerified else StatusWarning
                        )
                        StatusPill(
                            label = "NO AUTO-CONNECT",
                            dotColor = StatusIdle,
                            containerColor = StatusIdleContainer,
                            contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        StatusPill(
                            label = "DRIVE UNCHANGED",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                    }
                }
            }

            ScrollableTabRow(
                selectedTabIndex = state.selectedTab.ordinal,
                edgePadding = 16.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                ComposioTab.entries.forEach { tab ->
                    Tab(
                        selected = state.selectedTab == tab,
                        onClick = { onSelectTab(tab) },
                        text = { Text(tab.label) },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("composio_tab_${tab.name.lowercase()}")
                    )
                }
            }

            if (state.errorMessage != null) {
                Box(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    AciCard(elevated = true) {
                        Text(
                            text = state.errorMessage,
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusError
                        )
                    }
                }
            }

            if (state.selectedTool != null) {
                ToolInspectorAndExecuteView(
                    tool = state.selectedTool,
                    state = state,
                    onBack = onCloseTool,
                    onArgsChange = onActionArgumentsChange,
                    onApprovedChange = onOwnerApprovedChange,
                    onExecute = onExecuteSelectedTool,
                    onPickFile = { filePicker.launch(arrayOf("*/*")) },
                    onDownloadReturnedFile = onDownloadReturnedFile
                )
            } else {
                when (state.selectedTab) {
                    ComposioTab.CATALOG -> CatalogTabContent(
                        state = state,
                        onSearchQueryChange = onSearchQueryChange,
                        onSearch = onSearchToolkits,
                        onTriggerSync = onTriggerSync,
                        onOpenToolkit = onOpenToolkit,
                        onCloseToolkit = onCloseToolkit,
                        onInspectTool = onInspectTool,
                        onRequestConnect = { slug -> pendingConnectSlug = slug }
                    )
                    ComposioTab.DISCOVER -> DiscoverTabContent(
                        state = state,
                        onQueryChange = onDiscoverQueryChange,
                        onRunDiscover = onRunDiscover,
                        onInspectDiscovered = onInspectDiscovered,
                        onRequestConnect = { slug -> pendingConnectSlug = slug }
                    )
                    ComposioTab.ACCOUNTS -> AccountsTabContent(
                        state = state,
                        onRefreshAccounts = onRefreshAccounts,
                        onRequestDisconnect = { acc -> pendingDisconnectAccount = acc }
                    )
                    ComposioTab.AUDIT -> AuditTabContent(
                        state = state,
                        onRefreshAudit = onRefreshAudit
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CatalogTabContent(
    state: ComposioUiState,
    onSearchQueryChange: (String) -> Unit,
    onSearch: (loadMore: Boolean) -> Unit,
    onTriggerSync: (resumeFromCursor: Boolean) -> Unit,
    onOpenToolkit: (String) -> Unit,
    onCloseToolkit: () -> Unit,
    onInspectTool: (ComposioToolDto) -> Unit,
    onRequestConnect: (String) -> Unit
) {
    val selected = state.selectedToolkitDetail
    if (selected != null) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            item(key = "toolkit_detail_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.weight(1f)
                        ) {
                            IconButton(
                                onClick = onCloseToolkit,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("composio_toolkit_back_button")
                            ) {
                                Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back to toolkits")
                            }
                            Column {
                                Text(selected.toolkit.name, style = MaterialTheme.typography.titleMedium)
                                Text(
                                    "${selected.toolkit.slug} · ${selected.toolsTotal} actions",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                        AccountStatusPill(selected.toolkit.accountStatus)
                    }
                    if (selected.toolkit.description.isNotBlank()) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(selected.toolkit.description, style = MaterialTheme.typography.bodySmall)
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    OutlinedButton(
                        onClick = { onRequestConnect(selected.toolkit.slug) },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("composio_connect_toolkit_button")
                    ) {
                        Icon(Icons.Outlined.Link, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Authorize ${selected.toolkit.name}")
                    }
                }
            }

            if (selected.tools.isEmpty()) {
                item(key = "toolkit_empty_tools") {
                    HonestStateCard(
                        icon = Icons.Outlined.Extension,
                        title = "No actions indexed yet",
                        body = "Sync actions for this toolkit to inspect its parameters and risk levels."
                    )
                }
            } else {
                items(selected.tools, key = { it.slug }) { tool ->
                    AciCard(
                        modifier = Modifier
                            .clickable { onInspectTool(tool) }
                            .testTag("composio_tool_${tool.slug}")
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = tool.name,
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.weight(1f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            RiskPill(tool.riskLevel)
                        }
                        Text(
                            text = tool.slug,
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (tool.description.isNotBlank()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = tool.description,
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (tool.requiredParams.isNotEmpty()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Required: ${tool.requiredParams.joinToString(", ")}",
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright
                            )
                        }
                    }
                }
            }
        }
        return
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "catalog_sync_controls") {
            AciCard {
                val latest = state.lastSyncResult
                val resumeCursor = latest?.nextCursor ?: state.status?.latestSyncRun?.nextCursor
                Text("Catalogue Sync", style = MaterialTheme.typography.titleSmall)
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = latest?.note
                        ?: state.status?.latestSyncRun?.let {
                            "Last sync: ${it.status} (${it.toolkitsStored} new / ${it.toolkitsUpdated} updated toolkits, ${it.actionsStored} new actions)"
                        }
                        ?: "No sync recorded yet. Sync indexes available connectors without connecting accounts.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(modifier = Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = { onTriggerSync(false) },
                        enabled = !state.isSyncing,
                        colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("composio_sync_button")
                    ) {
                        if (state.isSyncing) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Outlined.Sync, contentDescription = null, modifier = Modifier.size(18.dp))
                        }
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(if (state.isSyncing) "Syncing..." else "Sync Catalogue")
                    }
                    if (!resumeCursor.isNullOrBlank()) {
                        OutlinedButton(
                            onClick = { onTriggerSync(true) },
                            enabled = !state.isSyncing,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("composio_resume_sync_button")
                        ) {
                            Text("Resume Partial Sync")
                        }
                    }
                }
            }
        }

        item(key = "catalog_search_bar") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = state.searchQuery,
                    onValueChange = onSearchQueryChange,
                    label = { Text("Search toolkits") },
                    singleLine = true,
                    modifier = Modifier
                        .weight(1f)
                        .testTag("composio_search_input")
                )
                Button(
                    onClick = { onSearch(false) },
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("composio_search_button")
                ) {
                    Icon(Icons.Outlined.Search, contentDescription = "Search")
                }
            }
        }

        if (state.isLoading && state.toolkits.isEmpty()) {
            item(key = "catalog_loading") {
                Box(modifier = Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }
        } else if (state.toolkits.isEmpty()) {
            item(key = "catalog_empty") {
                HonestStateCard(
                    icon = Icons.Outlined.Extension,
                    title = "No indexed toolkits",
                    body = "Sync the Composio catalogue once COMPOSIO_API_KEY is configured on the test Worker."
                )
            }
        } else {
            items(state.toolkits, key = { it.slug }) { tk ->
                ToolkitRowCard(toolkit = tk, onClick = { onOpenToolkit(tk.slug) })
            }
            if (state.hasMoreToolkits) {
                item(key = "catalog_load_more") {
                    OutlinedButton(
                        onClick = { onSearch(true) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .minimumInteractiveComponentSize()
                            .testTag("composio_load_more_button")
                    ) {
                        Text("Load more (${state.toolkits.size}/${state.toolkitsTotal})")
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolkitRowCard(toolkit: ComposioToolkitDto, onClick: () -> Unit) {
    AciCard(
        modifier = Modifier
            .clickable(onClick = onClick)
            .testTag("composio_toolkit_${toolkit.slug}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(toolkit.name, style = MaterialTheme.typography.titleSmall)
                Text(
                    text = "${toolkit.slug} · ${toolkit.toolsCount} actions",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            AccountStatusPill(toolkit.accountStatus)
        }
        if (toolkit.description.isNotBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = toolkit.description,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DiscoverTabContent(
    state: ComposioUiState,
    onQueryChange: (String) -> Unit,
    onRunDiscover: () -> Unit,
    onInspectDiscovered: (ComposioDiscoveredActionDto) -> Unit,
    onRequestConnect: (String) -> Unit
) {
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "discover_input_card") {
            AciCard {
                Text("Natural-Language Capability Discovery", style = MaterialTheme.typography.titleSmall)
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Describe what you need (e.g., \"update a spreadsheet\", \"send a Slack message\", \"create a GitHub issue\").",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedTextField(
                    value = state.discoverQuery,
                    onValueChange = onQueryChange,
                    label = { Text("What do you want to automate?") },
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("composio_discover_input")
                )
                Spacer(modifier = Modifier.height(8.dp))
                Button(
                    onClick = onRunDiscover,
                    enabled = !state.isDiscovering,
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("composio_discover_button")
                ) {
                    Text(if (state.isDiscovering) "Searching..." else "Discover Actions")
                }
            }
        }

        val result = state.discoverResult
        if (result != null) {
            if (result.matchingActions.isEmpty()) {
                item(key = "discover_empty") {
                    HonestStateCard(
                        icon = Icons.Outlined.Search,
                        title = "No matching actions",
                        body = result.note
                    )
                }
            } else {
                items(result.matchingActions, key = { it.slug }) { action ->
                    AciCard(
                        modifier = Modifier
                            .clickable { onInspectDiscovered(action) }
                            .testTag("composio_discovered_${action.slug}")
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = action.name,
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.weight(1f)
                            )
                            RiskPill(action.riskLevel)
                        }
                        Text(
                            text = "${action.slug} · ${action.toolkitSlug}",
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (action.description.isNotBlank()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(action.description, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            AccountStatusPill(action.accountStatus)
                            if (action.authorizationRequired) {
                                OutlinedButton(
                                    onClick = { onRequestConnect(action.toolkitSlug) },
                                    modifier = Modifier.minimumInteractiveComponentSize()
                                ) {
                                    Text("Authorize ${action.toolkitSlug}")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccountsTabContent(
    state: ComposioUiState,
    onRefreshAccounts: (syncRemote: Boolean) -> Unit,
    onRequestDisconnect: (ComposioConnectedAccountDto) -> Unit
) {
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "accounts_header") {
            AciCard {
                Text("Connected Accounts", style = MaterialTheme.typography.titleSmall)
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Only accounts you explicitly authorize appear as connected. Catalogue sync never connects accounts.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(modifier = Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { onRefreshAccounts(true) },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("composio_refresh_accounts_remote_button")
                    ) {
                        Text("Sync Existing Status")
                    }
                    OutlinedButton(
                        onClick = { onRefreshAccounts(false) },
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Text("Reload Local")
                    }
                }
            }
        }

        if (state.accounts.isEmpty()) {
            item(key = "accounts_empty") {
                HonestStateCard(
                    icon = Icons.Outlined.Link,
                    title = "No external accounts authorized",
                    body = "Open any toolkit in the Catalogue tab and tap Authorize when you choose to connect an account."
                )
            }
        } else {
            items(state.accounts, key = { it.id }) { acc ->
                AciCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(acc.displayLabel.ifBlank { acc.toolkitSlug }, style = MaterialTheme.typography.titleSmall)
                            Text(
                                text = "${acc.toolkitSlug} · ${acc.authScheme ?: "auth"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        AccountStatusPill(acc.status)
                    }
                    if (acc.status != "revoked") {
                        Spacer(modifier = Modifier.height(8.dp))
                        OutlinedButton(
                            onClick = { onRequestDisconnect(acc) },
                            modifier = Modifier.minimumInteractiveComponentSize()
                        ) {
                            Text("Disconnect")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AuditTabContent(
    state: ComposioUiState,
    onRefreshAudit: () -> Unit
) {
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "audit_header") {
            AciCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Outlined.History, contentDescription = null, tint = AciBlueBright)
                        Text("Execution Audit Log", style = MaterialTheme.typography.titleSmall)
                    }
                    IconButton(
                        onClick = onRefreshAudit,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Icon(Icons.Outlined.Refresh, contentDescription = "Refresh audit log")
                    }
                }
                Text(
                    text = "Secret-free record of executed and blocked Composio actions.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        if (state.auditItems.isEmpty()) {
            item(key = "audit_empty") {
                HonestStateCard(
                    icon = Icons.Outlined.History,
                    title = "No executions recorded",
                    body = "All Composio executions and approval/auth blocks will appear here."
                )
            }
        } else {
            items(state.auditItems, key = { it.id }) { item ->
                AciCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(item.toolSlug, style = MaterialTheme.typography.labelMedium, fontFamily = FontFamily.Monospace)
                        StatusPill(
                            label = item.status.uppercase(),
                            dotColor = if (item.status == "ok") StatusVerified else StatusWarning,
                            containerColor = if (item.status == "ok") StatusVerifiedContainer else StatusWarningContainer,
                            contentColor = if (item.status == "ok") StatusVerified else StatusWarning
                        )
                    }
                    Text(
                        text = "${item.toolkitSlug} · risk=${item.riskLevel} · ${item.durationMs}ms",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (!item.errorMessage.isNullOrBlank()) {
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(item.errorMessage, style = MaterialTheme.typography.bodySmall, color = StatusError)
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolInspectorAndExecuteView(
    tool: ComposioToolDto,
    state: ComposioUiState,
    onBack: () -> Unit,
    onArgsChange: (String) -> Unit,
    onApprovedChange: (Boolean) -> Unit,
    onExecute: () -> Unit,
    onPickFile: () -> Unit,
    onDownloadReturnedFile: (ComposioReturnedFile) -> Unit
) {
    val requiresApproval = tool.riskLevel != "read_only"
    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "tool_header") {
            AciCard(elevated = true) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(tool.name, style = MaterialTheme.typography.titleMedium)
                        Text(
                            tool.slug,
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    RiskPill(tool.riskLevel)
                }
                if (tool.description.isNotBlank()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(tool.description, style = MaterialTheme.typography.bodySmall)
                }
                if (tool.requiredParams.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        "Required: ${tool.requiredParams.joinToString(", ")}",
                        style = MaterialTheme.typography.labelSmall,
                        color = AciBlueBright
                    )
                }
            }
        }

        item(key = "tool_execute_form") {
            AciCard {
                Text("Action Arguments (JSON)", style = MaterialTheme.typography.titleSmall)
                if (state.selectedToolSchemaJson?.contains("file_uploadable") == true) {
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = onPickFile,
                        enabled = !state.isStagingFile && !state.isExecutingAction,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Outlined.Link, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(if (state.isStagingFile) "Staging file..." else "Attach file for this action")
                    }
                    state.stagedFileLabel?.let { label ->
                        Text("Staged: $label", style = MaterialTheme.typography.bodySmall, color = StatusVerified)
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))
                OutlinedTextField(
                    value = state.actionArgumentsJson,
                    onValueChange = onArgsChange,
                    minLines = 4,
                    maxLines = 10,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("composio_execute_args_input")
                )
                if (requiresApproval) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onApprovedChange(!state.ownerApprovedExecution) }
                    ) {
                        Checkbox(
                            checked = state.ownerApprovedExecution,
                            onCheckedChange = onApprovedChange,
                            modifier = Modifier.testTag("composio_owner_approval_checkbox")
                        )
                        Text(
                            text = "I explicitly approve this ${tool.riskLevel} action.",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = onExecute,
                    enabled = !state.isExecutingAction && (!requiresApproval || state.ownerApprovedExecution),
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .fillMaxWidth()
                        .minimumInteractiveComponentSize()
                        .testTag("composio_execute_button")
                ) {
                    Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(if (state.isExecutingAction) "Executing..." else "Execute Action")
                }
            }
        }

        if (!state.lastExecutionResultJson.isNullOrBlank()) {
            item(key = "tool_exec_result") {
                AciCard(elevated = true) {
                    Text("Execution Result", style = MaterialTheme.typography.titleSmall, color = StatusVerified)
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = state.lastExecutionResultJson.take(2000),
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = FontFamily.Monospace
                    )
                    state.lastReturnedFile?.let { file ->
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = { onDownloadReturnedFile(file) },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Icon(Icons.Outlined.Link, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Download ${file.name}")
                        }
                    }
                }
            }
        }

        if (!state.selectedToolSchemaJson.isNullOrBlank()) {
            item(key = "tool_schema_raw") {
                AciCard {
                    Text("Indexed Schema Details", style = MaterialTheme.typography.titleSmall)
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = state.selectedToolSchemaJson.take(2000),
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun AccountStatusPill(status: String) {
    val normalized = status.lowercase()
    val (dot, bg, fg) = when (normalized) {
        "connected" -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
        "pending_auth" -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
        "expired", "revoked", "insufficient_permission" -> Triple(StatusError, StatusErrorContainer, StatusError)
        else -> Triple(StatusIdle, StatusIdleContainer, MaterialTheme.colorScheme.onSurfaceVariant)
    }
    StatusPill(
        label = normalized.replace("_", " ").uppercase(),
        dotColor = dot,
        containerColor = bg,
        contentColor = fg
    )
}

@Composable
private fun RiskPill(riskLevel: String) {
    val normalized = riskLevel.lowercase()
    val (dot, bg, fg) = when (normalized) {
        "read_only" -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
        "destructive", "financial_or_external_send" -> Triple(StatusError, StatusErrorContainer, StatusError)
        else -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
    }
    StatusPill(
        label = normalized.replace("_", " ").uppercase(),
        dotColor = dot,
        containerColor = bg,
        contentColor = fg
    )
}
