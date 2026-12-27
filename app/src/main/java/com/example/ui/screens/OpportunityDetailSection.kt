package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ImageSearch
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.example.core.model.OpportunityDetailData
import com.example.ui.components.AciCard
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
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OpportunityDetailDialog(
    detail: OpportunityDetailData,
    isUpdating: Boolean,
    onDismiss: () -> Unit,
    onUpdateWorkflow: (id: String, state: String, minutes: Int?, confirmedUsd: Double?, notes: String?) -> Unit,
    onAddEvidence: (id: String, kind: String, label: String, ref: String?) -> Unit,
    onCheckImages: (title: String, instructions: String) -> Unit
) {
    val opp = detail.opportunity
    val guide = detail.guide
    var minutesInput by remember(opp.id, opp.timeSpentMinutes) {
        mutableStateOf(if (opp.timeSpentMinutes > 0) opp.timeSpentMinutes.toString() else "")
    }
    var confirmedUsdInput by remember(opp.id, opp.confirmedEarningUsd) {
        mutableStateOf(if (opp.confirmedEarningUsd > 0) String.format(Locale.US, "%.2f", opp.confirmedEarningUsd) else "")
    }
    var evidenceLabel by remember(opp.id) { mutableStateOf("") }
    var evidenceRef by remember(opp.id) { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = opp.title,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f)
                )
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("opp_detail_close")
                ) {
                    Icon(Icons.Outlined.Close, contentDescription = "Close details")
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    StatusPill(
                        label = "RANK ${String.format(Locale.US, "%.0f", opp.rankScore)}",
                        dotColor = AciBlueBright,
                        containerColor = AciBlueContainer,
                        contentColor = AciBlueBright
                    )
                    StatusPill(
                        label = opp.workflowState.uppercase(Locale.US),
                        dotColor = if (opp.workflowState == "approved") StatusVerified else AciBlueBright,
                        containerColor = if (opp.workflowState == "approved") StatusVerifiedContainer else AciBlueContainer,
                        contentColor = if (opp.workflowState == "approved") StatusVerified else AciBlueBright
                    )
                    StatusPill(
                        label = "NAMIBIA: ${opp.namibiaEligibility.replace('_', ' ').uppercase(Locale.US)}",
                        dotColor = when (opp.namibiaEligibility) {
                            "eligible", "likely_international" -> StatusVerified
                            "ineligible" -> StatusError
                            else -> StatusWarning
                        },
                        containerColor = when (opp.namibiaEligibility) {
                            "eligible", "likely_international" -> StatusVerifiedContainer
                            "ineligible" -> StatusErrorContainer
                            else -> StatusWarningContainer
                        },
                        contentColor = when (opp.namibiaEligibility) {
                            "eligible", "likely_international" -> StatusVerified
                            "ineligible" -> StatusError
                            else -> StatusWarning
                        }
                    )
                }

                Text(
                    text = guide.summary,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                if (opp.riskFlags.isNotEmpty()) {
                    AciCard(elevated = false) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(Icons.Outlined.WarningAmber, contentDescription = "Risk warning", tint = StatusWarning)
                            Text(
                                text = "Risk flags: ${opp.riskFlags.joinToString(", ")}",
                                style = MaterialTheme.typography.bodySmall,
                                color = StatusWarning
                            )
                        }
                    }
                }

                if (opp.rankReasons.isNotEmpty()) {
                    Text("Ranking Breakdown", style = MaterialTheme.typography.labelLarge)
                    opp.rankReasons.forEach { reason ->
                        Text(
                            text = "• $reason",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Text(
                    text = "Step-by-Step Guide (Est. ${guide.estMinutesMin}–${guide.estMinutesMax} min)",
                    style = MaterialTheme.typography.labelLarge
                )
                guide.steps.forEachIndexed { idx, step ->
                    Text(
                        text = "${idx + 1}. $step",
                        style = MaterialTheme.typography.bodySmall
                    )
                }

                Text("Can Be Assisted vs Manual Only", style = MaterialTheme.typography.labelLarge)
                Text(
                    text = "ACI can assist: ${guide.automatableSteps.joinToString("; ")}\n" +
                        "Manual required: ${guide.manualOnlySteps.joinToString("; ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                if (guide.existingImagePolicy != "not_required") {
                    OutlinedButton(
                        onClick = { onCheckImages(opp.title, opp.description) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .minimumInteractiveComponentSize()
                            .testTag("opp_detail_check_images")
                    ) {
                        Icon(Icons.Outlined.ImageSearch, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Open Image Studio (${guide.existingImagePolicy.replace('_', ' ')})")
                    }
                }

                Text("Honest Proof Template", style = MaterialTheme.typography.labelLarge)
                Text(
                    text = guide.proofTemplate,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Text("Workflow & Actual Earnings", style = MaterialTheme.typography.labelLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = minutesInput,
                        onValueChange = { minutesInput = it.filter(Char::isDigit).take(4) },
                        label = { Text("Time (min)") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedTextField(
                        value = confirmedUsdInput,
                        onValueChange = { confirmedUsdInput = it.filter { ch -> ch.isDigit() || ch == '.' }.take(8) },
                        label = { Text("Paid USD") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.weight(1f)
                    )
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    val mins = minutesInput.toIntOrNull()
                    val paid = confirmedUsdInput.toDoubleOrNull()
                    OutlinedButton(
                        onClick = { onUpdateWorkflow(opp.id, "saved", mins, null, null) },
                        enabled = !isUpdating,
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_action_save")
                    ) { Text("Save") }
                    OutlinedButton(
                        onClick = { onUpdateWorkflow(opp.id, "in_progress", mins, null, null) },
                        enabled = !isUpdating,
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_action_start")
                    ) { Text("Start") }
                    OutlinedButton(
                        onClick = { onUpdateWorkflow(opp.id, "submitted", mins, null, null) },
                        enabled = !isUpdating,
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_action_submit")
                    ) { Text("Submitted") }
                    Button(
                        onClick = { onUpdateWorkflow(opp.id, "approved", mins, paid, null) },
                        enabled = !isUpdating,
                        colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_action_approve")
                    ) { Text("Approved") }
                    TextButton(
                        onClick = { onUpdateWorkflow(opp.id, "rejected", mins, 0.0, null) },
                        enabled = !isUpdating,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) { Text("Rejected", color = StatusError) }
                }

                Text("Evidence Metadata (${detail.evidence.size})", style = MaterialTheme.typography.labelLarge)
                detail.evidence.take(4).forEach { ev ->
                    Text(
                        text = "• [${ev.evidenceKind}] ${ev.label}${ev.referenceValue?.let { " — $it" } ?: ""}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = evidenceLabel,
                        onValueChange = { evidenceLabel = it },
                        label = { Text("Evidence note") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(
                        onClick = {
                            if (evidenceLabel.trim().length >= 2) {
                                onAddEvidence(opp.id, "note", evidenceLabel.trim(), evidenceRef.trim())
                                evidenceLabel = ""
                                evidenceRef = ""
                            }
                        },
                        enabled = evidenceLabel.trim().length >= 2,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) { Text("Add") }
                }

                if (detail.history.isNotEmpty()) {
                    Text("History", style = MaterialTheme.typography.labelLarge)
                    detail.history.take(5).forEach { ev ->
                        Text(
                            text = "• ${ev.summary}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = guide.disclaimer,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.minimumInteractiveComponentSize()
            ) { Text("Done") }
        }
    )
}

@Composable
internal fun ImportOpportunityDialog(
    isImporting: Boolean,
    onDismiss: () -> Unit,
    onImport: (
        platformKey: String,
        title: String,
        description: String,
        rewardUsd: Double?,
        regionText: String?,
        sourceUrl: String?,
        proofType: String
    ) -> Unit
) {
    var platform by remember { mutableStateOf("microworker") }
    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var reward by remember { mutableStateOf("") }
    var region by remember { mutableStateOf("Worldwide") }
    var sourceUrl by remember { mutableStateOf("") }
    var proofType by remember { mutableStateOf("screenshot") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Import Task to Ranked Pipeline") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = platform,
                    onValueChange = { platform = it.lowercase(Locale.US).take(32) },
                    label = { Text("Platform (microworker, sproutgigs, etc.)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Task title *") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("opp_import_title")
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("Instructions / pasted details") },
                    minLines = 3,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = reward,
                        onValueChange = { reward = it.filter { ch -> ch.isDigit() || ch == '.' }.take(8) },
                        label = { Text("Reward USD") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedTextField(
                        value = region,
                        onValueChange = { region = it },
                        label = { Text("Region") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                }
                OutlinedTextField(
                    value = proofType,
                    onValueChange = { proofType = it },
                    label = { Text("Proof type") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = sourceUrl,
                    onValueChange = { sourceUrl = it },
                    label = { Text("Official HTTPS URL (optional)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.minimumInteractiveComponentSize()) {
                Text("Cancel")
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onImport(
                        platform.ifBlank { "manual" },
                        title.trim(),
                        description.trim(),
                        reward.toDoubleOrNull(),
                        region.trim().ifBlank { null },
                        sourceUrl.trim().ifBlank { null },
                        proofType.trim().ifBlank { "manual" }
                    )
                    onDismiss()
                },
                enabled = title.trim().length >= 3 && !isImporting,
                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                modifier = Modifier.minimumInteractiveComponentSize().testTag("opp_import_submit")
            ) {
                Text("Rank & Save")
            }
        }
    )
}
