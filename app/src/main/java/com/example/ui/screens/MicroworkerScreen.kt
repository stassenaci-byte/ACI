package com.example.ui.screens

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WorkOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import com.example.core.model.BackendConnectionState
import com.example.core.model.MicroworkerRestAuthStatus
import com.example.core.model.MicroworkerTaskAnalysisItem
import com.example.core.model.MicroworkerUiState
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

private const val MICROWORKER_WEB_URL = "https://microworker.app/"

enum class MicroworkerTab(val label: String, val tag: String) {
    Overview("Overview", "overview"),
    Tasks("Tasks", "tasks"),
    Subs("Subs", "subs"),
    Usage("Usage", "usage"),
    Assist("Worker Assist", "assist"),
    McpEmployer("MCP Employer", "mcp")
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MicroworkerScreen(
    connectionState: BackendConnectionState,
    state: MicroworkerUiState,
    onRefresh: () -> Unit,
    onAssistTitleChange: (String) -> Unit,
    onAssistSourceUrlChange: (String) -> Unit = {},
    onAssistRewardChange: (String) -> Unit,
    onAssistProofTypeChange: (String) -> Unit,
    onAssistInstructionsChange: (String) -> Unit,
    onAnalyzePastedTask: () -> Unit,
    onProofDraftChange: (String) -> Unit,
    onToggleOwnerReviewed: (Boolean) -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToOpportunities: () -> Unit = {},
    onCheckImagesForTask: (title: String, instructions: String) -> Unit = { _, _ -> },
    onSendTaskToPipeline: (title: String, instructions: String, rewardUsd: Double?, proofType: String, sourceUrl: String?) -> Unit = { _, _, _, _, _ -> },
    mcpState: com.example.core.model.MicroworkerMcpUiState = com.example.core.model.MicroworkerMcpUiState(),
    onMcpRefreshStatus: () -> Unit = {},
    onMcpDiscoverTools: () -> Unit = {},
    onMcpLoadAccount: () -> Unit = {},
    onMcpLoadTasks: () -> Unit = {},
    onMcpLoadProofs: () -> Unit = {},
    onMcpGoalChange: (String) -> Unit = {},
    onMcpWorkersChange: (String) -> Unit = {},
    onMcpUnitRewardCentsChange: (String) -> Unit = {},
    onMcpBuildDraft: () -> Unit = {},
    onMcpPreviewDraft: () -> Unit = {},
    onMcpSaveFreeDraft: () -> Unit = {},
    onMcpPrepareAction: (toolName: String, args: org.json.JSONObject, approvedTotalMinor: Int?) -> Unit = { _, _, _ -> },
    onMcpProofTaskTitleChange: (String) -> Unit = {},
    onMcpProofRequirementsChange: (String) -> Unit = {},
    onMcpProofWorkerTextChange: (String) -> Unit = {},
    onMcpProofWorkerLinksChange: (String) -> Unit = {},
    onMcpAnalyzeProof: () -> Unit = {},
    onMcpConfirmPendingAction: (Boolean) -> Unit = {},
    onMcpDismissPendingConfirmation: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val isBackendConfigured = connectionState !is BackendConnectionState.NotConfigured
    var selectedTab by remember { mutableStateOf(MicroworkerTab.Overview) }

    val openBrowser: () -> Unit = {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(MICROWORKER_WEB_URL))
        runCatching { context.startActivity(intent) }
    }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
                .testTag("microworker_list")
        ) {
            item(key = "mw_header") {
                MicroworkerHeaderCard(
                    isBackendConfigured = isBackendConfigured,
                    state = state,
                    onRefresh = onRefresh
                )
            }

            item(key = "mw_capabilities") {
                CapabilityDistinctionCard(
                    state = state,
                    onOpenBrowser = openBrowser,
                    onOpenOpportunities = onNavigateToOpportunities
                )
            }

            item(key = "mw_tabs") {
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("microworker_tabs_row")
                ) {
                    items(MicroworkerTab.entries, key = { it.name }) { tab ->
                        FilterChip(
                            selected = selectedTab == tab,
                            onClick = { selectedTab = tab },
                            label = { Text(tab.label) },
                            modifier = Modifier
                                .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                .testTag("microworker_tab_${tab.tag}")
                        )
                    }
                }
            }

            if (selectedTab == MicroworkerTab.McpEmployer) {
                item(key = "mw_mcp_employer") {
                    MicroworkerMcpSection(
                        isBackendConfigured = isBackendConfigured,
                        state = mcpState,
                        onRefreshStatus = onMcpRefreshStatus,
                        onDiscoverTools = onMcpDiscoverTools,
                        onLoadAccount = onMcpLoadAccount,
                        onLoadTasks = onMcpLoadTasks,
                        onLoadProofs = onMcpLoadProofs,
                        onGoalChange = onMcpGoalChange,
                        onWorkersChange = onMcpWorkersChange,
                        onUnitRewardCentsChange = onMcpUnitRewardCentsChange,
                        onBuildAssistedDraft = onMcpBuildDraft,
                        onPreviewDraft = onMcpPreviewDraft,
                        onSaveFreeDraft = onMcpSaveFreeDraft,
                        onPrepareAction = onMcpPrepareAction,
                        onProofTaskTitleChange = onMcpProofTaskTitleChange,
                        onProofRequirementsChange = onMcpProofRequirementsChange,
                        onProofWorkerTextChange = onMcpProofWorkerTextChange,
                        onProofWorkerLinksChange = onMcpProofWorkerLinksChange,
                        onAnalyzeProof = onMcpAnalyzeProof,
                        onConfirmPendingAction = onMcpConfirmPendingAction,
                        onDismissPendingConfirmation = onMcpDismissPendingConfirmation,
                        onNavigateToSettings = onNavigateToSettings
                    )
                }
            } else if (selectedTab == MicroworkerTab.Assist) {
                item(key = "mw_assist") {
                    MicroworkerAssistSection(
                        state = state,
                        isBackendConfigured = isBackendConfigured,
                        onTitleChange = onAssistTitleChange,
                        onSourceUrlChange = onAssistSourceUrlChange,
                        onRewardChange = onAssistRewardChange,
                        onProofTypeChange = onAssistProofTypeChange,
                        onInstructionsChange = onAssistInstructionsChange,
                        onAnalyzeClick = onAnalyzePastedTask,
                        onProofDraftChange = onProofDraftChange,
                        onToggleReviewed = onToggleOwnerReviewed,
                        onOpenBrowser = openBrowser,
                        onCheckImagesClick = {
                            onCheckImagesForTask(state.assistTitle, state.assistInstructions)
                        },
                        onSendToPipelineClick = {
                            onSendTaskToPipeline(
                                state.assistTitle.trim(),
                                state.assistInstructions.trim(),
                                state.assistRewardText.toDoubleOrNull(),
                                state.assistProofType,
                                state.assistSourceUrl.trim().takeIf { it.isNotEmpty() }
                            )
                        }
                    )
                }
            } else if (!isBackendConfigured) {
                item(key = "mw_unlinked") {
                    HonestStateCard(
                        icon = Icons.Outlined.CloudOff,
                        title = "Backend Not Configured",
                        body = "Configure your Cloudflare Worker URL in Settings to inspect Microworker safely via the server-side GET-only connector.",
                        badgeLabel = "UNLINKED",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "microworker_open_settings"
                    )
                }
            } else if (!state.isConfigured) {
                item(key = "mw_key_missing") {
                    HonestStateCard(
                        icon = Icons.Outlined.Shield,
                        title = "Microworker Key Not Set",
                        body = "The Worker does not have MICROWORKER_API_KEY configured yet. Set the secret server-side in Cloudflare and press Refresh. No balances or tasks are fabricated.",
                        badgeLabel = "NOT CONFIGURED",
                        actionLabel = "Retry Sync",
                        onActionClick = onRefresh,
                        actionTestTag = "microworker_retry_missing_key",
                        modifier = Modifier.testTag("microworker_key_missing_card")
                    )
                }
            } else if (state.isLoading && state.lastSyncedAtMillis == null) {
                item(key = "mw_loading") {
                    AciCard(modifier = Modifier.testTag("microworker_loading_card")) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = AciBluePrimary)
                            Text("Syncing Microworker read-only endpoints...")
                        }
                    }
                }
            } else {
                when (selectedTab) {
                    MicroworkerTab.McpEmployer -> Unit
                    MicroworkerTab.Overview -> {
                        item(key = "mw_overview") {
                            OverviewSection(state = state, onRefresh = onRefresh)
                        }
                    }
                    MicroworkerTab.Tasks -> {
                        if (state.tasksError != null) {
                            item(key = "mw_tasks_err") {
                                HonestStateCard(
                                    icon = Icons.Outlined.WorkOutline,
                                    title = "Tasks Unavailable",
                                    body = state.tasksError,
                                    badgeLabel = "ERROR",
                                    actionLabel = "Retry",
                                    onActionClick = onRefresh,
                                    isError = true
                                )
                            }
                        } else if (state.tasks.isEmpty()) {
                            item(key = "mw_tasks_empty") {
                                HonestStateCard(
                                    icon = Icons.Outlined.WorkOutline,
                                    title = "No API Tasks Returned",
                                    body = "Microworker's API returns employer-posted tasks on this account only. Use Worker Assist to analyze worker marketplace tasks you copy from microworker.app.",
                                    badgeLabel = "0 TASKS",
                                    actionLabel = "Refresh",
                                    onActionClick = onRefresh
                                )
                            }
                        } else {
                            items(state.tasks, key = { it.taskId ?: "${it.title}_${it.status}_${it.rewardMinor}" }) { task ->
                                TaskIntelligenceCard(task = task)
                            }
                        }
                    }
                    MicroworkerTab.Subs -> {
                        item(key = "mw_subs") {
                            SubmissionsSection(state = state, onRefresh = onRefresh)
                        }
                    }
                    MicroworkerTab.Usage -> {
                        item(key = "mw_usage") {
                            UsageSection(state = state, onRefresh = onRefresh)
                        }
                    }
                    MicroworkerTab.Assist -> Unit
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MicroworkerHeaderCard(
    isBackendConfigured: Boolean,
    state: MicroworkerUiState,
    onRefresh: () -> Unit
) {
    val (statusLabel, dotColor, bgColor) = when {
        !isBackendConfigured -> Triple("UNLINKED", StatusIdle, StatusIdleContainer)
        !state.isConfigured -> Triple("KEY NOT SET", StatusWarning, StatusWarningContainer)
        state.connected -> Triple("AUTH VERIFIED", StatusVerified, StatusVerifiedContainer)
        state.restAuthStatus == MicroworkerRestAuthStatus.AuthRejected -> Triple("AUTH REJECTED", StatusError, StatusErrorContainer)
        state.restAuthStatus == MicroworkerRestAuthStatus.UpstreamUnavailable -> Triple("UPSTREAM UNAVAILABLE", StatusWarning, StatusWarningContainer)
        state.statusError != null -> Triple("ERROR", StatusError, StatusErrorContainer)
        else -> Triple("NOT YET TESTED", StatusIdle, StatusIdleContainer)
    }

    AciCard(elevated = true) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Microworker",
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = state.lastSyncedAtMillis?.let { "Last sync: ${formatUtc(it)}" } ?: "Not synced yet",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.testTag("microworker_last_sync")
                )
            }
            IconButton(
                onClick = onRefresh,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("microworker_refresh_button")
            ) {
                Icon(Icons.Outlined.Refresh, contentDescription = "Refresh Microworker data", tint = AciBlueBright)
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            StatusPill(
                label = statusLabel,
                dotColor = dotColor,
                containerColor = bgColor,
                contentColor = dotColor,
                modifier = Modifier.testTag("microworker_status_pill")
            )
            StatusPill(
                label = "GET-ONLY · FINANCE DISABLED",
                dotColor = AciBlueBright,
                containerColor = AciBlueContainer,
                contentColor = AciBlueBright
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CapabilityDistinctionCard(
    state: MicroworkerUiState,
    onOpenBrowser: () -> Unit,
    onOpenOpportunities: () -> Unit = {}
) {
    val autoItems = state.automatedCapabilities.ifEmpty {
        listOf(
            "Read account & API key metadata (/me)",
            "Read wallet balance & ledger (/wallet)",
            "Read & analyze posted tasks (/tasks)",
            "Read submissions & approval metrics (/submissions)",
            "Read API usage & rate limits (/usage)"
        )
    }
    val manualItems = state.manualWorkerActions.ifEmpty {
        listOf(
            "Browsing & claiming worker marketplace tasks on microworker.app",
            "Submitting completed task proofs in browser",
            "Deposits, funding, withdrawals, or employer campaign creation"
        )
    }

    AciCard {
        Text(
            text = "Automated (API) vs Manual (Browser)",
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onBackground
        )
        Spacer(modifier = Modifier.height(6.dp))
        Text("Automated via Worker API (GET-only):", style = MaterialTheme.typography.labelMedium, color = StatusVerified)
        autoItems.forEach {
            Text("• $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text("Manual only in browser:", style = MaterialTheme.typography.labelMedium, color = StatusWarning)
        manualItems.forEach {
            Text("• $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(modifier = Modifier.height(10.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(
                onClick = onOpenBrowser,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_open_browser")
            ) {
                Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(6.dp))
                Text("Open microworker.app")
            }
            OutlinedButton(
                onClick = onOpenOpportunities,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_open_opportunities")
            ) {
                Text("Worker-Side Opportunities")
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OverviewSection(
    state: MicroworkerUiState,
    onRefresh: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (state.statusError != null && state.account == null) {
            val recoveryBody = buildString {
                append(state.statusError)
                if (!state.restRecoveryHint.isNullOrBlank()) {
                    append("\n\nRecovery: ")
                    append(state.restRecoveryHint)
                }
            }
            HonestStateCard(
                icon = Icons.Outlined.Shield,
                title = when (state.restAuthStatus) {
                    MicroworkerRestAuthStatus.AuthRejected -> "Microworker Auth Rejected"
                    MicroworkerRestAuthStatus.UpstreamUnavailable -> "Upstream Unavailable"
                    else -> "Connection Error"
                },
                body = recoveryBody,
                badgeLabel = state.restAuthStatus.label,
                actionLabel = "Retry",
                onActionClick = onRefresh,
                actionTestTag = "microworker_retry_overview",
                isError = state.restAuthStatus != MicroworkerRestAuthStatus.UpstreamUnavailable
            )
        }

        state.account?.let { account ->
            AciCard(modifier = Modifier.testTag("microworker_account_card")) {
                Text("Account (/me)", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                Spacer(modifier = Modifier.height(6.dp))
                Text("Owner: ${account.displayName ?: account.email ?: "Unknown"}", style = MaterialTheme.typography.bodyMedium)
                account.email?.let {
                    Text("Email: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Text(
                    text = "Key: ${account.keyName ?: "Unnamed"} (${account.keyPrefix ?: "redacted"})",
                    style = MaterialTheme.typography.bodySmall,
                    color = AciBlueBright
                )
                if (account.keyScopes.isNotEmpty()) {
                    Text(
                        text = "Scopes: ${account.keyScopes.joinToString(", ")}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                account.rpmLimit?.let {
                    Text(
                        text = "Rate limit: $it rpm · writes/hr: ${account.writesPerHourLimit ?: "—"}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        AciCard(modifier = Modifier.testTag("microworker_wallet_card")) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Outlined.AccountBalanceWallet, contentDescription = null, tint = AciBlueBright)
                Text("Wallet (/wallet · Read-Only)", style = MaterialTheme.typography.titleMedium)
            }
            Spacer(modifier = Modifier.height(6.dp))
            when {
                state.walletError != null -> Text(state.walletError, style = MaterialTheme.typography.bodySmall, color = StatusError)
                state.wallet == null -> Text("Press Refresh to load actual wallet balances.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        StatusPill(
                            label = "AVAILABLE: ${formatMinorUsd(state.wallet.availableMinor)}",
                            dotColor = StatusVerified,
                            containerColor = StatusVerifiedContainer,
                            contentColor = StatusVerified
                        )
                        StatusPill(
                            label = "ESCROW: ${formatMinorUsd(state.wallet.escrowedMinor)}",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                    }
                    if (state.wallet.entries.isNotEmpty()) {
                        Spacer(modifier = Modifier.height(8.dp))
                        state.wallet.entries.take(5).forEach { entry ->
                            Text(
                                text = "• ${entry.type}: ${formatMinorUsd(entry.amountMinor)}${entry.note?.let { " — $it" }.orEmpty()}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }

        AciCard {
            Text("Summary Metrics", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Tasks: ${state.tasksSummary.tasksTotal} (${state.tasksSummary.tasksOpen} open, ${state.tasksSummary.tasksCompleted} completed)",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = "Recommended: ${state.tasksSummary.recommendedTaskCount} · Flagged: ${state.tasksSummary.flaggedTaskCount} · Duplicates: ${state.tasksSummary.duplicateTaskCount}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = "Submissions approval rate: ${state.submissionsSummary.approvalRatePct?.let { String.format(Locale.US, "%.1f%%", it) } ?: "—"}",
                style = MaterialTheme.typography.bodySmall,
                color = AciBlueBright
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskIntelligenceCard(task: MicroworkerTaskAnalysisItem) {
    var expanded by remember { mutableStateOf(false) }
    val (dot, bg, fg) = suitabilityColors(task.suitability)

    AciCard(onClick = { expanded = !expanded }, modifier = Modifier.testTag("microworker_task_${task.taskId ?: task.title.hashCode()}")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(task.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                Text(
                    text = buildString {
                        append("${task.status.uppercase(Locale.US)} · ")
                        append(task.rewardUsd?.let { String.format(Locale.US, "$%.2f", it) } ?: "—")
                        append(" · ${task.estimatedMinutesMin}–${task.estimatedMinutesMax} min")
                        task.estimatedUsdPerHour?.let { append(String.format(Locale.US, " · est $%.2f/hr", it)) }
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = AciBlueBright
                )
            }
            Icon(
                imageVector = if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                contentDescription = if (expanded) "Collapse task details" else "Expand task details",
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            StatusPill(
                label = task.suitability.replace("_", " ").uppercase(Locale.US),
                dotColor = dot,
                containerColor = bg,
                contentColor = fg
            )
            if (task.isDuplicate) {
                StatusPill(
                    label = "DUPLICATE",
                    dotColor = StatusWarning,
                    containerColor = StatusWarningContainer,
                    contentColor = StatusWarning
                )
            }
            if (task.warnings.isNotEmpty()) {
                StatusPill(
                    label = "${task.warnings.size} WARNING(S)",
                    dotColor = StatusError,
                    containerColor = StatusErrorContainer,
                    contentColor = StatusError
                )
            }
        }
        if (task.suitabilityReason.isNotBlank()) {
            Spacer(modifier = Modifier.height(6.dp))
            Text(task.suitabilityReason, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (expanded) {
            if (task.warnings.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                task.warnings.forEach { w ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = StatusWarning, modifier = Modifier.size(16.dp))
                        Text(w.message, style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                    }
                }
            }
            if (task.stepExplanation.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Text("Steps:", style = MaterialTheme.typography.labelLarge)
                task.stepExplanation.forEachIndexed { idx, step ->
                    Text("${idx + 1}. $step", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (task.proofRequirements.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Text("Proof:", style = MaterialTheme.typography.labelLarge)
                task.proofRequirements.forEach { req ->
                    Text("• $req", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SubmissionsSection(
    state: MicroworkerUiState,
    onRefresh: () -> Unit
) {
    if (state.submissionsError != null) {
        HonestStateCard(
            icon = Icons.Outlined.WorkOutline,
            title = "Submissions Unavailable",
            body = state.submissionsError,
            badgeLabel = "ERROR",
            actionLabel = "Retry",
            onActionClick = onRefresh,
            isError = true
        )
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AciCard(modifier = Modifier.testTag("microworker_submissions_summary")) {
            val s = state.submissionsSummary
            Text("Approval Summary", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(6.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                StatusPill(
                    label = "RATE: ${s.approvalRatePct?.let { String.format(Locale.US, "%.1f%%", it) } ?: "—"}",
                    dotColor = StatusVerified,
                    containerColor = StatusVerifiedContainer,
                    contentColor = StatusVerified
                )
                StatusPill(
                    label = "APPROVED: ${s.submissionsApproved + s.submissionsAutoApproved}",
                    dotColor = AciBlueBright,
                    containerColor = AciBlueContainer,
                    contentColor = AciBlueBright
                )
                StatusPill(
                    label = "PENDING: ${s.submissionsPending + s.submissionsClaimed}",
                    dotColor = StatusWarning,
                    containerColor = StatusWarningContainer,
                    contentColor = StatusWarning
                )
                StatusPill(
                    label = "REJECTED: ${s.submissionsRejected}",
                    dotColor = StatusError,
                    containerColor = StatusErrorContainer,
                    contentColor = StatusError
                )
            }
        }
        if (state.submissions.isEmpty()) {
            HonestStateCard(
                icon = Icons.Outlined.WorkOutline,
                title = "No Submissions Yet",
                body = "No submission records were returned by Microworker for this account.",
                badgeLabel = "0 ITEMS",
                actionLabel = "Refresh",
                onActionClick = onRefresh
            )
        } else {
            state.submissions.forEach { sub ->
                AciCard {
                    Text("Submission #${sub.id}${sub.taskId?.let { " · Task #$it" }.orEmpty()}", style = MaterialTheme.typography.titleSmall)
                    Text(
                        text = "${sub.status.uppercase(Locale.US)}${sub.workerName?.let { " · $it" }.orEmpty()}",
                        style = MaterialTheme.typography.labelSmall,
                        color = AciBlueBright
                    )
                    sub.proofTextPreview?.takeIf { it.isNotBlank() }?.let {
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun UsageSection(
    state: MicroworkerUiState,
    onRefresh: () -> Unit
) {
    if (state.usageError != null) {
        HonestStateCard(
            icon = Icons.Outlined.Shield,
            title = "Usage Unavailable",
            body = state.usageError,
            badgeLabel = "ERROR",
            actionLabel = "Retry",
            onActionClick = onRefresh,
            isError = true
        )
        return
    }
    val usage = state.usage
    if (usage == null) {
        HonestStateCard(
            icon = Icons.Outlined.Shield,
            title = "No Usage Telemetry Loaded",
            body = "Press Refresh to load real API key usage from /v1/microworker/usage.",
            badgeLabel = "EMPTY",
            actionLabel = "Refresh",
            onActionClick = onRefresh
        )
        return
    }
    AciCard(modifier = Modifier.testTag("microworker_usage_card")) {
        Text("API Usage (/usage)", style = MaterialTheme.typography.titleMedium)
        Spacer(modifier = Modifier.height(6.dp))
        Text("Key: ${usage.keyName ?: "Unnamed"} (${usage.keyPrefix ?: "redacted"})", style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
        Spacer(modifier = Modifier.height(6.dp))
        Text("Today: ${usage.today.calls} calls · ${usage.today.writes} writes · ${usage.today.errors} errors", style = MaterialTheme.typography.bodySmall)
        Text("7 days: ${usage.last7Days.calls} calls · ${usage.last7Days.writes} writes · ${usage.last7Days.errors} errors", style = MaterialTheme.typography.bodySmall)
        Text("30 days: ${usage.last30Days.calls} calls · ${usage.last30Days.writes} writes · ${usage.last30Days.errors} errors", style = MaterialTheme.typography.bodySmall)
        Text("Hourly writes: ${usage.writesThisHour} / ${usage.writeLimitPerHour ?: "—"}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (usage.recentDays.isNotEmpty()) {
            Spacer(modifier = Modifier.height(8.dp))
            Text("Recent daily history:", style = MaterialTheme.typography.labelLarge)
            usage.recentDays.take(7).forEach { day ->
                Text("${day.day}: ${day.calls} calls, ${day.writes} writes, ${day.errors} err", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

private fun formatMinorUsd(minor: Long?): String =
    if (minor == null) "—" else String.format(Locale.US, "$%.2f", minor / 100.0)

private fun formatUtc(millis: Long): String {
    val formatter = SimpleDateFormat("yyyy-MM-dd HH:mm 'UTC'", Locale.US)
    formatter.timeZone = TimeZone.getTimeZone("UTC")
    return formatter.format(Date(millis))
}
