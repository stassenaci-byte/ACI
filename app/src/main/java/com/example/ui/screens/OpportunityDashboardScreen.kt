package com.example.ui.screens

import android.Manifest
import android.os.Build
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WorkOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.model.DiscoveredOpportunity
import com.example.core.model.OpportunityPlatformItem
import com.example.core.model.OpportunityUiState
import com.example.core.notifications.OpportunityNotifier
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class OppSectionTab(val label: String, val tag: String) {
    Feed("Feed", "feed"),
    Monitor("Monitor", "monitor"),
    Platforms("Platforms", "platforms"),
    Alerts("Alerts", "alerts")
}

private val FILTER_CHIPS = listOf(
    "all" to "All",
    "namibia" to "Namibia / Intl",
    "worldwide" to "Worldwide",
    "high_pay" to "Highest Pay",
    "saved" to "Saved",
    "active" to "In Progress",
    "submitted" to "Pending",
    "approved" to "Approved"
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OpportunityDashboardScreen(
    connectionState: BackendConnectionState,
    state: OpportunityUiState,
    onRefresh: () -> Unit,
    onFilterChipChange: (String) -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onSearchSubmit: () -> Unit,
    onRunMonitorNow: () -> Unit,
    onSaveMonitorSettings: (enabled: Boolean, intervalMinutes: Int, minRewardUsd: Double, notifyNamibiaOnly: Boolean, notifyMinRewardUsd: Double) -> Unit,
    onTogglePlatformEnabled: (String, Boolean) -> Unit,
    onOpenDetail: (String) -> Unit,
    onCloseDetail: () -> Unit,
    onImportListing: (String, String, String, Double?, String?, String?, String) -> Unit,
    onUpdateWorkflow: (String, String, Int?, Double?, String?) -> Unit,
    onAddEvidence: (String, String, String, String?) -> Unit,
    onMarkAllAlertsRead: () -> Unit,
    onCheckImagesForTask: (String, String) -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    var activeTab by remember { mutableStateOf(OppSectionTab.Feed) }
    var showImportDialog by remember { mutableStateOf(false) }
    var hasNotifPermission by remember { mutableStateOf(OpportunityNotifier.hasNotificationPermission(context)) }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> hasNotifPermission = granted }

    val isConfigured = connectionState !is BackendConnectionState.NotConfigured
    val d = state.dashboard

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.widthIn(max = 760.dp).fillMaxSize().testTag("opp_dashboard_list")
        ) {
            // Header & Strictly Separated Earnings Summary
            item(key = "opp_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Earnings & Task Intelligence",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Text(
                                text = "Worldwide public discovery, transparent ranking, and honest payout tracking.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefresh,
                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_refresh_button")
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh dashboard", tint = AciBlueBright)
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    // Strict Confirmed vs Pending vs Estimated split
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        StatusPill(
                            label = String.format(Locale.US, "CONFIRMED: $%.2f", d.confirmedEarningsUsd),
                            dotColor = StatusVerified,
                            containerColor = StatusVerifiedContainer,
                            contentColor = StatusVerified
                        )
                        StatusPill(
                            label = String.format(Locale.US, "PENDING: $%.2f", d.pendingRewardsUsd),
                            dotColor = StatusWarning,
                            containerColor = StatusWarningContainer,
                            contentColor = StatusWarning
                        )
                        StatusPill(
                            label = String.format(Locale.US, "EST. PIPELINE: $%.2f", d.estimatedPipelineRewardsUsd),
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        MetricText("Available", "${d.totalAvailable}")
                        MetricText("New 24h", "${d.newLast24h}")
                        MetricText("Namibia/Intl", "${d.namibiaEligibleCount}")
                        MetricText("Saved", "${d.savedCount}")
                        MetricText("Approved", "${d.approvedCount}")
                        MetricText("Rejected", "${d.rejectedCount}")
                        MetricText("Time", "${d.totalTimeSpentMinutes}m")
                        d.realizedUsdPerHour?.let { MetricText("Realized/hr", String.format(Locale.US, "$%.2f", it)) }
                    }
                    if (d.currencyNote.isNotBlank()) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = d.currencyNote,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = { showImportDialog = true },
                            enabled = isConfigured,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_import_button")
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Import Task")
                        }
                        OutlinedButton(
                            onClick = onRunMonitorNow,
                            enabled = isConfigured && !state.isRunningMonitor,
                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_run_monitor_button")
                        ) {
                            if (state.isRunningMonitor) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                            }
                            Spacer(modifier = Modifier.size(6.dp))
                            Text(if (state.isRunningMonitor) "Checking..." else "Check Now")
                        }
                    }
                }
            }

            // Section Tabs
            item(key = "opp_tabs") {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(OppSectionTab.entries, key = { it.name }) { tab ->
                        val label = if (tab == OppSectionTab.Alerts && d.unreadAlertsCount > 0) {
                            "${tab.label} (${d.unreadAlertsCount})"
                        } else {
                            tab.label
                        }
                        FilterChip(
                            selected = activeTab == tab,
                            onClick = { activeTab = tab },
                            label = { Text(label) },
                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_tab_${tab.tag}")
                        )
                    }
                }
            }

            if (!isConfigured) {
                item(key = "opp_unlinked") {
                    HonestStateCard(
                        icon = Icons.Outlined.WorkOutline,
                        title = "Backend Not Configured",
                        body = "Connect your Cloudflare Worker in Settings to enable discovery, monitoring, and earnings tracking.",
                        badgeLabel = "UNLINKED",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "opp_open_settings"
                    )
                }
            } else if (state.errorMessage != null) {
                item(key = "opp_err") {
                    HonestStateCard(
                        icon = Icons.Outlined.WarningAmber,
                        title = "Sync Error",
                        body = state.errorMessage,
                        badgeLabel = "ERROR",
                        actionLabel = "Retry",
                        onActionClick = onRefresh,
                        actionTestTag = "opp_retry_button"
                    )
                }
            }

            if (isConfigured) {
                when (activeTab) {
                    OppSectionTab.Feed -> {
                        item(key = "opp_search_filters") {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedTextField(
                                    value = state.searchQuery,
                                    onValueChange = onSearchQueryChange,
                                    placeholder = { Text("Search tasks, platforms, categories...") },
                                    singleLine = true,
                                    trailingIcon = {
                                        IconButton(
                                            onClick = onSearchSubmit,
                                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_search_submit")
                                        ) {
                                            Icon(Icons.Outlined.Search, contentDescription = "Search listings")
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth().testTag("opp_search_input")
                                )
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    items(FILTER_CHIPS, key = { it.first }) { (key, label) ->
                                        FilterChip(
                                            selected = state.activeFilterChip == key,
                                            onClick = { onFilterChipChange(key) },
                                            label = { Text(label) },
                                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_filter_$key")
                                        )
                                    }
                                }
                            }
                        }

                        if (state.isLoading && state.opportunities.isEmpty()) {
                            item(key = "opp_loading") {
                                AciCard {
                                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = AciBluePrimary)
                                        Text("Loading ranked opportunities...")
                                    }
                                }
                            }
                        } else if (state.opportunities.isEmpty()) {
                            item(key = "opp_empty") {
                                HonestStateCard(
                                    icon = Icons.Outlined.WorkOutline,
                                    title = "No Opportunities Yet",
                                    body = "Press Check Now to fetch free public remote feeds (Remotive & Arbeitnow), or tap Import Task to rank a pasted listing from Microworker or another platform.",
                                    badgeLabel = "EMPTY",
                                    actionLabel = "Check Now",
                                    onActionClick = onRunMonitorNow,
                                    actionTestTag = "opp_empty_check_now"
                                )
                            }
                        } else {
                            items(state.opportunities, key = { it.id }) { item ->
                                OpportunityRowCard(item = item, onClick = { onOpenDetail(item.id) })
                            }
                        }
                    }

                    OppSectionTab.Monitor -> {
                        item(key = "opp_monitor_card") {
                            val s = state.monitorSettings
                            var enabled by remember(s.enabled) { mutableStateOf(s.enabled) }
                            var intervalText by remember(s.intervalMinutes) { mutableStateOf(s.intervalMinutes.toString()) }
                            var minRewardText by remember(s.notifyMinRewardUsd) { mutableStateOf(s.notifyMinRewardUsd.toString()) }
                            var namibiaOnly by remember(s.notifyNamibiaOnly) { mutableStateOf(s.notifyNamibiaOnly) }

                            AciCard {
                                Text("Continuous Monitoring", style = MaterialTheme.typography.titleMedium)
                                Spacer(modifier = Modifier.height(6.dp))
                                Text(
                                    text = "Last check: ${formatEpoch(s.lastRunAt)}\n" +
                                        "Next check: ${formatEpoch(s.nextRunAt)}\n" +
                                        "Sources checked: ${s.lastSourcesChecked} • Discovered: ${s.lastDiscoveredCount}" +
                                        (s.lastError?.let { "\nLast error: $it" } ?: ""),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Spacer(modifier = Modifier.height(10.dp))
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text("Scheduled monitoring enabled", style = MaterialTheme.typography.bodyMedium)
                                    Switch(checked = enabled, onCheckedChange = { enabled = it })
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text("Alert Namibia / Intl only", style = MaterialTheme.typography.bodyMedium)
                                    Switch(checked = namibiaOnly, onCheckedChange = { namibiaOnly = it })
                                }
                                Spacer(modifier = Modifier.height(6.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedTextField(
                                        value = intervalText,
                                        onValueChange = { intervalText = it.filter(Char::isDigit).take(4) },
                                        label = { Text("Interval (min)") },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f)
                                    )
                                    OutlinedTextField(
                                        value = minRewardText,
                                        onValueChange = { minRewardText = it.filter { ch -> ch.isDigit() || ch == '.' }.take(6) },
                                        label = { Text("Alert min $") },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                Spacer(modifier = Modifier.height(8.dp))
                                Button(
                                    onClick = {
                                        onSaveMonitorSettings(
                                            enabled,
                                            (intervalText.toIntOrNull() ?: 60).coerceIn(15, 1440),
                                            s.minRewardUsd,
                                            namibiaOnly,
                                            minRewardText.toDoubleOrNull() ?: 1.0
                                        )
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                                    modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_save_monitor")
                                ) { Text("Save Schedule") }
                            }
                        }

                        if (state.recentRuns.isNotEmpty()) {
                            item(key = "opp_runs_title") {
                                Text("Recent Runs", style = MaterialTheme.typography.titleSmall)
                            }
                            items(state.recentRuns, key = { it.id }) { run ->
                                AciCard {
                                    Text(
                                        text = "${run.triggerSource.uppercase(Locale.US)} • ${run.status.uppercase(Locale.US)} • ${formatEpoch(run.startedAt)}",
                                        style = MaterialTheme.typography.labelLarge
                                    )
                                    Text(
                                        text = "Sources: ${run.sourcesChecked}, fetched: ${run.fetchedCount}, new: ${run.newCount}, updated: ${run.updatedCount}, alerts: ${run.alertsCreated}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    run.errorSummary?.let {
                                        Text(it, style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                                    }
                                }
                            }
                        }
                    }

                    OppSectionTab.Platforms -> {
                        items(state.platforms, key = { it.platformKey }) { plat ->
                            PlatformRegistryCard(plat = plat, onToggle = { onTogglePlatformEnabled(plat.platformKey, it) })
                        }
                    }

                    OppSectionTab.Alerts -> {
                        item(key = "opp_notif_perm") {
                            AciCard {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Icon(Icons.Outlined.NotificationsActive, contentDescription = null, tint = AciBlueBright)
                                    Text("Android Alerts", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                                    if (state.alerts.any { !it.isRead }) {
                                        TextButton(
                                            onClick = onMarkAllAlertsRead,
                                            modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_mark_alerts_read")
                                        ) { Text("Mark Read") }
                                    }
                                }
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotifPermission) {
                                    Spacer(modifier = Modifier.height(6.dp))
                                    OutlinedButton(
                                        onClick = { permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) },
                                        modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_enable_notif_perm")
                                    ) { Text("Enable Phone Notifications") }
                                }
                            }
                        }

                        if (state.alerts.isEmpty()) {
                            item(key = "opp_no_alerts") {
                                AciCard {
                                    Text("No opportunity alerts yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        } else {
                            items(state.alerts, key = { it.id }) { alert ->
                                AciCard(elevated = !alert.isRead) {
                                    Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                        Text(alert.title, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                                        StatusPill(
                                            label = if (alert.isRead) "READ" else "NEW",
                                            dotColor = if (alert.isRead) AciBlueBright else StatusVerified,
                                            containerColor = if (alert.isRead) AciBlueContainer else StatusVerifiedContainer,
                                            contentColor = if (alert.isRead) AciBlueBright else StatusVerified
                                        )
                                    }
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(alert.body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    state.selectedDetail?.let { detail ->
        OpportunityDetailDialog(
            detail = detail,
            isUpdating = state.isUpdatingItem,
            onDismiss = onCloseDetail,
            onUpdateWorkflow = onUpdateWorkflow,
            onAddEvidence = onAddEvidence,
            onCheckImages = { title, instructions ->
                onCloseDetail()
                onCheckImagesForTask(title, instructions)
            }
        )
    }

    if (showImportDialog) {
        ImportOpportunityDialog(
            isImporting = state.isImporting,
            onDismiss = { showImportDialog = false },
            onImport = onImportListing
        )
    }
}

@Composable
private fun MetricText(label: String, value: String) {
    Column {
        Text(value, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onBackground)
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OpportunityRowCard(item: DiscoveredOpportunity, onClick: () -> Unit) {
    AciCard(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .testTag("opp_card_${item.id}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onBackground)
                Text(
                    text = "${item.platformKey} • ${item.category.replace('_', ' ')} • ${item.difficulty}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            StatusPill(
                label = "RANK ${String.format(Locale.US, "%.0f", item.rankScore)}",
                dotColor = if (item.rankScore >= 65) StatusVerified else AciBlueBright,
                containerColor = if (item.rankScore >= 65) StatusVerifiedContainer else AciBlueContainer,
                contentColor = if (item.rankScore >= 65) StatusVerified else AciBlueBright
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            val payLabel = item.rewardUsd?.let { String.format(Locale.US, "$%.2f", it) } ?: "Pay unlisted"
            val estLabel = if (item.estMinutesMin != null && item.estMinutesMax != null) {
                "Est. ${item.estMinutesMin}-${item.estMinutesMax}m"
            } else {
                "Est. unknown"
            }
            Text("$payLabel • $estLabel", style = MaterialTheme.typography.bodySmall, color = AciBlueBright)
            if (item.namibiaEligibility == "eligible" || item.namibiaEligibility == "likely_international") {
                StatusPill("INTL/NA", StatusVerified, StatusVerifiedContainer, StatusVerified)
            } else if (item.namibiaEligibility == "ineligible") {
                StatusPill("RESTRICTED", StatusError, StatusErrorContainer, StatusError)
            }
            if (item.riskFlags.isNotEmpty()) {
                StatusPill("REVIEW", StatusWarning, StatusWarningContainer, StatusWarning)
            }
            if (item.workflowState != "discovered") {
                StatusPill(item.workflowState.uppercase(Locale.US), AciBlueBright, AciBlueContainer, AciBlueBright)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlatformRegistryCard(plat: OpportunityPlatformItem, onToggle: (Boolean) -> Unit) {
    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(plat.displayName, style = MaterialTheme.typography.titleSmall)
                Text(
                    text = plat.accessMode.replace('_', ' ').uppercase(Locale.US),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (plat.workerListingApiSupported) StatusVerified else StatusWarning
                )
            }
            Switch(checked = plat.enabled, onCheckedChange = onToggle)
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(plat.namibiaAccessNote, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Min withdrawal: ${plat.minWithdrawalNote}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Automation: ${plat.automationRestrictions}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        plat.lastError?.let {
            Text("Last error: $it", style = MaterialTheme.typography.bodySmall, color = StatusWarning)
        }
    }
}

private fun formatEpoch(ms: Long?): String {
    if (ms == null || ms <= 0L) return "Not yet"
    return SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).apply {
        timeZone = java.util.TimeZone.getTimeZone("UTC")
    }.format(Date(ms)) + " UTC"
}
