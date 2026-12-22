package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.ui.components.AciCard
import com.example.ui.theme.AciBlueBright

@Composable
fun DevelopmentPartnerScreen(
    onStartPartnership: (String) -> Unit,
    onOpenSelfImprovement: () -> Unit,
    githubConfigured: Boolean? = null,
    githubRepo: String? = null,
    githubMissing: List<String> = emptyList(),
    githubCheckNote: String? = null,
    isAnalyzing: Boolean = false,
    analysisError: String? = null,
    onCheckGitHub: () -> Unit = {},
    onScanRepository: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    var message by remember {
        mutableStateOf(
            "Begin our ACI Development Partnership. Assess your current real capabilities, limitations, missing connections, and self-development engine. Tell us what you want to achieve next, what support you need from us, and propose a prioritized, measurable plan. Distinguish implemented features from verified working capabilities. Do not claim work is complete without evidence."
        )
    }

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            AciCard(elevated = true) {
                Column {
                    Text("We build ACI together", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "This is ACI's development-partner channel. Ask ACI what it can do, what it cannot yet do, what it wants to achieve, and what help it needs from us.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(12.dp))
                    Text(
                        "Starting the partnership sends your message through ACI's existing conversation service and records an ongoing self-improvement mission. Replies and progress depend on the connected backend and available tools.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        item {
            AciCard(elevated = true) {
                Column {
                    Text("Connect ACI to its GitHub code", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                    Spacer(Modifier.height(8.dp))
                    when (githubConfigured) {
                        true -> Text(
                            "Repository access is configured for ${githubRepo ?: "the configured repository"}. Check the live connection before scanning.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        false -> {
                            val missing = githubMissing.ifEmpty { listOf("GITHUB_TOKEN", "GITHUB_REPO") }
                            Text(
                                "GitHub access is not configured yet. The ACI Worker is missing: ${missing.joinToString(", ")}. Store the token only as a Cloudflare Worker Secret; never paste it into this app or chat.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        null -> Text(
                            "Checking whether the ACI backend has GitHub access. Refresh the self-development engine if this remains unknown.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (!githubCheckNote.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(githubCheckNote, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (!analysisError.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(analysisError, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                    Spacer(Modifier.height(12.dp))
                    OutlinedButton(
                        onClick = onCheckGitHub,
                        modifier = Modifier.fillMaxWidth().testTag("development_partner_check_github")
                    ) { Text("Check GitHub connection") }
                    Spacer(Modifier.height(8.dp))
                    Button(
                        onClick = onScanRepository,
                        enabled = githubConfigured == true && !isAnalyzing,
                        modifier = Modifier.fillMaxWidth().testTag("development_partner_scan_repository")
                    ) {
                        Text(if (isAnalyzing) "Inspecting repository…" else "Inspect GitHub repository")
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "When connected, ACI can inspect repository files, identify improvements and prepare isolated code changes. Owner approval is required before code generation or pull-request submission; merging and production deployment stay separate owner decisions.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        item {
            AciCard {
                Column {
                    Text("Shared goals", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                    Spacer(Modifier.height(8.dp))
                    val goals = listOf(
                        "Identify capability gaps and weaknesses",
                        "Suggest improvements with measurable outcomes",
                        "Research free tools and integrations",
                        "Plan, implement and test approved improvements",
                        "Learn from failures and report honest progress"
                    )
                    goals.forEach { goal ->
                        Text("•  $goal", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.height(5.dp))
                    }
                }
            }
        }
        item {
            AciCard {
                Column {
                    Text("Start the conversation", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = message,
                        onValueChange = { message = it },
                        modifier = Modifier.fillMaxWidth().testTag("development_partner_message"),
                        minLines = 5,
                        label = { Text("Message to ACI") }
                    )
                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = { onStartPartnership(message) },
                        enabled = message.isNotBlank(),
                        modifier = Modifier.fillMaxWidth().testTag("start_development_partnership")
                    ) { Text("Start partnership with ACI") }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = onOpenSelfImprovement,
                        modifier = Modifier.fillMaxWidth().testTag("open_partnership_engine")
                    ) { Text("View self-development engine") }
                }
            }
        }
        item {
            Text(
                "Safety: production deployments, spending, sensitive permissions, account commitments and destructive actions remain under your approval.",
                style = MaterialTheme.typography.bodySmall,
                color = AciBlueBright
            )
        }
    }
}
