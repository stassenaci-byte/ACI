package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachMoney
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.model.AiUsageSummary
import com.example.core.network.UpdateAiSettingsRequestDto
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OpenAiSafeguardsCard(
    usage: AiUsageSummary,
    isLoading: Boolean,
    isSaving: Boolean,
    errorMessage: String?,
    isBackendConfigured: Boolean,
    onRefresh: () -> Unit,
    onSave: (UpdateAiSettingsRequestDto) -> Unit
) {
    val s = usage.settings
    var paidEnabled by remember(s.openaiPaidEnabled) { mutableStateOf(s.openaiPaidEnabled) }
    var selectedModel by remember(s.preferredOpenAiModel) { mutableStateOf(s.preferredOpenAiModel) }
    var visionDetail by remember(s.visionDefaultDetail) { mutableStateOf(s.visionDefaultDetail) }
    var dailyReqText by remember(s.dailyRequestLimit) { mutableStateOf(s.dailyRequestLimit.toString()) }
    var dailyTokenText by remember(s.dailyTokenLimit) { mutableStateOf(s.dailyTokenLimit.toString()) }
    var dailyCostText by remember(s.dailyCostLimitUsd) { mutableStateOf(String.format(Locale.US, "%.2f", s.dailyCostLimitUsd)) }
    var monthlyCostText by remember(s.monthlyCostLimitUsd) { mutableStateOf(String.format(Locale.US, "%.2f", s.monthlyCostLimitUsd)) }

    AciCard(elevated = true, modifier = Modifier.testTag("openai_safeguards_card")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Outlined.AttachMoney, contentDescription = null, tint = AciBlueBright)
                Text("OpenAI Spending Safeguards", style = MaterialTheme.typography.titleMedium)
            }
            IconButton(
                onClick = onRefresh,
                enabled = isBackendConfigured && !isLoading,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("openai_usage_refresh_button")
            ) {
                Icon(Icons.Outlined.Refresh, contentDescription = "Refresh OpenAI usage", tint = AciBlueBright)
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            StatusPill(
                label = if (usage.openaiConfigured) "KEY CONFIGURED" else "KEY NOT SET",
                dotColor = if (usage.openaiConfigured) StatusVerified else StatusWarning,
                containerColor = if (usage.openaiConfigured) StatusVerifiedContainer else StatusWarningContainer,
                contentColor = if (usage.openaiConfigured) StatusVerified else StatusWarning
            )
            StatusPill(
                label = if (s.openaiEnvBlocked) "LOCKED OFF BY ENV" else if (s.openaiPaidEnabled) "PAID ENABLED" else "PAID OFF",
                dotColor = if (s.openaiEnvBlocked) StatusError else if (s.openaiPaidEnabled) StatusWarning else StatusVerified,
                containerColor = if (s.openaiEnvBlocked) StatusIdleContainer else if (s.openaiPaidEnabled) StatusWarningContainer else StatusVerifiedContainer,
                contentColor = if (s.openaiEnvBlocked) StatusError else if (s.openaiPaidEnabled) StatusWarning else StatusVerified
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = "OpenAI API usage is billed per token and is OFF by default. Keys remain strictly on the Cloudflare Worker and are never exposed to Android.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (s.openaiEnvBlocked) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "OPENAI_ALLOW_PAID_USAGE=false is enforced on the Worker environment, so paid calls are blocked.",
                style = MaterialTheme.typography.bodySmall,
                color = StatusError
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = if (paidEnabled) "Allow paid OpenAI requests" else "Keep paid OpenAI disabled",
                style = MaterialTheme.typography.bodyMedium
            )
            Switch(
                checked = paidEnabled,
                onCheckedChange = { paidEnabled = it },
                enabled = isBackendConfigured && !s.openaiEnvBlocked,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("openai_paid_enabled_switch")
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text("Default OpenAI model", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            usage.openaiAllowedModels.forEach { model ->
                FilterChip(
                    selected = selectedModel == model,
                    onClick = { selectedModel = model },
                    label = { Text(model) },
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("openai_model_$model")
                )
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text("Default Vision detail", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf("low" to "Low (default)", "high" to "High").forEach { (key, label) ->
                FilterChip(
                    selected = visionDetail == key,
                    onClick = { visionDetail = key },
                    label = { Text(label) },
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("openai_vision_detail_$key")
                )
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = dailyReqText,
                onValueChange = { dailyReqText = it.filter { ch -> ch.isDigit() } },
                label = { Text("Daily req limit") },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("openai_daily_req_limit")
            )
            OutlinedTextField(
                value = dailyTokenText,
                onValueChange = { dailyTokenText = it.filter { ch -> ch.isDigit() } },
                label = { Text("Daily token limit") },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("openai_daily_token_limit")
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = dailyCostText,
                onValueChange = { dailyCostText = it.filter { ch -> ch.isDigit() || ch == '.' } },
                label = { Text("Daily USD cap") },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("openai_daily_cost_limit")
            )
            OutlinedTextField(
                value = monthlyCostText,
                onValueChange = { monthlyCostText = it.filter { ch -> ch.isDigit() || ch == '.' } },
                label = { Text("Monthly USD cap") },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("openai_monthly_cost_limit")
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        Button(
            onClick = {
                onSave(
                    UpdateAiSettingsRequestDto(
                        openaiPaidEnabled = paidEnabled,
                        preferredOpenAiModel = selectedModel,
                        visionDefaultDetail = visionDetail,
                        dailyRequestLimit = dailyReqText.toIntOrNull(),
                        dailyTokenLimit = dailyTokenText.toIntOrNull(),
                        dailyCostLimitUsd = dailyCostText.toDoubleOrNull(),
                        monthlyCostLimitUsd = monthlyCostText.toDoubleOrNull()
                    )
                )
            },
            enabled = isBackendConfigured && !isSaving,
            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
            modifier = Modifier
                .minimumInteractiveComponentSize()
                .testTag("openai_save_settings_button")
        ) {
            if (isSaving) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                Spacer(modifier = Modifier.width(6.dp))
                Text("Saving...")
            } else {
                Text("Save Spending Limits")
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            StatusPill(
                label = "TODAY: ${usage.today.openaiRequests} req · ${usage.today.openaiTokens} tok · ${String.format(Locale.US, "$%.4f", usage.today.openaiEstimatedCostUsd)}",
                dotColor = AciBlueBright,
                containerColor = AciBlueContainer,
                contentColor = AciBlueBright
            )
            StatusPill(
                label = "MONTH: ${String.format(Locale.US, "$%.4f", usage.month.openaiEstimatedCostUsd)}",
                dotColor = StatusIdle,
                containerColor = StatusIdleContainer,
                contentColor = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Text(
            text = "Remaining today: ${usage.remaining.openaiDailyRequests} req · ${usage.remaining.openaiDailyTokens} tok · ${String.format(Locale.US, "$%.4f", usage.remaining.openaiDailyCostUsd)} (conservative estimate; check OpenAI billing dashboard for exact charges).",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        errorMessage?.let { err ->
            Spacer(modifier = Modifier.height(4.dp))
            Text(err, style = MaterialTheme.typography.bodySmall, color = StatusError)
        }
    }
}
