package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Calculate
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Engineering
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Science
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.ui.IntelligenceHubState
import com.example.ui.IntelligenceHubTab

@Composable
fun IntelligenceHubScreen(
    connectionState: BackendConnectionState,
    state: IntelligenceHubState,
    onSelectTab: (IntelligenceHubTab) -> Unit,
    onRefreshSources: () -> Unit,
    onResearchQueryChange: (String) -> Unit,
    onRunResearch: () -> Unit,
    onReasoningInputChange: (String) -> Unit = {},
    onBayesPriorChange: (String) -> Unit = {},
    onBayesSensitivityChange: (String) -> Unit = {},
    onBayesFalsePositiveChange: (String) -> Unit = {},
    onScanFallacies: () -> Unit = {},
    onDecomposeGoal: () -> Unit = {},
    onRunBayes: () -> Unit = {},
    onScienceExpressionChange: (String) -> Unit,
    onScienceFrequencyChange: (String) -> Unit,
    onEvaluateMath: () -> Unit,
    onAnalyzeFrequency: () -> Unit,
    onMediaTitleChange: (String) -> Unit,
    onMediaConceptChange: (String) -> Unit,
    onGenerateVideoPlan: () -> Unit,
    onGenerateMusicPlan: () -> Unit,
    onRefreshSpecialists: () -> Unit,
    onSpecialistGoalChange: (String) -> Unit,
    onRunSpecialists: () -> Unit,
    onScaffoldNameChange: (String) -> Unit,
    onScaffoldGoalChange: (String) -> Unit,
    onScaffoldTemplateChange: (String) -> Unit,
    onScaffoldProject: () -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
            .testTag("intelligence_hub_screen")
    ) {
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Intelligence Hub",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Text(
                    text = "40 free open sources, offline reasoning & math, media, 15 specialists & scaffolder",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            IconButton(
                onClick = {
                    onRefreshSources()
                    onRefreshSpecialists()
                },
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("hub_refresh_button")
            ) {
                Icon(
                    imageVector = Icons.Filled.Refresh,
                    contentDescription = "Refresh Intelligence Hub data"
                )
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(IntelligenceHubTab.entries) { tab ->
                FilterChip(
                    selected = state.selectedTab == tab,
                    onClick = { onSelectTab(tab) },
                    label = {
                        val suffix = when (tab) {
                            IntelligenceHubTab.SOURCES -> if (state.sourcesCount > 0) " (${state.sourcesCount})" else ""
                            IntelligenceHubTab.SPECIALISTS -> if (state.specialists.isNotEmpty()) " (${state.specialists.size})" else ""
                            else -> ""
                        }
                        Text("${tab.label}$suffix", maxLines = 1)
                    },
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag(tab.testTag)
                )
            }
        }

        if (connectionState !is BackendConnectionState.Connected) {
            Spacer(modifier = Modifier.height(10.dp))
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Connect your ACI backend in Settings to run live queries.",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    OutlinedButton(
                        onClick = onNavigateToSettings,
                        modifier = Modifier.testTag("hub_open_settings_button")
                    ) {
                        Text("Settings")
                    }
                }
            }
        }

        if (state.isLoading) {
            Spacer(modifier = Modifier.height(12.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                CircularProgressIndicator(strokeWidth = 2.dp)
                Text("Running on ACI backend…", style = MaterialTheme.typography.bodySmall)
            }
        }

        state.errorMessage?.let { err ->
            Spacer(modifier = Modifier.height(8.dp))
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = err,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onErrorContainer,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        when (state.selectedTab) {
            IntelligenceHubTab.SOURCES -> SourcesTabContent(state, onRefreshSources)
            IntelligenceHubTab.RESEARCH -> ResearchTabContent(state, onResearchQueryChange, onRunResearch)
            IntelligenceHubTab.REASON -> ReasonTabContent(
                state = state,
                onInputChange = onReasoningInputChange,
                onPriorChange = onBayesPriorChange,
                onSensitivityChange = onBayesSensitivityChange,
                onFalsePositiveChange = onBayesFalsePositiveChange,
                onScanFallacies = onScanFallacies,
                onDecomposeGoal = onDecomposeGoal,
                onRunBayes = onRunBayes
            )
            IntelligenceHubTab.SCIENCE -> ScienceTabContent(
                state,
                onScienceExpressionChange,
                onScienceFrequencyChange,
                onEvaluateMath,
                onAnalyzeFrequency
            )
            IntelligenceHubTab.MEDIA -> MediaTabContent(
                state,
                onMediaTitleChange,
                onMediaConceptChange,
                onGenerateVideoPlan,
                onGenerateMusicPlan
            )
            IntelligenceHubTab.SPECIALISTS -> SpecialistsTabContent(
                state,
                onRefreshSpecialists,
                onSpecialistGoalChange,
                onRunSpecialists
            )
            IntelligenceHubTab.SCAFFOLDER -> ScaffolderTabContent(
                state,
                onScaffoldNameChange,
                onScaffoldGoalChange,
                onScaffoldTemplateChange,
                onScaffoldProject
            )
        }
    }
}

