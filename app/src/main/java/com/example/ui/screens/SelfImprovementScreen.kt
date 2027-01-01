package com.example.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementPipelineReport
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.ui.SelfImprovementUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.CharcoalHairlineSubtle
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import kotlin.math.roundToInt

private enum class ImprovementTab(val label: String, val tag: String) {
    Proposals("Proposals", "si_tab_proposals"),
    Missions("Missions", "si_tab_missions"),
    Capabilities("Capabilities", "si_tab_capabilities"),
    Learning("Learning", "si_tab_learning"),
    Audit("Audit", "si_tab_audit")
}

@Composable
fun SelfImprovementScreen(
    connectionState: BackendConnectionState,
    state: SelfImprovementUiState,
    onRefresh: () -> Unit,
    onRunAnalysis: (Boolean) -> Unit,
    onRunCycle: () -> Unit = {},
    onCheckGitHub: () -> Unit = {},
    onRefreshMetrics: () -> Unit = {},
    onOpenProposal: (String) -> Unit,
    onDismissProposal: () -> Unit,
    onPlanProposal: (String) -> Unit,
    onGenerateCode: (String) -> Unit = {},
    onSubmitPr: (String) -> Unit = {},
    onCheckCi: (String) -> Unit = {},
    onRepairProposal: (String) -> Unit = {},
    onRunPipeline: (String) -> Unit = {},
    onDecideProposal: (String, String, String?) -> Unit,
    onCreateMission: (String, String, String?) -> Unit,
    onCreateMissionForProposal: (String, String, String?, String?) -> Unit = { title, objective, _, taskType ->
        onCreateMission(title, objective, taskType)
    },
    onPauseMission: (String) -> Unit,
    onResumeMission: (String) -> Unit,
    onStepMission: (String) -> Unit,
    onCancelMission: (String) -> Unit = {},
    onLearningQueryChange: (String) -> Unit,
    onSearchLearning: () -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    var activeTab by remember { mutableStateOf(ImprovementTab.Proposals) }
    var showCreateMission by remember { mutableStateOf(false) }

    val status = state.status
    val metrics = status?.metrics

    Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 760.dp)
                .fillMaxSize()
                .testTag("si_list")
        ) {
            item(key = "si_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Self-Improvement Engine",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Owner-controlled discovery, isolated PRs, bounded repairs, and honest verification.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (state.isLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(22.dp),
                                strokeWidth = 2.dp,
                                color = AciBlueBright
                            )
                        } else {
                            IconButton(
                                onClick = onRefresh,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("si_refresh_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Refresh,
                                    contentDescription = stringResource(R.string.cd_refresh_status),
                                    tint = AciBlueBright
                                )
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        StatusPill(
                            label = if (status?.githubConfigured == true) "GITHUB READY" else "GITHUB UNCONFIGURED",
                            dotColor = if (status?.githubConfigured == true) StatusVerified else StatusWarning,
                            containerColor = if (status?.githubConfigured == true) StatusVerifiedContainer else StatusWarningContainer,
                            contentColor = if (status?.githubConfigured == true) StatusVerified else StatusWarning
                        )
                        StatusPill(
                            label = if (status?.aiConfigured == true) "AI CONFIGURED" else "AI UNCONFIGURED",
                            dotColor = if (status?.aiConfigured == true) AciBlueBright else StatusIdle,
                            containerColor = if (status?.aiConfigured == true) AciBlueContainer else StatusIdleContainer,
                            contentColor = if (status?.aiConfigured == true) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        StatusPill(
                            label = if (state.auditChainValid) "AUDIT INTACT" else "AUDIT BROKEN",
                            dotColor = if (state.auditChainValid) StatusVerified else StatusError,
                            containerColor = if (state.auditChainValid) StatusVerifiedContainer else StatusErrorContainer,
                            contentColor = if (state.auditChainValid) StatusVerified else StatusError
                        )
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = { onRunAnalysis(false) },
                            enabled = !state.isAnalyzing,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("si_analyze_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.AutoFixHigh,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text(if (state.isAnalyzing) "Scanning..." else "Run Scan")
                        }
                        OutlinedButton(
                            onClick = { onRunAnalysis(true) },
                            enabled = !state.isAnalyzing && status?.aiConfigured == true,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("si_ai_analyze_button")
                        ) {
                            Text("AI Scan")
                        }
                        OutlinedButton(
                            onClick = onRunCycle,
                            enabled = !state.isAnalyzing,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("si_cycle_button")
                        ) {
                            Text("Auto Cycle")
                        }
                        OutlinedButton(
                            onClick = onCheckGitHub,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("si_check_github_button")
                        ) {
                            Text("Check GitHub")
                        }
                        if (activeTab == ImprovementTab.Missions) {
                            OutlinedButton(
                                onClick = { showCreateMission = true },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("si_new_mission_button")
                            ) {
                                Text("New Mission")
                            }
                        }
                    }
                    if (!state.githubCheckNote.isNullOrBlank()) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = state.githubCheckNote,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            if (metrics != null) {
                item(key = "si_metrics") {
                    AciCard {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Honest Coverage & Health",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            TextButton(
                                onClick = onRefreshMetrics,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("si_metrics_refresh_button")
                            ) {
                                Text("Refresh")
                            }
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        CoverageBarRow(
                            label = "Implemented",
                            pct = metrics.implementationCoveragePct,
                            color = AciBlueBright
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        CoverageBarRow(
                            label = "Verified Operational",
                            pct = metrics.verifiedOperationalPct,
                            color = StatusVerified
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "Backlog: ${metrics.backlogCount}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "Test Pass: ${metrics.testSuccessRate.roundToInt()}%",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "Fixed: ${metrics.defectsFixed}/${metrics.defectsDetected}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "Auto Done: ${metrics.autonomousCompletionRate.roundToInt()}%",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "Regression: ${metrics.regressionRate.roundToInt()}%",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "API Rel: ${metrics.apiReliabilityRate.roundToInt()}%",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            state.intelligence?.let { intel ->
                item(key = "si_intelligence") {
                    AciCard(modifier = Modifier.testTag("si_intelligence_card")) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Engineering Intelligence v${intel.engineVersion}",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onBackground,
                                modifier = Modifier.weight(1f)
                            )
                            if (!intel.googleDriveRequired) {
                                StatusPill(
                                    label = "NO DRIVE REQUIRED",
                                    dotColor = StatusVerified,
                                    containerColor = StatusVerifiedContainer,
                                    contentColor = StatusVerified
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                        val g = intel.dependencyGraph
                        Text(
                            text = "Graph: ${g.totalFiles} files · ${g.edgeCount} edges · ${g.crossLayerLinks} API links · ${g.untestedSourceFiles} untested",
                            style = MaterialTheme.typography.labelMedium,
                            color = AciBlueBright
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        val m = intel.epistemicMemory
                        Text(
                            text = "Memory: ${m.verifiedFacts} facts · ${m.hypotheses} hyp · ${m.failedAssumptions} failed · ${m.ownerDecisions} decisions · ${m.staleCount} stale",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "Safety Bench (${intel.safetyTotalCases}): F1 ${intel.safetyF1Pct.roundToInt()}% · P ${intel.safetyPrecisionPct.roundToInt()}% · R ${intel.safetyRecallPct.roundToInt()}% · Min Priority ${intel.worthwhilePriorityThreshold}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            if (state.errorMessage != null) {
                item(key = "si_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.ErrorOutline,
                        title = "Self-Improvement Engine Notice",
                        body = state.errorMessage,
                        badgeLabel = if (connectionState is BackendConnectionState.Connected) "CHECK STATUS" else "OFFLINE",
                        actionLabel = if (connectionState is BackendConnectionState.Connected) "Retry" else "Open Settings",
                        onActionClick = if (connectionState is BackendConnectionState.Connected) onRefresh else onNavigateToSettings,
                        actionTestTag = "si_error_action",
                        isError = true
                    )
                }
            }

            item(key = "si_tabs") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ImprovementTab.entries.forEach { tab ->
                        FilterChip(
                            selected = activeTab == tab,
                            onClick = { activeTab = tab },
                            label = { Text(tab.label) },
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag(tab.tag)
                        )
                    }
                }
            }

            when (activeTab) {
                ImprovementTab.Proposals -> {
                    if (state.proposals.isEmpty()) {
                        item(key = "si_proposals_empty") {
                            AciCard {
                                Text(
                                    text = "No proposals yet. Tap Run Scan or sync with the backend to inspect discoveries.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(state.proposals, key = { it.id }) { proposal ->
                            ProposalCard(proposal = proposal, onClick = { onOpenProposal(proposal.id) })
                        }
                    }
                }

                ImprovementTab.Missions -> {
                    if (state.missions.isEmpty()) {
                        item(key = "si_missions_empty") {
                            AciCard {
                                Text(
                                    text = "No missions scheduled. Create a mission to manage bounded autonomous work.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(state.missions, key = { it.id }) { mission ->
                            MissionCard(
                                mission = mission,
                                onPause = { onPauseMission(mission.id) },
                                onResume = { onResumeMission(mission.id) },
                                onStep = { onStepMission(mission.id) },
                                onCancel = { onCancelMission(mission.id) }
                            )
                        }
                    }
                }

                ImprovementTab.Capabilities -> {
                    item(key = "si_capability_forge") {
                        var capabilityObjective by remember { mutableStateOf("") }
                        AciCard(elevated = true) {
                            Text(
                                text = "Build a New Capability",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Describe what ACI should learn to do. ACI will create a code-generation mission so the feature can be implemented, tested, and delivered through the verified development pipeline.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = capabilityObjective,
                                onValueChange = { capabilityObjective = it },
                                label = { Text("What should ACI be able to do?") },
                                placeholder = { Text("Example: create and edit interactive websites from chat requests") },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("si_capability_forge_objective"),
                                minLines = 3
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            Button(
                                onClick = {
                                    val objective = capabilityObjective.trim()
                                    onCreateMission(
                                        "Build capability: " + objective.take(88),
                                        objective,
                                        "generate_code"
                                    )
                                    capabilityObjective = ""
                                },
                                enabled = capabilityObjective.isNotBlank() && !state.isWorkingProposal,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .minimumInteractiveComponentSize()
                                    .testTag("si_capability_forge_start")
                            ) {
                                Text("Start Building Capability")
                            }
                        }
                    }
                    if (state.capabilities.isEmpty()) {
                        item(key = "si_caps_empty") {
                            AciCard {
                                Text(
                                    text = "Capability inventory has not been scanned yet.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(state.capabilities, key = { it.id }) { cap ->
                            AciCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = cap.name,
                                        style = MaterialTheme.typography.titleMedium,
                                        color = MaterialTheme.colorScheme.onBackground,
                                        modifier = Modifier.weight(1f)
                                    )
                                    StatusPill(
                                        label = cap.status.uppercase().replace("_", " "),
                                        dotColor = capabilityColor(cap.status),
                                        containerColor = capabilityContainer(cap.status),
                                        contentColor = capabilityColor(cap.status)
                                    )
                                }
                                if (!cap.notes.isNullOrBlank()) {
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = cap.notes,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }
                }

                ImprovementTab.Learning -> {
                    item(key = "si_learning_search") {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            OutlinedTextField(
                                value = state.learningQuery,
                                onValueChange = onLearningQueryChange,
                                label = { Text("Search lessons & root causes") },
                                singleLine = true,
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("si_learning_search_input")
                            )
                            IconButton(
                                onClick = onSearchLearning,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("si_learning_search_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Search,
                                    contentDescription = "Search learning memory",
                                    tint = AciBlueBright
                                )
                            }
                        }
                    }
                    if (state.learningRecords.isEmpty()) {
                        item(key = "si_learning_empty") {
                            AciCard {
                                Text(
                                    text = "No learning records match this query yet.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(state.learningRecords, key = { it.id }) { rec ->
                            AciCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = rec.title,
                                        style = MaterialTheme.typography.titleMedium,
                                        color = MaterialTheme.colorScheme.onBackground,
                                        modifier = Modifier.weight(1f)
                                    )
                                    StatusPill(
                                        label = rec.recordType.uppercase(),
                                        dotColor = AciBlueBright,
                                        containerColor = AciBlueContainer,
                                        contentColor = AciBlueBright
                                    )
                                }
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = rec.summary,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }

                ImprovementTab.Audit -> {
                    if (state.auditEvents.isEmpty()) {
                        item(key = "si_audit_empty") {
                            AciCard {
                                Text(
                                    text = "No audit events recorded yet.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(state.auditEvents, key = { it.id }) { evt ->
                            AciCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = evt.eventType,
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onBackground
                                    )
                                    Text(
                                        text = evt.actor.uppercase(),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = AciBlueBright
                                    )
                                }
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = evt.summary,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = "Hash: ${evt.eventHash.take(14)}...",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = StatusIdle
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    state.selectedDetail?.let { detail ->
        ProposalDetailDialog(
            detail = detail,
            isWorking = state.isWorkingProposal,
            lastCiSummary = state.lastCiSummary,
            pipeline = state.selectedPipeline?.takeIf { it.proposalId == detail.proposal.id },
            onDismiss = onDismissProposal,
            onPlan = { onPlanProposal(detail.proposal.id) },
            onGenerateCode = { onGenerateCode(detail.proposal.id) },
            onSubmitPr = { onSubmitPr(detail.proposal.id) },
            onCheckCi = { onCheckCi(detail.proposal.id) },
            onRepair = { onRepairProposal(detail.proposal.id) },
            onRunPipeline = { onRunPipeline(detail.proposal.id) },
            onApprove = { onDecideProposal(detail.proposal.id, "approved", "Approved from Android owner console") },
            onReject = { onDecideProposal(detail.proposal.id, "rejected", "Rejected from Android owner console") },
            onRequestChanges = { note ->
                onDecideProposal(
                    detail.proposal.id,
                    "request_changes",
                    note.trim().ifEmpty { "Revision requested from Android owner console" }
                )
            },
            onStartMission = {
                onCreateMissionForProposal(
                    "Improve: ${detail.proposal.title}".take(120),
                    detail.proposal.proposedSolution.ifBlank { detail.proposal.problemDescription },
                    detail.proposal.id,
                    "plan"
                )
                onDismissProposal()
            }
        )
    }

    if (showCreateMission) {
        CreateMissionDialog(
            proposals = state.proposals,
            onDismiss = { showCreateMission = false },
            onCreate = { title, objective, proposalId, taskType ->
                showCreateMission = false
                if (proposalId != null) {
                    onCreateMissionForProposal(title, objective, proposalId, taskType)
                } else {
                    onCreateMission(title, objective, taskType)
                }
            }
        )
    }
}

@Composable
private fun CoverageBarRow(label: String, pct: Double, color: androidx.compose.ui.graphics.Color) {
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = "${pct.roundToInt()}%",
                style = MaterialTheme.typography.labelMedium,
                color = color
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        LinearProgressIndicator(
            progress = { (pct / 100.0).toFloat().coerceIn(0f, 1f) },
            color = color,
            trackColor = CharcoalHairlineSubtle,
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
        )
    }
}

@Composable
private fun ProposalCard(proposal: ImprovementProposalItem, onClick: () -> Unit) {
    AciCard(
        modifier = Modifier
            .clickable(onClick = onClick)
            .testTag("si_proposal_card_${proposal.id}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = proposal.title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f)
            )
            StatusPill(
                label = proposal.status.uppercase().replace("_", " "),
                dotColor = capabilityColor(proposal.status),
                containerColor = capabilityContainer(proposal.status),
                contentColor = capabilityColor(proposal.status)
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = proposal.problemDescription,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 2
        )
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = "Risk: ${proposal.riskLevel.uppercase()} · Priority: ${proposal.priorityScore} · Effort: ${proposal.effortEstimate}",
            style = MaterialTheme.typography.labelSmall,
            color = AciBlueBright
        )
    }
}

@Composable
private fun MissionCard(
    mission: ImprovementMissionItem,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onStep: () -> Unit,
    onCancel: () -> Unit
) {
    val isTerminal = mission.status == "cancelled" || mission.status == "completed"
    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = mission.title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f)
            )
            StatusPill(
                label = mission.status.uppercase().replace("_", " "),
                dotColor = when (mission.status) {
                    "active" -> StatusVerified
                    "cancelled", "failed" -> StatusError
                    else -> StatusWarning
                },
                containerColor = when (mission.status) {
                    "active" -> StatusVerifiedContainer
                    "cancelled", "failed" -> StatusErrorContainer
                    else -> StatusWarningContainer
                },
                contentColor = when (mission.status) {
                    "active" -> StatusVerified
                    "cancelled", "failed" -> StatusError
                    else -> StatusWarning
                }
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = mission.objective,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (!mission.summary.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = mission.summary,
                style = MaterialTheme.typography.labelSmall,
                color = AciBlueBright
            )
        }
        if (mission.tasks.isNotEmpty()) {
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Tasks (${mission.tasks.size})",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onBackground
            )
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                mission.tasks.take(6).forEach { task ->
                    val prPart = task.prNumber?.let { " · PR #$it" } ?: ""
                    val branchPart = task.branchName?.let { " · $it" } ?: ""
                    val errPart = task.lastError?.take(80)?.let { " — $it" } ?: ""
                    Text(
                        text = "• ${task.taskType} [${task.status}] (${task.attemptCount}/${task.maxAttempts})$branchPart$prPart$errPart",
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = capabilityColor(task.status)
                    )
                }
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (mission.status == "active") {
                OutlinedButton(
                    onClick = onPause,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("si_mission_pause_${mission.id}")
                ) {
                    Icon(Icons.Outlined.Pause, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Pause")
                }
            } else if (!isTerminal) {
                OutlinedButton(
                    onClick = onResume,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("si_mission_resume_${mission.id}")
                ) {
                    Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Resume")
                }
            }
            Button(
                onClick = onStep,
                enabled = mission.status == "active",
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("si_mission_step_${mission.id}")
            ) {
                Text("Run Step")
            }
            if (!isTerminal) {
                TextButton(
                    onClick = onCancel,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("si_mission_cancel_${mission.id}")
                ) {
                    Text("Cancel", color = StatusError)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProposalDetailDialog(
    detail: ImprovementProposalDetail,
    isWorking: Boolean,
    lastCiSummary: String?,
    pipeline: ImprovementPipelineReport? = null,
    onDismiss: () -> Unit,
    onPlan: () -> Unit,
    onGenerateCode: () -> Unit,
    onSubmitPr: () -> Unit,
    onCheckCi: () -> Unit,
    onRepair: () -> Unit,
    onRunPipeline: () -> Unit = {},
    onApprove: () -> Unit,
    onReject: () -> Unit,
    onRequestChanges: (String) -> Unit,
    onStartMission: () -> Unit = {}
) {
    val p = detail.proposal
    var showRevisionNote by remember { mutableStateOf(false) }
    var revisionNote by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(p.title) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (isWorking) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }
                Text("Status: ${p.status.uppercase()} · Risk: ${p.riskLevel.uppercase()}", style = MaterialTheme.typography.labelMedium, color = AciBlueBright)
                Text("Problem: ${p.problemDescription}", style = MaterialTheme.typography.bodySmall)
                Text("Solution: ${p.proposedSolution}", style = MaterialTheme.typography.bodySmall)
                Text("Risk detail: ${p.riskAssessment}", style = MaterialTheme.typography.bodySmall)
                Text("Verification: ${p.verificationMethod}", style = MaterialTheme.typography.bodySmall)
                if (p.targetFiles.isNotEmpty()) {
                    Text("Targets: ${p.targetFiles.joinToString(", ")}", style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
                }
                if (p.dependencies.isNotEmpty()) {
                    Text("Dependencies: ${p.dependencies.joinToString(", ")}", style = MaterialTheme.typography.bodySmall)
                }
                if (!p.planApproach.isNullOrBlank() || p.planSteps.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Implementation Plan", style = MaterialTheme.typography.labelLarge)
                    p.planApproach?.takeIf { it.isNotBlank() }?.let {
                        Text("Approach: $it", style = MaterialTheme.typography.bodySmall)
                    }
                    p.planSteps.take(6).forEachIndexed { idx, step ->
                        Text("${idx + 1}. $step", style = MaterialTheme.typography.bodySmall)
                    }
                    if (p.planTestPlan.isNotEmpty()) {
                        Text("Tests: ${p.planTestPlan.joinToString("; ")}", style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
                    }
                    p.planRollback?.takeIf { it.isNotBlank() }?.let {
                        Text("Rollback: $it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                if (!lastCiSummary.isNullOrBlank()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("CI Diagnostics", style = MaterialTheme.typography.labelLarge)
                    Text(lastCiSummary, style = MaterialTheme.typography.bodySmall)
                }
                HorizontalDivider(color = CharcoalHairlineSubtle)
                Text("Lifecycle Actions", style = MaterialTheme.typography.labelLarge)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    OutlinedButton(
                        onClick = onStartMission,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_start_mission_from_proposal_button")
                    ) { Text("Start Mission") }
                    OutlinedButton(
                        onClick = onGenerateCode,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_generate_code_button")
                    ) { Text("Generate") }
                    OutlinedButton(
                        onClick = onSubmitPr,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_submit_pr_button")
                    ) { Text("Submit PR") }
                    OutlinedButton(
                        onClick = onCheckCi,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_check_ci_button")
                    ) { Text("Check CI") }
                    OutlinedButton(
                        onClick = onRepair,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_repair_button")
                    ) { Text("Repair") }
                    OutlinedButton(
                        onClick = onRunPipeline,
                        enabled = !isWorking,
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_run_pipeline_button")
                    ) { Text("10-Stage Audit") }
                }
                if (pipeline != null) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.testTag("si_pipeline_report_section")
                    ) {
                        Text(
                            "10-Stage Pipeline (${pipeline.overallStatus.uppercase().replace("_", " ")})",
                            style = MaterialTheme.typography.labelLarge,
                            color = AciBlueBright
                        )
                        Text(
                            "Mode: ${pipeline.executionMode} · Blast radius: ${pipeline.impact.blastRadiusScore}/100 (${pipeline.impact.riskTier.uppercase()})",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (pipeline.impact.crossLayerApiCount > 0 || pipeline.impact.overlappingMissionCount > 0) {
                            Text(
                                "Cross-layer APIs: ${pipeline.impact.crossLayerApiCount} · Overlapping missions: ${pipeline.impact.overlappingMissionCount}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        pipeline.failureCategory?.let { cat ->
                            val fixText = if (pipeline.codeFixable == true) "code-fixable" else "non-code"
                            Text(
                                "Failure class: $cat ($fixText)",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (pipeline.codeFixable == true) StatusWarning else StatusError
                            )
                        }
                        pipeline.selectedStrategy?.let { strat ->
                            Text(
                                "Selected strategy: $strat",
                                style = MaterialTheme.typography.labelSmall,
                                color = StatusVerified
                            )
                        }
                        pipeline.stages.sortedBy { it.order }.forEach { st ->
                            Text(
                                "${st.order}. ${st.stage} [${st.status.uppercase()}] — ${st.summary}",
                                style = MaterialTheme.typography.labelSmall,
                                fontFamily = FontFamily.Monospace,
                                color = when (st.status) {
                                    "passed" -> StatusVerified
                                    "blocked" -> StatusError
                                    "warning" -> StatusWarning
                                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                                }
                            )
                        }
                    }
                }
                if (detail.codeChanges.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Code Changes (${detail.codeChanges.size})", style = MaterialTheme.typography.labelLarge)
                    detail.codeChanges.take(3).forEach { cc ->
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                "• ${cc.branchName} [${cc.safetyCheckStatus}]${cc.commitSha?.let { " @${it.take(7)}" } ?: ""}${cc.prNumber?.let { " PR #$it" } ?: ""}",
                                style = MaterialTheme.typography.bodySmall
                            )
                            cc.prUrl?.takeIf { it.isNotBlank() }?.let { url ->
                                Text(url, style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
                            }
                            if (cc.diffSummary.isNotBlank()) {
                                Text(
                                    cc.diffSummary.take(260),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
                if (detail.codePatches.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Validated Patches (${detail.codePatches.size})", style = MaterialTheme.typography.labelLarge)
                    detail.codePatches.take(4).forEach { patch ->
                        val basePart = patch.baseCommitSha?.let { " base:${it.take(7)}" } ?: ""
                        val branchPart = patch.expectedBranchHeadSha?.let { " head:${it.take(7)}" } ?: ""
                        Text(
                            "• [${patch.action}] ${patch.filePath} (${patch.byteSize}B)$basePart$branchPart${patch.contentSha256?.let { " sha:${it.take(8)}" } ?: ""}",
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace
                        )
                    }
                }
                if (detail.testRuns.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Test Runs (${detail.testRuns.size})", style = MaterialTheme.typography.labelLarge)
                    detail.testRuns.take(3).forEach { tr ->
                        Text(
                            "• ${tr.suiteName}: ${tr.status} (${tr.passedCount} pass / ${tr.failedCount} fail)",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
                if (detail.repairAttempts.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Repairs (${detail.repairAttempts.size})", style = MaterialTheme.typography.labelLarge)
                    detail.repairAttempts.take(3).forEach { ra ->
                        Text("• #${ra.attemptNumber} [${ra.outcome}]: ${ra.diagnosis}", style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (detail.approvals.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Owner Decisions (${detail.approvals.size})", style = MaterialTheme.typography.labelLarge)
                    detail.approvals.take(3).forEach { ap ->
                        val notePart = ap.ownerNote?.takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""
                        Text("• ${ap.decision.uppercase()}$notePart", style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (detail.learningRecords.isNotEmpty()) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    Text("Lessons Learned (${detail.learningRecords.size})", style = MaterialTheme.typography.labelLarge)
                    detail.learningRecords.take(3).forEach { lr ->
                        Text(
                            "• [${lr.recordType}] ${lr.title} (${(lr.confidence * 100).roundToInt()}%): ${lr.summary}",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
                if (showRevisionNote) {
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    OutlinedTextField(
                        value = revisionNote,
                        onValueChange = { revisionNote = it },
                        label = { Text("Revision note") },
                        placeholder = { Text("Describe what ACI should revise before approval") },
                        minLines = 2,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("si_revision_note_input")
                    )
                    Button(
                        onClick = {
                            onRequestChanges(revisionNote)
                            showRevisionNote = false
                            revisionNote = ""
                        },
                        enabled = !isWorking,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("si_submit_revision_button")
                    ) {
                        Text("Submit Revision Request")
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = onApprove,
                enabled = !isWorking,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("si_approve_button")
            ) {
                Icon(Icons.Outlined.CheckCircle, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(4.dp))
                Text("Approve")
            }
        },
        dismissButton = {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                TextButton(
                    onClick = onPlan,
                    enabled = !isWorking,
                    modifier = Modifier.minimumInteractiveComponentSize().testTag("si_plan_button")
                ) { Text("Plan") }
                TextButton(
                    onClick = { showRevisionNote = !showRevisionNote },
                    enabled = !isWorking,
                    modifier = Modifier.minimumInteractiveComponentSize().testTag("si_request_changes_button")
                ) { Text("Revise", color = StatusWarning) }
                TextButton(
                    onClick = onReject,
                    enabled = !isWorking,
                    modifier = Modifier.minimumInteractiveComponentSize().testTag("si_reject_button")
                ) { Text("Reject", color = StatusError) }
                TextButton(onClick = onDismiss, modifier = Modifier.minimumInteractiveComponentSize()) {
                    Text("Close")
                }
            }
        }
    )
}

@Composable
private fun CreateMissionDialog(
    proposals: List<ImprovementProposalItem> = emptyList(),
    onDismiss: () -> Unit,
    onCreate: (String, String, String?, String?) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var objective by remember { mutableStateOf("") }
    var selectedTaskType by remember { mutableStateOf("plan") }
    var selectedProposalId by remember { mutableStateOf<String?>(null) }
    val taskTypes = listOf("analyze", "plan", "generate_code", "submit_pr", "verify", "repair", "learn")
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New Improvement Mission") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (proposals.isNotEmpty()) {
                    Text("Link Proposal (optional)", style = MaterialTheme.typography.labelMedium)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        FilterChip(
                            selected = selectedProposalId == null,
                            onClick = { selectedProposalId = null },
                            label = { Text("Auto-select top") },
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("si_mission_proposal_auto")
                        )
                        proposals.take(8).forEach { proposal ->
                            FilterChip(
                                selected = selectedProposalId == proposal.id,
                                onClick = {
                                    selectedProposalId = proposal.id
                                    if (title.isBlank()) title = "Improve: ${proposal.title}".take(120)
                                    if (objective.isBlank()) objective = proposal.proposedSolution.ifBlank { proposal.problemDescription }
                                },
                                label = { Text(proposal.title.take(26)) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .heightIn(min = 48.dp)
                                    .testTag("si_mission_proposal_${proposal.id}")
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Mission Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("si_mission_title_input")
                )
                OutlinedTextField(
                    value = objective,
                    onValueChange = { objective = it },
                    label = { Text("Objective") },
                    modifier = Modifier.fillMaxWidth().testTag("si_mission_objective_input")
                )
                Text("Initial Stage", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    taskTypes.forEach { stage ->
                        FilterChip(
                            selected = selectedTaskType == stage,
                            onClick = { selectedTaskType = stage },
                            label = { Text(stage) },
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("si_mission_stage_$stage")
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onCreate(title, objective, selectedProposalId, selectedTaskType) },
                enabled = title.isNotBlank() && objective.isNotBlank(),
                modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp).testTag("si_mission_create_confirm")
            ) { Text("Create") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)) {
                Text("Cancel")
            }
        }
    )
}

private fun capabilityColor(status: String) = when (status.lowercase()) {
    "verified_operational", "verified", "approved", "passed" -> StatusVerified
    "blocked", "failed", "failed_exhausted", "rejected", "critical" -> StatusError
    "repairing", "awaiting_approval", "testing", "pr_opened", "skipped", "neutral", "missing", "indeterminate" -> StatusWarning
    "implemented", "tested", "planned", "in_progress" -> AciBlueBright
    else -> StatusIdle
}

private fun capabilityContainer(status: String) = when (status.lowercase()) {
    "verified_operational", "verified", "approved", "passed" -> StatusVerifiedContainer
    "blocked", "failed", "failed_exhausted", "rejected", "critical" -> StatusErrorContainer
    "repairing", "awaiting_approval", "testing", "pr_opened", "skipped", "neutral", "missing", "indeterminate" -> StatusWarningContainer
    "implemented", "tested", "planned", "in_progress" -> AciBlueContainer
    else -> StatusIdleContainer
}
