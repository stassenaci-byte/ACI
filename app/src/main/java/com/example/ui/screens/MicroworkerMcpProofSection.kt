package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.example.core.model.McpConfirmationRequest
import com.example.core.model.MicroworkerMcpUiState
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import org.json.JSONObject

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MicroworkerMcpProofSection(
    state: MicroworkerMcpUiState,
    onProofTaskTitleChange: (String) -> Unit,
    onProofRequirementsChange: (String) -> Unit,
    onProofWorkerTextChange: (String) -> Unit,
    onProofWorkerLinksChange: (String) -> Unit,
    onAnalyzeProof: () -> Unit,
    onPrepareAction: (toolName: String, args: JSONObject, approvedTotalMinor: Int?) -> Unit,
    onConfirmPendingAction: (secondConfirmed: Boolean) -> Unit,
    onDismissPendingConfirmation: () -> Unit,
    modifier: Modifier = Modifier
) {
    var actionTaskId by remember { mutableStateOf("") }
    var actionProofId by remember { mutableStateOf("") }
    var actionAmountCents by remember { mutableStateOf("") }
    var rejectReason by remember { mutableStateOf("") }

    AciCard(modifier = modifier.fillMaxWidth().testTag("mcp_proof_intelligence_card")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Outlined.Security, contentDescription = null, tint = StatusWarning, modifier = Modifier.size(18.dp))
                Text("Worker Proof Intelligence", style = MaterialTheme.typography.titleSmall)
            }
            StatusPill(
                label = "UNTRUSTED DATA",
                dotColor = StatusWarning,
                containerColor = StatusWarningContainer,
                contentColor = StatusWarning
            )
        }
        Text(
            text = "Worker text, links, and pictures are quarantined as untrusted input. ACI only recommends — it never approves, rejects, or pays automatically.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        OutlinedTextField(
            value = state.proofTaskTitleInput,
            onValueChange = onProofTaskTitleChange,
            label = { Text("Task title") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("mcp_proof_task_title")
        )
        OutlinedTextField(
            value = state.proofRequirementsInput,
            onValueChange = onProofRequirementsChange,
            label = { Text("Proof requirements (one per line)") },
            minLines = 2,
            modifier = Modifier.fillMaxWidth().testTag("mcp_proof_requirements")
        )
        OutlinedTextField(
            value = state.proofWorkerTextInput,
            onValueChange = onProofWorkerTextChange,
            label = { Text("Worker submitted text (untrusted)") },
            minLines = 2,
            modifier = Modifier.fillMaxWidth().testTag("mcp_proof_worker_text")
        )
        OutlinedTextField(
            value = state.proofWorkerLinksInput,
            onValueChange = onProofWorkerLinksChange,
            label = { Text("Worker submitted links (optional)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("mcp_proof_worker_links")
        )
        Button(
            onClick = onAnalyzeProof,
            enabled = !state.isBusy,
            modifier = Modifier
                .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .testTag("mcp_analyze_proof_button")
        ) { Text("Analyze Proof Safely") }

        val assessment = state.proofAssessment
        if (assessment != null) {
            HorizontalDivider()
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Recommendation", style = MaterialTheme.typography.labelMedium)
                StatusPill(
                    label = assessment.recommendedDecision.uppercase(),
                    dotColor = when (assessment.recommendedDecision) {
                        "approve_candidate" -> StatusVerified
                        "reject_candidate" -> StatusError
                        else -> StatusWarning
                    },
                    containerColor = when (assessment.recommendedDecision) {
                        "approve_candidate" -> StatusVerifiedContainer
                        "reject_candidate" -> StatusErrorContainer
                        else -> StatusWarningContainer
                    },
                    contentColor = when (assessment.recommendedDecision) {
                        "approve_candidate" -> StatusVerified
                        "reject_candidate" -> StatusError
                        else -> StatusWarning
                    }
                )
            }
            Text(assessment.explanation, style = MaterialTheme.typography.bodySmall)
            if (assessment.promptInjectionDetected) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.Top,
                    modifier = Modifier.testTag("mcp_injection_warning")
                ) {
                    Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = StatusError, modifier = Modifier.size(16.dp))
                    Text(
                        "Prompt injection detected inside worker proof — quarantined for manual review.",
                        style = MaterialTheme.typography.bodySmall,
                        color = StatusError
                    )
                }
            }
            assessment.securityFlags.forEach { flag ->
                Text("• $flag", style = MaterialTheme.typography.labelSmall, color = StatusWarning)
            }
            if (assessment.suggestedWorkerFeedback.isNotBlank()) {
                Text(
                    "Suggested feedback: ${assessment.suggestedWorkerFeedback}",
                    style = MaterialTheme.typography.labelSmall,
                    color = AciBlueBright
                )
            }
            Text(
                "Auto action taken: ${assessment.autoActionTaken}",
                style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        if (state.isConfigured) {
            HorizontalDivider()
            Text("Protected Employer Actions (Confirmation Required)", style = MaterialTheme.typography.labelMedium)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = actionTaskId,
                    onValueChange = { actionTaskId = it },
                    label = { Text("Task ID") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = actionProofId,
                    onValueChange = { actionProofId = it },
                    label = { Text("Proof ID") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = actionAmountCents,
                    onValueChange = { actionAmountCents = it.filter { ch -> ch.isDigit() } },
                    label = { Text("Exact total (cents)") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = rejectReason,
                    onValueChange = { rejectReason = it },
                    label = { Text("Refusal reason") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = {
                        onPrepareAction(
                            "fund_task",
                            JSONObject().put("task_id", actionTaskId.trim()),
                            actionAmountCents.toIntOrNull()
                        )
                    },
                    enabled = actionTaskId.isNotBlank() && !state.isBusy,
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_prepare_fund_button")
                ) { Text("Prepare fund_task") }
                OutlinedButton(
                    onClick = {
                        onPrepareAction(
                            "approve_proof",
                            JSONObject().put("proof_id", actionProofId.trim()),
                            actionAmountCents.toIntOrNull()
                        )
                    },
                    enabled = actionProofId.isNotBlank() && !state.isBusy,
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_prepare_approve_button")
                ) { Text("Prepare approve_proof") }
                OutlinedButton(
                    onClick = {
                        onPrepareAction(
                            "reject_proof",
                            JSONObject()
                                .put("proof_id", actionProofId.trim())
                                .put("reason", rejectReason.trim()),
                            null
                        )
                    },
                    enabled = actionProofId.isNotBlank() && rejectReason.trim().length >= 3 && !state.isBusy,
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_prepare_reject_button")
                ) { Text("Prepare reject_proof") }
                OutlinedButton(
                    onClick = {
                        onPrepareAction(
                            "change_task",
                            JSONObject().put("task_id", actionTaskId.trim()).put("action", "cancel"),
                            null
                        )
                    },
                    enabled = actionTaskId.isNotBlank() && !state.isBusy,
                    modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).testTag("mcp_prepare_cancel_button")
                ) { Text("Prepare cancel") }
            }
        }

        if (state.actionExecutionResultJson != null) {
            Text(
                text = state.actionExecutionResultJson.take(900),
                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }

    val pending = state.pendingConfirmation
    if (pending != null) {
        McpActionConfirmationDialog(
            request = pending,
            isBusy = state.isBusy,
            onConfirm = onConfirmPendingAction,
            onDismiss = onDismissPendingConfirmation
        )
    }
}

@Composable
fun McpActionConfirmationDialog(
    request: McpConfirmationRequest,
    isBusy: Boolean,
    onConfirm: (secondConfirmed: Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    var secondChecked by remember(request.id) { mutableStateOf(false) }
    val needsSecond = request.requiresSecondConfirmation || request.spendsMoney || request.irreversible

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                text = if (request.spendsMoney || request.irreversible) {
                    "Confirm Sensitive Action"
                } else {
                    "Confirm Employer Action"
                }
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Tool: ${request.toolName} (Scope: ${request.requiredScope})",
                    style = MaterialTheme.typography.labelMedium.copy(fontFamily = FontFamily.Monospace)
                )
                if (request.approvedTotalMinor != null) {
                    Text(
                        text = "Exact amount: ${request.currency} ${"%.2f".format(request.approvedTotalMinor / 100.0)}",
                        style = MaterialTheme.typography.titleSmall,
                        color = StatusError
                    )
                }
                Text(request.previewSummary, style = MaterialTheme.typography.bodySmall)
                request.riskReasons.forEach { reason ->
                    Text("• $reason", style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                }
                if (request.previewError != null) {
                    Text(request.previewError, style = MaterialTheme.typography.labelSmall, color = StatusError)
                }
                if (needsSecond) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Checkbox(
                            checked = secondChecked,
                            onCheckedChange = { secondChecked = it },
                            modifier = Modifier.testTag("mcp_second_confirm_checkbox")
                        )
                        Text(
                            text = if (request.spendsMoney) {
                                "I explicitly authorize this exact charge / payment."
                            } else {
                                "I understand this action may be irreversible."
                            },
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(if (needsSecond) secondChecked else true) },
                enabled = !isBusy && (!needsSecond || secondChecked),
                colors = if (request.spendsMoney || request.irreversible) {
                    ButtonDefaults.buttonColors(containerColor = StatusError)
                } else {
                    ButtonDefaults.buttonColors()
                },
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("mcp_confirm_execute_button")
            ) {
                Text(if (request.spendsMoney) "Authorize & Execute" else "Confirm")
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("mcp_confirm_cancel_button")
            ) { Text("Cancel") }
        },
        modifier = Modifier.testTag("mcp_confirmation_dialog")
    )
}
