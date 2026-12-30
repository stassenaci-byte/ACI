package com.example.ui

import com.example.core.intelligence.LocalMathEngine
import com.example.core.intelligence.LocalReasoningEngine
import com.example.core.model.AciSettings
import com.example.core.network.BackendGateway
import com.example.core.network.MediaPlanRequestDto
import com.example.core.network.ReasoningAnalyzeRequestDto
import com.example.core.network.ScienceEvaluateRequestDto
import com.example.core.network.fetchEngineeringSpecialists
import com.example.core.network.fetchResearchSources
import com.example.core.network.runDeepResearch
import com.example.core.network.runEngineeringSpecialists
import com.example.core.network.runMediaPlanRaw
import com.example.core.network.runReasoningAnalysisRaw
import com.example.core.network.runScienceAnalysisRaw
import com.example.core.network.scaffoldProject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class IntelligenceHubController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val _state = MutableStateFlow(IntelligenceHubState())
    val state: StateFlow<IntelligenceHubState> = _state.asStateFlow()

    fun selectTab(tab: IntelligenceHubTab) {
        _state.update { it.copy(selectedTab = tab, errorMessage = null) }
    }

    fun updateResearchQuery(value: String) {
        _state.update { it.copy(researchQuery = value) }
    }

    fun updateReasoningInput(value: String) {
        _state.update { it.copy(reasoningInput = value) }
    }

    fun updateBayesPrior(value: String) {
        _state.update { it.copy(bayesPrior = value) }
    }

    fun updateBayesSensitivity(value: String) {
        _state.update { it.copy(bayesSensitivity = value) }
    }

    fun updateBayesFalsePositive(value: String) {
        _state.update { it.copy(bayesFalsePositive = value) }
    }

    fun updateScienceExpression(value: String) {
        _state.update { it.copy(scienceExpression = value) }
    }

    fun updateScienceFrequency(value: String) {
        _state.update { it.copy(scienceFrequencyHz = value) }
    }

    fun updateMediaTitle(value: String) {
        _state.update { it.copy(mediaTitle = value) }
    }

    fun updateMediaConcept(value: String) {
        _state.update { it.copy(mediaConcept = value) }
    }

    fun updateSpecialistGoal(value: String) {
        _state.update { it.copy(specialistGoal = value) }
    }

    fun updateScaffoldName(value: String) {
        _state.update { it.copy(scaffoldName = value) }
    }

    fun updateScaffoldGoal(value: String) {
        _state.update { it.copy(scaffoldGoal = value) }
    }

    fun updateScaffoldTemplate(template: String) {
        _state.update { it.copy(scaffoldTemplate = template) }
    }

    private suspend fun workerUrlOrNull(): String? {
        val url = effectiveSettings().workerBaseUrl.trim()
        if (url.isBlank()) {
            _state.update {
                it.copy(
                    isLoading = false,
                    errorMessage = "Configure your ACI backend URL in Settings to run live queries."
                )
            }
            return null
        }
        return url
    }

    private fun handleFailure(err: Throwable?) {
        val message = err?.message ?: "Request failed."
        if (message.contains("401") || message.contains("Unauthorized", ignoreCase = true) ||
            message.contains("session", ignoreCase = true) && message.contains("expired", ignoreCase = true)
        ) {
            onRequireSignedOutState()
        }
        _state.update { it.copy(isLoading = false, errorMessage = message) }
    }

    fun refreshSources() {
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.fetchResearchSources(url)
                .onSuccess { res ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            sources = res.sources,
                            sourcesCount = res.totalSources.coerceAtLeast(res.sources.size)
                        )
                    }
                }
                .onFailure(::handleFailure)
        }
    }

    fun runResearch() {
        val query = _state.value.researchQuery.trim()
        if (query.length < 2) {
            _state.update { it.copy(errorMessage = "Enter at least 2 characters to research.") }
            return
        }
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.runDeepResearch(url, query, maxItems = 12)
                .onSuccess { res ->
                    _state.update { it.copy(isLoading = false, researchResult = res) }
                    onNotice("Research complete: ${res.findings.size} finding(s).")
                }
                .onFailure(::handleFailure)
        }
    }

    fun scanFallacies() {
        val text = _state.value.reasoningInput.trim()
        if (text.isBlank()) {
            _state.update { it.copy(errorMessage = "Enter a claim or argument to scan.") }
            return
        }
        scope.launch {
            val url = effectiveSettings().workerBaseUrl.trim()
            if (url.isNotBlank()) {
                _state.update { it.copy(isLoading = true, errorMessage = null) }
                gateway.runReasoningAnalysisRaw(
                    url,
                    ReasoningAnalyzeRequestDto(operation = "fallacies", text = text)
                )
                    .onSuccess { raw ->
                        _state.update { it.copy(isLoading = false, reasoningOutput = raw) }
                        return@launch
                    }
            }
            runCatching { LocalReasoningEngine.scanFallacies(text) }
                .onSuccess { out -> _state.update { it.copy(isLoading = false, errorMessage = null, reasoningOutput = out) } }
                .onFailure { err -> _state.update { it.copy(isLoading = false, errorMessage = err.message ?: "Scan failed.") } }
        }
    }

    fun decomposeReasoningGoal() {
        val goal = _state.value.reasoningInput.trim()
        if (goal.length < 4) {
            _state.update { it.copy(errorMessage = "Enter at least 4 characters to decompose.") }
            return
        }
        scope.launch {
            val url = effectiveSettings().workerBaseUrl.trim()
            if (url.isNotBlank()) {
                _state.update { it.copy(isLoading = true, errorMessage = null) }
                gateway.runReasoningAnalysisRaw(
                    url,
                    ReasoningAnalyzeRequestDto(operation = "decompose", goal = goal)
                )
                    .onSuccess { raw ->
                        _state.update { it.copy(isLoading = false, reasoningOutput = raw) }
                        return@launch
                    }
            }
            runCatching { LocalReasoningEngine.decomposeGoal(goal) }
                .onSuccess { out -> _state.update { it.copy(isLoading = false, errorMessage = null, reasoningOutput = out) } }
                .onFailure { err -> _state.update { it.copy(isLoading = false, errorMessage = err.message ?: "Decomposition failed.") } }
        }
    }

    fun runBayesianUpdate() {
        val prior = _state.value.bayesPrior.trim().toDoubleOrNull()
        val sens = _state.value.bayesSensitivity.trim().toDoubleOrNull()
        val fp = _state.value.bayesFalsePositive.trim().toDoubleOrNull()
        if (prior == null || sens == null || fp == null) {
            _state.update { it.copy(errorMessage = "Enter valid probabilities between 0 and 1 (e.g. 0.10, 0.90, 0.08).") }
            return
        }
        scope.launch {
            val url = effectiveSettings().workerBaseUrl.trim()
            if (url.isNotBlank()) {
                _state.update { it.copy(isLoading = true, errorMessage = null) }
                gateway.runReasoningAnalysisRaw(
                    url,
                    ReasoningAnalyzeRequestDto(
                        operation = "bayes",
                        prior = prior,
                        sensitivity = sens,
                        falsePositiveRate = fp
                    )
                )
                    .onSuccess { raw ->
                        _state.update { it.copy(isLoading = false, reasoningOutput = raw) }
                        return@launch
                    }
            }
            runCatching { LocalReasoningEngine.bayesianUpdate(prior, sens, fp) }
                .onSuccess { out -> _state.update { it.copy(isLoading = false, errorMessage = null, reasoningOutput = out) } }
                .onFailure { err -> _state.update { it.copy(isLoading = false, errorMessage = err.message ?: "Bayesian update failed.") } }
        }
    }

    fun evaluateMath() {
        val expression = _state.value.scienceExpression.trim()
        if (expression.isBlank()) {
            _state.update { it.copy(errorMessage = "Enter a math expression.") }
            return
        }
        scope.launch {
            val url = effectiveSettings().workerBaseUrl.trim()
            if (url.isNotBlank()) {
                _state.update { it.copy(isLoading = true, errorMessage = null) }
                gateway.runScienceAnalysisRaw(
                    url,
                    ScienceEvaluateRequestDto(operation = "evaluate", expression = expression)
                )
                    .onSuccess { raw ->
                        _state.update { it.copy(isLoading = false, scienceOutput = raw) }
                        return@launch
                    }
            }
            runCatching { LocalMathEngine.evaluate(expression) }
                .onSuccess { value ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = null,
                            scienceOutput = "Math Result (on-device, safe parser)\n$expression = $value"
                        )
                    }
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false, errorMessage = err.message ?: "Invalid expression.") }
                }
        }
    }

    fun analyzeFrequency() {
        val freq = _state.value.scienceFrequencyHz.trim().toDoubleOrNull()
        if (freq == null || freq <= 0.0) {
            _state.update { it.copy(errorMessage = "Enter a valid positive frequency in Hz.") }
            return
        }
        scope.launch {
            val url = effectiveSettings().workerBaseUrl.trim()
            if (url.isNotBlank()) {
                _state.update { it.copy(isLoading = true, errorMessage = null) }
                gateway.runScienceAnalysisRaw(
                    url,
                    ScienceEvaluateRequestDto(
                        operation = "frequency",
                        frequencyHz = freq,
                        harmonicsCount = 6
                    )
                )
                    .onSuccess { raw ->
                        _state.update { it.copy(isLoading = false, scienceOutput = raw) }
                        return@launch
                    }
            }
            runCatching { LocalMathEngine.analyzeFrequency(freq, 6) }
                .onSuccess { report ->
                    _state.update { it.copy(isLoading = false, errorMessage = null, scienceOutput = report) }
                }
                .onFailure { err ->
                    _state.update { it.copy(isLoading = false, errorMessage = err.message ?: "Frequency analysis failed.") }
                }
        }
    }

    fun generateVideoPlan() {
        val title = _state.value.mediaTitle.trim().ifBlank { "Untitled Production" }
        val concept = _state.value.mediaConcept.trim().ifBlank { "Visual storytelling concept." }
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.runMediaPlanRaw(
                url,
                MediaPlanRequestDto(mode = "video", title = title, concept = concept, sceneCount = 4)
            )
                .onSuccess { raw ->
                    _state.update { it.copy(isLoading = false, mediaOutput = raw) }
                }
                .onFailure(::handleFailure)
        }
    }

    fun generateMusicPlan() {
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.runMediaPlanRaw(
                url,
                MediaPlanRequestDto(mode = "music", root = "A", scale = "minor", bpm = 100, bars = 8)
            )
                .onSuccess { raw ->
                    _state.update { it.copy(isLoading = false, mediaOutput = raw) }
                }
                .onFailure(::handleFailure)
        }
    }

    fun refreshSpecialists() {
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.fetchEngineeringSpecialists(url)
                .onSuccess { res ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            specialists = res.specialists,
                            specialistsDisclosure = res.honestDisclosure
                        )
                    }
                }
                .onFailure(::handleFailure)
        }
    }

    fun runSpecialists() {
        val goal = _state.value.specialistGoal.trim()
        if (goal.isBlank()) {
            _state.update { it.copy(errorMessage = "Enter an engineering goal to review.") }
            return
        }
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.runEngineeringSpecialists(url, goal)
                .onSuccess { res ->
                    _state.update {
                        it.copy(
                            isLoading = false,
                            specialistRunResult = res,
                            specialistsDisclosure = res.honestDisclosure
                        )
                    }
                    onNotice("Specialist panel complete: ${res.findings.size} finding(s).")
                }
                .onFailure(::handleFailure)
        }
    }

    fun scaffold() {
        val name = _state.value.scaffoldName.trim()
        val goal = _state.value.scaffoldGoal.trim()
        val template = _state.value.scaffoldTemplate
        if (name.isBlank() || goal.isBlank()) {
            _state.update { it.copy(errorMessage = "Enter both a project name and goal.") }
            return
        }
        scope.launch {
            val url = workerUrlOrNull() ?: return@launch
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            gateway.scaffoldProject(url, name, goal, template)
                .onSuccess { res ->
                    _state.update { it.copy(isLoading = false, scaffoldResult = res) }
                    onNotice("Scaffolded ${res.files.size} files (${res.template}).")
                }
                .onFailure(::handleFailure)
        }
    }
}
