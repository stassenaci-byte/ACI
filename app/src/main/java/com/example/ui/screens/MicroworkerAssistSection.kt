package com.example.ui.screens

import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ImageSearch
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.model.MicroworkerUiState
import com.example.ui.MicroworkerTaskPreflight
import com.example.ui.components.AciCard
import com.example.ui.components.AciClipboard
import com.example.ui.components.ClipboardCopyResult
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
fun MicroworkerAssistSection(
    state: MicroworkerUiState,
    isBackendConfigured: Boolean,
    onTitleChange: (String) -> Unit,
    onSourceUrlChange: (String) -> Unit,
    onRewardChange: (String) -> Unit,
    onProofTypeChange: (String) -> Unit,
    onInstructionsChange: (String) -> Unit,
    onAnalyzeClick: () -> Unit,
    onProofDraftChange: (String) -> Unit,
    onToggleReviewed: (Boolean) -> Unit,
    onOpenBrowser: () -> Unit,
    onCheckImagesClick: () -> Unit = {},
    onSendToPipelineClick: () -> Unit = {}
) {
    val context = LocalContext.current
    val proofTypes = listOf("screenshot", "text", "url", "code")
    val parsedReward = state.assistRewardText.trim().removePrefix("\\$").toDoubleOrNull()
    val preflightFindings = MicroworkerTaskPreflight.evaluate(
        title = state.assistTitle,
        instructions = state.assistInstructions,
        rewardUsd = parsedReward,
        sourceUrl = state.assistSourceUrl
    )

    AciCard(elevated = true) {
        Text(
            text = "Worker Task Assistant (Safe Manual Workflow)",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "Paste a task copied from microworker.app to check risks, estimate effort and pay rate, explain steps, and prepare a proof draft. ACI never auto-claims or auto-submits tasks.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(10.dp))
        OutlinedTextField(
            value = state.assistTitle,
            onValueChange = onTitleChange,
            label = { Text("Task title") },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("microworker_assist_title")
        )
        Spacer(modifier = Modifier.height(8.dp))
        OutlinedTextField(
            value = state.assistSourceUrl,
            onValueChange = onSourceUrlChange,
            label = { Text("Original task link (optional)") },
            placeholder = { Text("https://microworker.app/...") },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("microworker_assist_source_url")
        )
        Spacer(modifier = Modifier.height(8.dp))
        OutlinedTextField(
            value = state.assistRewardText,
            onValueChange = onRewardChange,
            label = { Text("Reward (USD, optional)") },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("microworker_assist_reward")
        )
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Proof type",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            proofTypes.forEach { type ->
                FilterChip(
                    selected = state.assistProofType == type,
                    onClick = { onProofTypeChange(type) },
                    label = { Text(type.replaceFirstChar { it.uppercase(Locale.US) }) },
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("microworker_assist_proof_$type")
                )
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        OutlinedTextField(
            value = state.assistInstructions,
            onValueChange = onInstructionsChange,
            label = { Text("Instructions copied from microworker.app") },
            minLines = 3,
            maxLines = 8,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("microworker_assist_instructions")
        )
        if (preflightFindings.isNotEmpty()) {
            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = "Before you spend time on this task",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
            preflightFindings.forEach { finding ->
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(
                        imageVector = Icons.Outlined.WarningAmber,
                        contentDescription = if (finding.isStop) "Stop warning" else "Review warning",
                        tint = if (finding.isStop) StatusError else StatusWarning,
                        modifier = Modifier.size(16.dp)
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${if (finding.isStop) "STOP" else "CHECK"} · ${finding.title}",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (finding.isStop) StatusError else StatusWarning
                        )
                        Text(
                            text = finding.detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
            Text(
                text = "These are local caution checks, not a guarantee that a task is safe or genuine.",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (state.assistError != null) {
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = state.assistError,
                style = MaterialTheme.typography.bodySmall,
                color = StatusError,
                modifier = Modifier.testTag("microworker_assist_error")
            )
        }
        Spacer(modifier = Modifier.height(10.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(
                onClick = onAnalyzeClick,
                enabled = isBackendConfigured && !state.isAnalyzingTask,
                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_assist_analyze_button")
            ) {
                if (state.isAnalyzingTask) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.onPrimary
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Analyzing...")
                } else {
                    Icon(Icons.Outlined.AutoAwesome, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Analyze Task")
                }
            }
            OutlinedButton(
                onClick = onOpenBrowser,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_assist_open_browser")
            ) {
                Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(6.dp))
                Text("Open microworker.app")
            }
            OutlinedButton(
                onClick = onCheckImagesClick,
                enabled = isBackendConfigured,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_check_images_button")
            ) {
                Icon(Icons.Outlined.ImageSearch, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(6.dp))
                Text("Check Image & Search")
            }
            OutlinedButton(
                onClick = onSendToPipelineClick,
                enabled = isBackendConfigured && state.assistTitle.trim().length >= 3,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_send_to_pipeline_button")
            ) {
                Text("Rank & Track")
            }
        }
    }

    val result = state.assistResult
    if (result != null) {
        Spacer(modifier = Modifier.height(12.dp))
        AciCard(modifier = Modifier.testTag("microworker_assist_result_card")) {
            val (dot, bg, fg) = suitabilityColors(result.suitability)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = result.title,
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = buildString {
                            append("${result.estimatedMinutesMin}–${result.estimatedMinutesMax} min · ${result.effortTier}")
                            result.estimatedUsdPerHour?.let {
                                append(String.format(Locale.US, " · est $%.2f/hr", it))
                            }
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = AciBlueBright
                    )
                }
                StatusPill(
                    label = result.suitability.replace("_", " ").uppercase(Locale.US),
                    dotColor = dot,
                    containerColor = bg,
                    contentColor = fg
                )
            }
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = result.explanationSummary.ifBlank { result.suitabilityReason },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            if (result.warnings.isNotEmpty()) {
                Spacer(modifier = Modifier.height(10.dp))
                result.warnings.forEach { warning ->
                    val warningColor = if (warning.severity == "high") StatusError else StatusWarning
                    Row(
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.WarningAmber,
                            contentDescription = "Risk warning",
                            tint = warningColor,
                            modifier = Modifier.size(16.dp)
                        )
                        Text(
                            text = "${warning.severity.uppercase(Locale.US)}: ${warning.message}",
                            style = MaterialTheme.typography.bodySmall,
                            color = warningColor
                        )
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                }
            }
            if (result.steps.isNotEmpty()) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Step-by-step checklist",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                result.steps.forEachIndexed { index, step ->
                    Text(
                        text = "${index + 1}. $step",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            if (result.proofRequirements.isNotEmpty()) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Proof requirements",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                result.proofRequirements.forEach { req ->
                    Text(
                        text = "• $req",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                StatusPill(
                    label = "MANUAL BROWSER REQUIRED",
                    dotColor = StatusWarning,
                    containerColor = StatusWarningContainer,
                    contentColor = StatusWarning
                )
                StatusPill(
                    label = "NO AUTO-SUBMIT",
                    dotColor = AciBlueBright,
                    containerColor = AciBlueContainer,
                    contentColor = AciBlueBright
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
            OutlinedTextField(
                value = state.proofDraftText,
                onValueChange = onProofDraftChange,
                label = { Text("Editable proof draft (replace with real completed work)") },
                minLines = 3,
                maxLines = 8,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("microworker_assist_proof_draft")
            )
            Spacer(modifier = Modifier.height(6.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .minimumInteractiveComponentSize()
            ) {
                Checkbox(
                    checked = state.ownerReviewedDraft,
                    onCheckedChange = onToggleReviewed,
                    modifier = Modifier.testTag("microworker_assist_review_checkbox")
                )
                Text(
                    text = "I verified this reflects real work I completed and want to copy it for manual submission on microworker.app.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Spacer(modifier = Modifier.height(8.dp))
            Button(
                onClick = { copyProofToClipboard(context, state.proofDraftText) },
                enabled = state.ownerReviewedDraft && state.proofDraftText.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("microworker_assist_copy_draft")
            ) {
                Icon(Icons.Outlined.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(6.dp))
                Text("Copy Reviewed Draft")
            }
        }
    }
}

private fun copyProofToClipboard(context: Context, text: String) {
    val message = when (val result = AciClipboard.copyPlainText(context, "Microworker proof draft", text)) {
        is ClipboardCopyResult.Success -> "Draft copied"
        is ClipboardCopyResult.Failure -> "Copy failed: ${result.reason}"
    }
    Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
}

internal fun suitabilityColors(suitability: String) = when (suitability.lowercase(Locale.US)) {
    "recommended" -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
    "avoid" -> Triple(StatusError, StatusErrorContainer, StatusError)
    else -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
}
