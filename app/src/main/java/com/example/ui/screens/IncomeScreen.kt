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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.WorkOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.model.IncomeOpportunityItem
import com.example.ui.WorkspaceUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun IncomeScreen(
    connectionState: BackendConnectionState,
    state: WorkspaceUiState,
    onRefresh: () -> Unit,
    onCreateOpportunity: (
        title: String,
        platform: String,
        upfrontCostUsd: Double,
        namibiaEligibility: String,
        paymentMethodsText: String,
        notes: String
    ) -> Unit,
    onAssessRisk: (
        title: String,
        platform: String,
        upfrontCostUsd: Double,
        namibiaEligibility: String,
        description: String
    ) -> Unit,
    onClearRiskAssessment: () -> Unit,
    onApproveStatus: (id: String, targetStatus: String) -> Unit,
    onDeleteOpportunity: (String) -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToMicroworker: () -> Unit = {},
    onNavigateToEarningsDashboard: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    var showAddDialog by remember { mutableStateOf(false) }
    val isConfigured = connectionState !is BackendConnectionState.NotConfigured

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
        ) {
            item(key = "income_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Namibia Zero-Cost Opportunities",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Track verified zero-upfront-cost freelance & income leads with automatic scam-risk screening. Nothing is ever applied for without your approval.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefresh,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("income_refresh_button")
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh opportunities", tint = AciBlueBright)
                        }
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        StatusPill(
                            label = "LEADS: ${state.incomeSummary.count}",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                        StatusPill(
                            label = String.format(Locale.US, "EARNED: $%.2f", state.incomeSummary.totalEarned),
                            dotColor = StatusVerified,
                            containerColor = StatusVerifiedContainer,
                            contentColor = StatusVerified
                        )
                        StatusPill(
                            label = String.format(Locale.US, "NET: $%.2f", state.incomeSummary.netTotal),
                            dotColor = if (state.incomeSummary.netTotal >= 0) StatusVerified else StatusError,
                            containerColor = if (state.incomeSummary.netTotal >= 0) StatusVerifiedContainer else StatusErrorContainer,
                            contentColor = if (state.incomeSummary.netTotal >= 0) StatusVerified else StatusError
                        )
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = {
                                onClearRiskAssessment()
                                showAddDialog = true
                            },
                            enabled = isConfigured,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("income_add_button")
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Add / Screen Opportunity")
                        }
                        OutlinedButton(
                            onClick = onNavigateToMicroworker,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("income_open_microworker")
                        ) {
                            Icon(Icons.Outlined.WorkOutline, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Open Microworker")
                        }
                        OutlinedButton(
                            onClick = onNavigateToEarningsDashboard,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("income_open_earnings_dashboard")
                        ) {
                            Icon(Icons.Outlined.Shield, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Earnings & Monitor")
                        }
                    }
                }
            }

            if (!isConfigured) {
                item(key = "income_unlinked") {
                    HonestStateCard(
                        icon = Icons.Outlined.WorkOutline,
                        title = "Backend Not Configured",
                        body = "Connect your Worker URL in Settings to screen and track zero-cost opportunities securely in D1.",
                        badgeLabel = "UNLINKED",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "income_open_settings"
                    )
                }
            } else if (state.isLoadingIncome) {
                item(key = "income_loading") {
                    AciCard {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = AciBluePrimary)
                            Text("Loading opportunities...")
                        }
                    }
                }
            } else if (state.incomeError != null) {
                item(key = "income_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.Shield,
                        title = "Could Not Load Opportunities",
                        body = state.incomeError,
                        badgeLabel = "ERROR",
                        actionLabel = "Retry",
                        onActionClick = onRefresh,
                        actionTestTag = "income_retry",
                        isError = true
                    )
                }
            } else if (state.opportunities.isEmpty()) {
                item(key = "income_empty") {
                    HonestStateCard(
                        icon = Icons.Outlined.WorkOutline,
                        title = "No Opportunities Tracked",
                        body = "Add a lead to check Namibia eligibility, upfront fees, and automated scam flags before committing time.",
                        badgeLabel = "0 LEADS",
                        actionLabel = "Refresh",
                        onActionClick = onRefresh,
                        actionTestTag = "income_empty_refresh"
                    )
                }
            } else {
                items(state.opportunities, key = { it.id }) { item ->
                    OpportunityCard(
                        item = item,
                        onApproveApplied = { onApproveStatus(item.id, "applied") },
                        onDelete = { onDeleteOpportunity(item.id) }
                    )
                }
            }
        }
    }

    if (showAddDialog) {
        var title by remember { mutableStateOf("") }
        var platform by remember { mutableStateOf("") }
        var costText by remember { mutableStateOf("0") }
        var eligibility by remember { mutableStateOf("unverified") }
        var methods by remember { mutableStateOf("") }
        var notes by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showAddDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Screen & Save Opportunity") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text("Title") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("income_dialog_title")
                    )
                    OutlinedTextField(
                        value = platform,
                        onValueChange = { platform = it },
                        label = { Text("Platform / Client") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = costText,
                        onValueChange = { costText = it },
                        label = { Text("Upfront cost (USD)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("verified", "unverified", "ineligible").forEach { el ->
                            FilterChip(
                                selected = eligibility == el,
                                onClick = { eligibility = el },
                                label = { Text("NA: $el") }
                            )
                        }
                    }
                    OutlinedTextField(
                        value = methods,
                        onValueChange = { methods = it },
                        label = { Text("Payment methods (comma-separated)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = notes,
                        onValueChange = { notes = it },
                        label = { Text("Listing details / notes") },
                        maxLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedButton(
                        onClick = {
                            onAssessRisk(title, platform, costText.toDoubleOrNull() ?: 0.0, eligibility, notes)
                        },
                        enabled = !state.isAssessingRisk,
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("income_dialog_assess")
                    ) {
                        Text(if (state.isAssessingRisk) "Checking..." else "Run Scam Risk Check")
                    }
                    state.lastRiskAssessment?.let { r ->
                        Text(
                            text = "Risk: ${r.scamRiskLevel.uppercase()} · Action: ${r.recommendedAction}\n${r.summary}",
                            style = MaterialTheme.typography.bodySmall,
                            color = when (r.scamRiskLevel) {
                                "low" -> StatusVerified
                                "medium" -> StatusWarning
                                else -> StatusError
                            }
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onCreateOpportunity(
                            title,
                            platform,
                            costText.toDoubleOrNull() ?: 0.0,
                            eligibility,
                            methods,
                            notes
                        )
                        showAddDialog = false
                    },
                    modifier = Modifier.testTag("income_dialog_save")
                ) {
                    Text("Save", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showAddDialog = false }) { Text("Cancel") }
            }
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OpportunityCard(
    item: IncomeOpportunityItem,
    onApproveApplied: () -> Unit,
    onDelete: () -> Unit
) {
    val (dot, bg, fg) = when (item.scamRiskLevel.lowercase()) {
        "low" -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
        "medium" -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
        else -> Triple(StatusError, StatusErrorContainer, StatusError)
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                Text("${item.platform} · NA: ${item.namibiaEligibility} · ${item.status}", style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
            }
            StatusPill(label = "RISK: ${item.scamRiskLevel.uppercase()}", dotColor = dot, containerColor = bg, contentColor = fg)
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = String.format(Locale.US, "Upfront: $%.2f · Earned: $%.2f · Net: $%.2f", item.upfrontCostUsd, item.earnedAmount, item.netAmount),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (item.scamRiskFlags.isNotEmpty()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Flags: ${item.scamRiskFlags.joinToString(", ")}",
                style = MaterialTheme.typography.labelSmall,
                color = StatusWarning
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!item.ownerApproved && item.scamRiskLevel != "critical" && item.upfrontCostUsd <= 0.0) {
                Button(
                    onClick = onApproveApplied,
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier.minimumInteractiveComponentSize().testTag("approve_income_${item.id}")
                ) {
                    Text("Approve & Mark Applied")
                }
            }
            IconButton(
                onClick = onDelete,
                modifier = Modifier.minimumInteractiveComponentSize().testTag("delete_income_${item.id}")
            ) {
                Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete opportunity", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