@Composable
private fun SourcesTabContent(state: IntelligenceHubState, onRefresh: () -> Unit) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.Public, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "${state.sourcesCount.coerceAtLeast(state.sources.size)} Zero-Cost Keyless Sources",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Medium
                    )
                }
                OutlinedButton(
                    onClick = onRefresh,
                    modifier = Modifier.testTag("hub_sources_load_button")
                ) {
                    Text("Load")
                }
            }
        }
        items(state.sources, key = { it.id }) { src ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(src.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(
                        text = "${src.host} · ${src.evidenceClass} · Free, no key",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (src.categories.isNotEmpty()) {
                        Text(
                            text = src.categories.joinToString(", "),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun ResearchTabContent(
    state: IntelligenceHubState,
    onQueryChange: (String) -> Unit,
    onRun: () -> Unit
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.researchQuery,
                onValueChange = onQueryChange,
                label = { Text("Research query (uses 40 free open sources)") },
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("hub_research_input"),
                singleLine = true
            )
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = onRun,
                enabled = !state.isLoading && state.researchQuery.trim().length >= 2,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("hub_research_run_button")
            ) {
                Icon(Icons.Filled.Science, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Run Multi-Source Research")
            }
        }
        state.researchResult?.let { res ->
            item {
                Text(res.disclosure, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
            }
            items(res.findings) { f ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(f.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        Text(
                            "${f.sourceName} · ${f.evidenceClass} · ${f.freshnessStatus}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(f.summary, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            if (res.knowledgeGaps.isNotEmpty()) {
                item {
                    Card(modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text("Knowledge gaps", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                            res.knowledgeGaps.forEach { gap ->
                                Text("• $gap", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun ReasonTabContent(
    state: IntelligenceHubState,
    onInputChange: (String) -> Unit,
    onPriorChange: (String) -> Unit,
    onSensitivityChange: (String) -> Unit,
    onFalsePositiveChange: (String) -> Unit,
    onScanFallacies: () -> Unit,
    onDecomposeGoal: () -> Unit,
    onRunBayes: () -> Unit
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.reasoningInput,
                onValueChange = onInputChange,
                label = { Text("Claim, argument, or goal (works offline + live)") },
                modifier = Modifier.fillMaxWidth().testTag("hub_reason_input"),
                minLines = 2
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = onScanFallacies,
                    enabled = !state.isLoading && state.reasoningInput.isNotBlank(),
                    modifier = Modifier.weight(1f).testTag("hub_reason_fallacies_button")
                ) {
                    Icon(Icons.Filled.Psychology, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Scan Biases")
                }
                OutlinedButton(
                    onClick = onDecomposeGoal,
                    enabled = !state.isLoading && state.reasoningInput.trim().length >= 4,
                    modifier = Modifier.weight(1f).testTag("hub_reason_decompose_button")
                ) {
                    Text("Decompose")
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                text = "Exact Bayesian Belief Updater",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Medium
            )
            Spacer(Modifier.height(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(
                    value = state.bayesPrior,
                    onValueChange = onPriorChange,
                    label = { Text("Prior") },
                    singleLine = true,
                    modifier = Modifier.weight(1f).testTag("hub_bayes_prior_input")
                )
                OutlinedTextField(
                    value = state.bayesSensitivity,
                    onValueChange = onSensitivityChange,
                    label = { Text("Sens.") },
                    singleLine = true,
                    modifier = Modifier.weight(1f).testTag("hub_bayes_sens_input")
                )
                OutlinedTextField(
                    value = state.bayesFalsePositive,
                    onValueChange = onFalsePositiveChange,
                    label = { Text("FP") },
                    singleLine = true,
                    modifier = Modifier.weight(1f).testTag("hub_bayes_fp_input")
                )
            }
            Spacer(Modifier.height(6.dp))
            OutlinedButton(
                onClick = onRunBayes,
                enabled = !state.isLoading,
                modifier = Modifier.fillMaxWidth().testTag("hub_bayes_run_button")
            ) {
                Text("Compute Posterior Probability")
            }
        }
        state.reasoningOutput?.let { out ->
            item {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = out,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun ScienceTabContent(
    state: IntelligenceHubState,
    onExpressionChange: (String) -> Unit,
    onFrequencyChange: (String) -> Unit,
    onEvaluate: () -> Unit,
    onAnalyzeFreq: () -> Unit
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.scienceExpression,
                onValueChange = onExpressionChange,
                label = { Text("Safe math expression (no eval)") },
                modifier = Modifier.fillMaxWidth().testTag("hub_science_expr_input"),
                singleLine = true
            )
            Spacer(Modifier.height(6.dp))
            Button(
                onClick = onEvaluate,
                enabled = !state.isLoading,
                modifier = Modifier.fillMaxWidth().testTag("hub_science_eval_button")
            ) {
                Icon(Icons.Filled.Calculate, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Evaluate Expression")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = state.scienceFrequencyHz,
                onValueChange = onFrequencyChange,
                label = { Text("Frequency (Hz) for wavelength & harmonics") },
                modifier = Modifier.fillMaxWidth().testTag("hub_science_freq_input"),
                singleLine = true
            )
            Spacer(Modifier.height(6.dp))
            OutlinedButton(
                onClick = onAnalyzeFreq,
                enabled = !state.isLoading,
                modifier = Modifier.fillMaxWidth().testTag("hub_science_freq_button")
            ) {
                Text("Analyze Frequency & Harmonics")
            }
        }
        state.scienceOutput?.let { out ->
            item {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = out,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun MediaTabContent(
    state: IntelligenceHubState,
    onTitleChange: (String) -> Unit,
    onConceptChange: (String) -> Unit,
    onVideoPlan: () -> Unit,
    onMusicPlan: () -> Unit
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.mediaTitle,
                onValueChange = onTitleChange,
                label = { Text("Production title") },
                modifier = Modifier.fillMaxWidth().testTag("hub_media_title_input"),
                singleLine = true
            )
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(
                value = state.mediaConcept,
                onValueChange = onConceptChange,
                label = { Text("Concept / visual direction") },
                modifier = Modifier.fillMaxWidth().testTag("hub_media_concept_input")
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = onVideoPlan,
                    enabled = !state.isLoading,
                    modifier = Modifier.weight(1f).testTag("hub_media_video_button")
                ) {
                    Icon(Icons.Filled.Movie, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Storyboard")
                }
                OutlinedButton(
                    onClick = onMusicPlan,
                    enabled = !state.isLoading,
                    modifier = Modifier.weight(1f).testTag("hub_media_music_button")
                ) {
                    Text("Music Theory")
                }
            }
            Text(
                text = "Generates structured plans, shotlists, continuity notes & chord progressions (no MP4/audio rendering).",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp)
            )
        }
        state.mediaOutput?.let { out ->
            item {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(out, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(12.dp))
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun SpecialistsTabContent(
    state: IntelligenceHubState,
    onRefresh: () -> Unit,
    onGoalChange: (String) -> Unit,
    onRun: () -> Unit
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.specialistGoal,
                onValueChange = onGoalChange,
                label = { Text("Engineering goal to review") },
                modifier = Modifier.fillMaxWidth().testTag("hub_specialist_goal_input")
            )
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = onRun,
                    enabled = !state.isLoading && state.specialistGoal.isNotBlank(),
                    modifier = Modifier.weight(1f).testTag("hub_specialists_run_button")
                ) {
                    Icon(Icons.Filled.Engineering, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Run Panel")
                }
                OutlinedButton(onClick = onRefresh, modifier = Modifier.testTag("hub_specialists_load_button")) {
                    Text("List 15")
                }
            }
            if (state.specialistsDisclosure.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = state.specialistsDisclosure,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
        state.specialistRunResult?.let { run ->
            items(run.findings) { f ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text("${f.domain} · ${f.status.uppercase()}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        Text(f.executionMode, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        Text(f.summary, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
        items(state.specialists, key = { it.id }) { s ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(s.domain, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text("${s.executionMode} · ${s.backedByModules.joinToString(", ")}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    Text(s.description, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun ScaffolderTabContent(
    state: IntelligenceHubState,
    onNameChange: (String) -> Unit,
    onGoalChange: (String) -> Unit,
    onTemplateChange: (String) -> Unit,
    onScaffold: () -> Unit
) {
    val templates = listOf("cloudflare_worker_api", "android_compose", "web_ts", "cli_library")
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            OutlinedTextField(
                value = state.scaffoldName,
                onValueChange = onNameChange,
                label = { Text("Project name") },
                modifier = Modifier.fillMaxWidth().testTag("hub_scaffold_name_input"),
                singleLine = true
            )
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(
                value = state.scaffoldGoal,
                onValueChange = onGoalChange,
                label = { Text("Product goal") },
                modifier = Modifier.fillMaxWidth().testTag("hub_scaffold_goal_input")
            )
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(templates) { tpl ->
                    FilterChip(
                        selected = state.scaffoldTemplate == tpl,
                        onClick = { onTemplateChange(tpl) },
                        label = { Text(tpl, maxLines = 1) },
                        modifier = Modifier.minimumInteractiveComponentSize()
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = onScaffold,
                enabled = !state.isLoading && state.scaffoldName.isNotBlank() && state.scaffoldGoal.isNotBlank(),
                modifier = Modifier.fillMaxWidth().testTag("hub_scaffold_run_button")
            ) {
                Icon(Icons.Filled.Code, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Generate Starter Project")
            }
        }
        state.scaffoldResult?.let { res ->
            item {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("${res.projectName} v${res.version} (${res.template})", fontWeight = FontWeight.SemiBold)
                        Text("${res.files.size} files · ${res.totalBytes} bytes · Publication requires owner approval: ${res.publicationRequiresApproval}", style = MaterialTheme.typography.bodySmall)
                        res.files.forEach { file ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Filled.Build, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("${file.path} (${file.role}, ${file.bytes} B)", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(res.honestDisclosure, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}
