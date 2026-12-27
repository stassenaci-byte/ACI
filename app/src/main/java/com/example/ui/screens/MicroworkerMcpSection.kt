package com.example.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.example.core.model.MicroworkerMcpUiState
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
import org.json.JSONObject

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MicroworkerMcpSection(
    isBackendConfigured: Boolean,
    state: MicroworkerMcpUiState,
    onRefreshStatus: () -> Unit,
    onDiscoverTools: () -> Unit,
    onLoadAccount: () -> Unit,
    onLoadTasks: () -> Unit,
    onLoadProofs: () -> Unit,
    onGoalChange: (String) -> Unit,
    onWorkersChange: (String) -> Unit,
    onUnitRewardCentsChange: (String) -> Unit,
    onBuildAssistedDraft: () -> Unit,
    onPreviewDraft: () -> Unit,
    onSaveFreeDraft: () -> Unit,
    onPrepareAction: (toolName: String, args: JSONObject, approvedTotalMinor: Int?) -> Unit,
    onProofTaskTitleChange: (String) -> Unit,
    onProofRequirementsChange: (String) -> Unit,
    onProofWorkerTextChange: (String) -> Unit,
    onProofWorkerLinksChange: (String) -> Unit,
    onAnalyzeProof: () -> Unit,
    onConfirmPendingAction: (secondConfirmed: Boolean) -> Unit,
    onDismissPendingConfirmation: () -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val openUrl: (String) -> Unit = { url ->
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    Column(
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = modifier.fillMaxWidth()
    ) {
        // Employer-side scope notice & connection card
        AciCard(modifier = Modifier.testTag("mcp_status_card")) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = "Official Microworker MCP",
                        style = MaterialTheme.typography.titleMedium
                    )
                    Text(
                        text = "Employer-side only (create/fund tasks, review proofs). Worker-side discovery stays under Opportunities.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                StatusPill(
                    label = when {
                        !isBackendConfigured -> "UNLINKED"
                        !state.isConfigured -> "NO KEY"
                        state.healthStatus == "connected" -> "CONNECTED"
                        state.healthStatus == "error" -> "ERROR"
                        state.discoveredTools.isEmpty() -> "NOT DISCOVERED"
                        else -> "CONFIGURED"
                    },
                    dotColor = when {
                        !isBackendConfigured || !state.isConfigured -> StatusWarning
                        state.healthStatus == "connected" -> StatusVerified
                        state.healthStatus == "error" -> StatusError
                        else -> AciBlueBright
                    },
                    containerColor = when {
                        !isBackendConfigured || !state.isConfigured -> StatusWarningContainer
                        state.healthStatus == "connected" -> StatusVerifiedContainer
                        state.healthStatus == "error" -> StatusErrorContainer
                        else -> AciBlueContainer
                    },
                    contentColor = when {
                        !isBackendConfigured || !state.isConfigured -> StatusWarning
                        state.healthStatus == "connected" -> StatusVerified
                        state.healthStatus == "error" -> StatusError
                        else -> AciBlueBright
                    },
                    modifier = Modifier.testTag("mcp_status_pill")
                )
            }

            Text(
                text = "Endpoint: ${state.endpointUrl}",
                style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = buildString {
                    append("Secret: ")
                    append(if (state.isConfigured) "MICROWORKER_API_KEY configured" else "MICROWORKER_API_KEY missing")
                    append(" • Handshake: ")
                    append(state.healthStatus.uppercase())
                },
                style = MaterialTheme.typography.labelSmall,
                color = if (state.isConfigured) MaterialTheme.colorScheme.onSurfaceVariant else StatusWarning,
                modifier = Modifier.testTag("mcp_config_handshake_text")
            )
            Text(
                text = buildString {
                    append("Server: ")
                    append(state.serverName ?: "Not negotiated yet")
                    if (!state.serverVersion.isNullOrBlank()) {
                        append(" v${state.serverVersion}")
                    }
                    if (!state.negotiatedProtocolVersion.isNullOrBlank()) {
                        append(" • Protocol: ${state.negotiatedProtocolVersion}")
                    }
                },
                style = MaterialTheme.typography.labelSmall,
                color = if (state.serverName != null) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("mcp_server_info_text")
            )
            Text(
                text = "Last discovery: ${formatMcpEpoch(state.lastSyncedAt)} • Discovered tools: ${state.discoveredTools.size}",
                style = MaterialTheme.typography.labelSmall,
                color = if (state.discoveredTools.isNotEmpty()) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("mcp_last_discovery_text")
            )
            if (state.discoveredTools.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.testTag("mcp_discovered_tools_list")
                ) {
                    state.discoveredTools.forEach { tool ->
                        StatusPill(
                            label = tool.name,
                            dotColor = StatusVerified,
                            containerColor = StatusVerifiedContainer,
                            contentColor = StatusVerified
                        )
                    }
                }
            }
            if (state.statusNotice != null) {
                Text(
                    text = state.statusNotice,
                    style = MaterialTheme.typography.bodySmall,
                    color = AciBlueBright
                )
            }
            if (state.lastError != null) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = state.lastError,
                        style = MaterialTheme.typography.bodySmall,
                        color = StatusError,
                        modifier = Modifier.testTag("mcp_error_text")
                    )
                    Text(
                        text = "Recovery: ${mcpRecoveryHint(state.lastError, state.isConfigured)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = StatusWarning,
                        modifier = Modifier.testTag("mcp_recovery_hint_text")
                    )
                }
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onRefreshStatus,
                    enabled = isBackendConfigured && !state.isBusy,
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("mcp_refresh_status_button")
                ) {
                    Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                    Text(" Status")
                }
                Button(
                    onClick = onDiscoverTools,
                    enabled = isBackendConfigured && state.isConfigured && !state.isBusy,
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("mcp_discover_button")
                ) {
                    if (state.isBusy) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else {
                        Text("Discover Tools")
                    }
                }
                OutlinedButton(
                    onClick = { openUrl(state.developersUrl) },
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                ) {
                    Text("Keys")
                    Icon(
                        Icons.AutoMirrored.Outlined.OpenInNew,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }

        if (!isBackendConfigured) {
            HonestStateCard(
                icon = Icons.Outlined.CloudOff,
                title = "Backend Not Configured",
                body = "Set your Cloudflare Worker URL in Settings first. MCP credentials remain strictly server-side.",
                badgeLabel = "UNLINKED",
                actionLabel = "Open Settings",
                onActionClick = onNavigateToSettings,
                actionTestTag = "mcp_open_settings"
            )
            return
        }

        if (!state.isConfigured) {
            HonestStateCard(
                icon = Icons.Outlined.Key,
                title = "MICROWORKER_API_KEY Not Set",
                body = "No live MCP call has succeeded because the Worker secret is not configured yet.\n\nSet it in: ${state.setupPathNote}\nStart with Read scope; add Tasks, Review, and Fund only when ready.",
                badgeLabel = "AWAITING KEY",
                actionLabel = "Check Again",
                onActionClick = onRefreshStatus,
                actionTestTag = "mcp_recheck_key",
                modifier = Modifier.testTag("mcp_missing_key_card")
            )
        }

        // Read-only quick controls (only enabled when key is configured)
        if (state.isConfigured) {
            AciCard(modifier = Modifier.testTag("mcp_readonly_controls_card")) {
                Text("Employer Read-Only Inspection", style = MaterialTheme.typography.titleSmall)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = onLoadAccount,
                        enabled = !state.isBusy,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_get_account_button")
                    ) { Text("Account") }
                    OutlinedButton(
                        onClick = onLoadTasks,
                        enabled = !state.isBusy,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_list_tasks_button")
                    ) { Text("List Tasks") }
                    OutlinedButton(
                        onClick = onLoadProofs,
                        enabled = !state.isBusy,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_list_proofs_button")
                    ) { Text("List Proofs") }
                }
                if (state.accountSummaryJson != null) {
                    Text(
                        text = state.accountSummaryJson.take(900),
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (state.tasksSummaryJson != null) {
                    HorizontalDivider()
                    Text(
                        text = state.tasksSummaryJson.take(900),
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (state.proofsSummaryJson != null) {
                    HorizontalDivider()
                    Text(
                        text = "UNTRUSTED WORKER PROOFS:\n${state.proofsSummaryJson.take(900)}",
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = StatusWarning
                    )
                }
            }
        }

        // AI Task Creation Assistant (works offline/without key for drafting!)
        AciCard(modifier = Modifier.testTag("mcp_draft_assistant_card")) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("AI Task Draft Assistant", style = MaterialTheme.typography.titleSmall)
                StatusPill(
                    label = "FREE DRAFT ONLY",
                    dotColor = StatusVerified,
                    containerColor = StatusVerifiedContainer,
                    contentColor = StatusVerified
                )
            }
            Text(
                text = "Describe your task in plain language. ACI structures clear instructions and proof rules without publishing or charging.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            OutlinedTextField(
                value = state.goalInput,
                onValueChange = onGoalChange,
                label = { Text("Task goal description") },
                minLines = 2,
                modifier = Modifier.fillMaxWidth().testTag("mcp_goal_input")
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = state.workersInput,
                    onValueChange = onWorkersChange,
                    label = { Text("Workers") },
                    singleLine = true,
                    modifier = Modifier.weight(1f).testTag("mcp_workers_input")
                )
                OutlinedTextField(
                    value = state.unitRewardCentsInput,
                    onValueChange = onUnitRewardCentsChange,
                    label = { Text("Reward (cents, optional)") },
                    singleLine = true,
                    modifier = Modifier.weight(1f).testTag("mcp_reward_cents_input")
                )
            }
            Button(
                onClick = onBuildAssistedDraft,
                enabled = !state.isBusy,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("mcp_build_draft_button")
            ) { Text("Build Structured Draft") }

            val draft = state.assistedDraft
            if (draft != null) {
                HorizontalDivider()
                Text(draft.title, style = MaterialTheme.typography.titleSmall)
                Text(draft.description, style = MaterialTheme.typography.bodySmall)
                Text(
                    text = draft.pricingNote,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (draft.pricingSource == "unavailable") StatusWarning else AciBlueBright
                )
                if (draft.estimatedTotalMinor != null) {
                    Text(
                        text = "Calculated total: ${draft.currency} ${"%.2f".format(draft.estimatedTotalMinor / 100.0)} (${draft.estimatedWorkers} workers)",
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBluePrimary
                    )
                }
                draft.clarityWarnings.plus(draft.fairnessWarnings).forEach { warn ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = StatusWarning, modifier = Modifier.size(16.dp))
                        Text(warn, style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = onPreviewDraft,
                        enabled = state.isConfigured && !state.isBusy,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_preview_draft_button")
                    ) { Text("check_only Preview") }
                    Button(
                        onClick = onSaveFreeDraft,
                        enabled = state.isConfigured && !state.isBusy,
                        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_save_draft_button")
                    ) { Text("Save Free Draft") }
                }
            }
            if (state.previewResultJson != null) {
                Text(
                    text = state.previewResultJson.take(900),
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Proof Intelligence & Controlled Review Section
        MicroworkerMcpProofSection(
            state = state,
            onProofTaskTitleChange = onProofTaskTitleChange,
            onProofRequirementsChange = onProofRequirementsChange,
            onProofWorkerTextChange = onProofWorkerTextChange,
            onProofWorkerLinksChange = onProofWorkerLinksChange,
            onAnalyzeProof = onAnalyzeProof,
            onPrepareAction = onPrepareAction,
            onConfirmPendingAction = onConfirmPendingAction,
            onDismissPendingConfirmation = onDismissPendingConfirmation
        )

        // Documented Official Tool Catalog (all 12 tools)
        if (state.documentedTools.isNotEmpty()) {
            AciCard(modifier = Modifier.testTag("mcp_tools_catalog_card")) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Outlined.Shield, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(18.dp))
                    Text("Official Tool Safety Policy (${state.documentedTools.size})", style = MaterialTheme.typography.titleSmall)
                }
                val discoveredSet = state.discoveredTools.map { it.name }.toSet()
                state.documentedTools.forEach { tool ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = tool.name,
                                style = MaterialTheme.typography.labelMedium.copy(fontFamily = FontFamily.Monospace)
                            )
                            StatusPill(
                                label = when {
                                    tool.spendsMoney -> "SPENDS • ${tool.requiredScope.uppercase()}"
                                    tool.mutates -> "WRITE • ${tool.requiredScope.uppercase()}"
                                    discoveredSet.contains(tool.name) -> "LIVE • READ"
                                    else -> "READ"
                                },
                                dotColor = when {
                                    tool.spendsMoney -> StatusError
                                    tool.mutates -> StatusWarning
                                    else -> StatusIdle
                                },
                                containerColor = when {
                                    tool.spendsMoney -> StatusErrorContainer
                                    tool.mutates -> StatusWarningContainer
                                    else -> StatusIdleContainer
                                },
                                contentColor = when {
                                    tool.spendsMoney -> StatusError
                                    tool.mutates -> StatusWarning
                                    else -> StatusIdle
                                }
                            )
                        }
                        Text(
                            text = tool.description,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    HorizontalDivider()
                }
            }
        }

        // Safe activity log
        if (state.recentActivity.isNotEmpty()) {
            AciCard(modifier = Modifier.testTag("mcp_activity_card")) {
                Text("Recent Safe Activity Log", style = MaterialTheme.typography.titleSmall)
                state.recentActivity.take(10).forEach { act ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "${act.toolName} • ${act.status.uppercase()}",
                                style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace)
                            )
                            Text(
                                text = act.safeSummary,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun formatMcpEpoch(epochMs: Long?): String {
    if (epochMs == null || epochMs <= 0L) return "Not discovered yet"
    return java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.US).apply {
        timeZone = java.util.TimeZone.getTimeZone("UTC")
    }.format(java.util.Date(epochMs)) + " UTC"
}

private fun mcpRecoveryHint(errorText: String, isConfigured: Boolean): String {
    val lower = errorText.lowercase(java.util.Locale.US)
    return when {
        !isConfigured || lower.contains("not configured") || lower.contains("missing") ->
            "Add MICROWORKER_API_KEY in Cloudflare Worker Secrets, then tap Status and Discover Tools."
        lower.contains("401") || lower.contains("unauthorized") || lower.contains("rejected") ->
            "Verify MICROWORKER_API_KEY at microworker.app/developers/ has Read scope, update the Worker secret, and retry Discover Tools."
        lower.contains("timeout") || lower.contains("timed out") ->
            "The MCP server timed out. Check Worker/upstream reachability and tap Discover Tools again."
        lower.contains("owner session") ->
            "Sign in again with your ACI owner account in Settings."
        else ->
            "Confirm the deployed Worker supports /v1/mcp/microworker/* routes, verify MICROWORKER_API_KEY, and re-run Discover Tools."
    }
}
