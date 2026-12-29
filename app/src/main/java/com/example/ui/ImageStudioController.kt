package com.example.ui

import android.util.Base64
import com.example.core.media.LocalImageProcessor
import com.example.core.model.AciSettings
import com.example.core.model.AiUsageSummary
import com.example.core.model.ImageCropPreset
import com.example.core.model.ImageSearchCandidate
import com.example.core.model.ImageSearchResponseModel
import com.example.core.model.ImageStudioUiState
import com.example.core.model.LocalImageOutputFormat
import com.example.core.network.AnalyzeImageRequestDto
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.UpdateAiSettingsRequestDto
import com.example.core.network.analyzeImageOnDemand
import com.example.core.network.assessImageRequirement
import com.example.core.network.fetchAiUsage
import com.example.core.network.searchPublicImagesProgressive
import com.example.core.network.updateAiSettings
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

class ImageStudioController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val _state = MutableStateFlow(ImageStudioUiState())
    val state: StateFlow<ImageStudioUiState> = _state.asStateFlow()

    private val _aiUsage = MutableStateFlow(AiUsageSummary())
    val aiUsage: StateFlow<AiUsageSummary> = _aiUsage.asStateFlow()

    private val _isLoadingAiUsage = MutableStateFlow(false)
    val isLoadingAiUsage: StateFlow<Boolean> = _isLoadingAiUsage.asStateFlow()

    private val _isSavingAiSettings = MutableStateFlow(false)
    val isSavingAiSettings: StateFlow<Boolean> = _isSavingAiSettings.asStateFlow()

    private val _aiUsageError = MutableStateFlow<String?>(null)
    val aiUsageError: StateFlow<String?> = _aiUsageError.asStateFlow()

    private var pickedLocalRawBytes: ByteArray? = null

    fun resetOnUrlClearedOrSignOut() {
        pickedLocalRawBytes = null
        _state.value = ImageStudioUiState()
        _aiUsage.value = AiUsageSummary()
        _isLoadingAiUsage.value = false
        _isSavingAiSettings.value = false
        _aiUsageError.value = null
    }

    private suspend fun requireConfiguredAndSignedIn(
        actionLabel: String,
        onBlocked: (String) -> Unit
    ): AciSettings? {
        val s = effectiveSettings()
        if (s.workerBaseUrl.isBlank()) {
            val msg = "Configure your Worker URL in Settings before $actionLabel."
            onBlocked(msg)
            onNotice(msg)
            return null
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            onRequireSignedOutState()
            val msg = "Owner sign-in required before $actionLabel."
            onBlocked(msg)
            onNotice(msg)
            return null
        }
        return s
    }

    fun updateSearchQuery(query: String) {
        _state.update { it.copy(searchQuery = query, searchError = null) }
    }

    fun updateLicenseFilter(license: String) {
        _state.update { it.copy(licenseFilter = license) }
    }

    fun updateSourceFilter(source: String) {
        val normalized = if (source in setOf("all", "openverse", "wikimedia", "nasa", "loc")) source else "all"
        _state.update { it.copy(sourceFilter = normalized) }
    }

    fun searchImages(bypassCache: Boolean = false) {
        val query = _state.value.searchQuery.trim()
        if (query.length < 2) {
            _state.update { it.copy(searchError = "Enter at least 2 characters to search public images.") }
            return
        }
        val license = _state.value.licenseFilter
        val source = _state.value.sourceFilter
        scope.launch {
            val s = requireConfiguredAndSignedIn("searching public images") { msg ->
                _state.update { it.copy(isSearching = false, searchError = msg) }
            } ?: return@launch

            _state.update { it.copy(isSearching = true, searchError = null, searchResult = null) }
            try {
                val progressiveCandidates = linkedMapOf<String, List<ImageSearchCandidate>>()
                val progressiveWarnings = mutableListOf<String>()
                val res = gateway.searchPublicImagesProgressive(
                    rawUrl = s.workerBaseUrl,
                    timeoutSeconds = s.timeoutSeconds,
                    query = query,
                    license = license,
                    source = source,
                    limit = 12,
                    bypassCache = bypassCache,
                    onProviderResults = { provider, candidates, error ->
                        progressiveCandidates[provider] = candidates
                        if (!error.isNullOrBlank()) progressiveWarnings.add("$provider: $error")
                        val partialCandidates = progressiveCandidates.values.flatten().distinctBy { it.id }
                        _state.update { cur ->
                            val nextActive = cur.activeCandidate ?: partialCandidates.firstOrNull()
                            cur.copy(
                                isSearching = true,
                                searchError = null,
                                searchResult = ImageSearchResponseModel(
                                    query = query,
                                    licenseFilter = license,
                                    sourceFilter = source,
                                    cached = false,
                                    cacheAgeSeconds = 0,
                                    providersQueried = progressiveCandidates.keys.toList(),
                                    warnings = progressiveWarnings.toList(),
                                    candidates = partialCandidates,
                                    fetchedAt = System.currentTimeMillis()
                                ),
                                activeCandidate = nextActive
                            )
                        }
                    }
                )
                res.onSuccess { model ->
                    _state.update { cur ->
                        val nextActive = cur.activeCandidate?.takeIf { prev ->
                            model.candidates.any { it.id == prev.id }
                        } ?: model.candidates.firstOrNull()
                        cur.copy(
                            isSearching = false,
                            searchError = null,
                            searchResult = model,
                            activeCandidate = nextActive,
                            selectedForCompareIds = cur.selectedForCompareIds.intersect(
                                model.candidates.map { it.id }.toSet()
                            )
                        )
                    }
                    val cacheLabel = if (model.cached) "cached" else "live"
                    val notice = when {
                        model.candidates.isEmpty() && model.warnings.isNotEmpty() ->
                            "No images returned — ${model.warnings.first()}"
                        model.candidates.isEmpty() ->
                            "No matching licensed images found for \"$query\"."
                        model.warnings.isNotEmpty() ->
                            "Found ${model.candidates.size} image(s) ($cacheLabel) with warnings."
                        else ->
                            "Found ${model.candidates.size} image(s) ($cacheLabel)."
                    }
                    onNotice(notice)
                }.onFailure { err ->
                    val msg = (err as? BackendApiException)?.message
                        ?: err.localizedMessage
                        ?: "Image search failed."
                    _state.update { it.copy(isSearching = false, searchError = msg) }
                }
            } catch (ce: CancellationException) {
                throw ce
            }
        }
    }

    fun toggleCompareCandidate(candidateId: String) {
        _state.update { cur ->
            val next = if (candidateId in cur.selectedForCompareIds) {
                cur.selectedForCompareIds - candidateId
            } else {
                if (cur.selectedForCompareIds.size >= 4) {
                    onNotice("Compare up to 4 images at a time.")
                    cur.selectedForCompareIds
                } else {
                    cur.selectedForCompareIds + candidateId
                }
            }
            cur.copy(selectedForCompareIds = next)
        }
    }

    fun selectCandidateForInspect(candidate: ImageSearchCandidate) {
        pickedLocalRawBytes = null
        _state.update {
            it.copy(
                activeCandidate = candidate,
                pickedLocalUriString = null,
                pickedLocalName = null,
                pickedLocalMime = null,
                pickedLocalBase64 = null,
                pickedLocalBytes = 0L,
                visionError = null,
                visionResult = null,
                processError = null,
                processResult = null
            )
        }
    }

    fun setPickedLocalImage(
        uriString: String,
        displayName: String,
        mimeType: String,
        rawBytes: ByteArray
    ) {
        val maxVisionBytes = 4 * 1024 * 1024
        pickedLocalRawBytes = rawBytes
        val base64 = if (rawBytes.size <= maxVisionBytes) {
            Base64.encodeToString(rawBytes, Base64.NO_WRAP)
        } else {
            null
        }
        _state.update {
            it.copy(
                activeCandidate = null,
                pickedLocalUriString = uriString,
                pickedLocalName = displayName,
                pickedLocalMime = mimeType,
                pickedLocalBase64 = base64,
                pickedLocalBytes = rawBytes.size.toLong(),
                visionError = if (base64 == null) {
                    "Image is larger than 4 MB — resize/compress it on-device first before sending for vision analysis."
                } else null,
                visionResult = null,
                processError = null,
                processResult = null
            )
        }
    }

    fun assessMicroworkerImageRequirement(
        title: String,
        instructions: String,
        imageHint: String? = null
    ) {
        val trimmedTitle = title.trim()
        val trimmedInstructions = instructions.trim()
        if (trimmedTitle.isEmpty() && trimmedInstructions.isEmpty()) {
            onNotice("Enter a task title or instructions in Worker Assist first.")
            return
        }
        scope.launch {
            val s = requireConfiguredAndSignedIn("checking image requirements") { msg ->
                _state.update { it.copy(isAssessingRequirement = false, searchError = msg) }
            } ?: return@launch

            _state.update { it.copy(isAssessingRequirement = true, searchError = null) }
            try {
                gateway.assessImageRequirement(
                    rawUrl = s.workerBaseUrl,
                    timeoutSeconds = s.timeoutSeconds,
                    title = trimmedTitle.ifEmpty { "Microworker task" },
                    instructions = trimmedInstructions.ifEmpty { trimmedTitle },
                    imageHint = imageHint
                ).onSuccess { assessment ->
                    _state.update { cur ->
                        val nextQuery = if (
                            !assessment.suggestedSearchQuery.isNullOrBlank() &&
                            assessment.existingImagePolicy != "original_capture_required"
                        ) {
                            assessment.suggestedSearchQuery
                        } else {
                            cur.searchQuery
                        }
                        cur.copy(
                            isAssessingRequirement = false,
                            requirementAssessment = assessment,
                            searchQuery = nextQuery
                        )
                    }
                    onNotice(assessment.summary.ifBlank { "Checked task image policy." })
                }.onFailure { err ->
                    val msg = (err as? BackendApiException)?.message
                        ?: err.localizedMessage
                        ?: "Could not assess image requirement."
                    _state.update { it.copy(isAssessingRequirement = false, searchError = msg) }
                }
            } catch (ce: CancellationException) {
                throw ce
            }
        }
    }

    fun clearRequirementAssessment() {
        _state.update { it.copy(requirementAssessment = null) }
    }

    fun updateVisionProvider(choice: String) {
        _state.update { it.copy(visionProviderChoice = choice, visionError = null) }
    }

    fun updateVisionDetail(detail: String) {
        _state.update { it.copy(visionDetailChoice = detail) }
    }

    fun updateVisionPrompt(prompt: String) {
        _state.update { it.copy(visionPrompt = prompt) }
    }

    fun analyzeActiveImage() {
        val cur = _state.value
        val localB64 = cur.pickedLocalBase64
        val localMime = cur.pickedLocalMime
        val candidateUrl = cur.activeCandidate?.originalUrl

        if (localB64 == null && candidateUrl.isNullOrBlank()) {
            _state.update {
                it.copy(
                    visionError = if (cur.pickedLocalBytes > 4 * 1024 * 1024) {
                        "Image exceeds 4 MB. Compress it locally before analyzing."
                    } else {
                        "Select a searched image or pick a local photo/screenshot first."
                    }
                )
            }
            return
        }

        scope.launch {
            val s = requireConfiguredAndSignedIn("analyzing an image") { msg ->
                _state.update { it.copy(isAnalyzingVision = false, visionError = msg) }
            } ?: return@launch

            _state.update { it.copy(isAnalyzingVision = true, visionError = null) }
            try {
                val request = AnalyzeImageRequestDto(
                    imageBase64 = localB64,
                    mimeType = if (localB64 != null) (localMime ?: "image/jpeg") else null,
                    imageUrl = if (localB64 == null) candidateUrl else null,
                    prompt = cur.visionPrompt.trim().takeIf { it.isNotEmpty() },
                    provider = cur.visionProviderChoice,
                    detail = cur.visionDetailChoice
                )
                gateway.analyzeImageOnDemand(
                    rawUrl = s.workerBaseUrl,
                    timeoutSeconds = s.timeoutSeconds,
                    request = request
                ).onSuccess { result ->
                    _state.update {
                        it.copy(
                            isAnalyzingVision = false,
                            visionError = null,
                            visionResult = result
                        )
                    }
                    onNotice("Analyzed via ${result.provider} (${result.model}).")
                    refreshAiUsageSilently()
                }.onFailure { err ->
                    val msg = (err as? BackendApiException)?.message
                        ?: err.localizedMessage
                        ?: "Vision analysis failed."
                    _state.update { it.copy(isAnalyzingVision = false, visionError = msg) }
                }
            } catch (ce: CancellationException) {
                throw ce
            }
        }
    }

    fun updateCropPreset(preset: ImageCropPreset) {
        _state.update { it.copy(processOptions = it.processOptions.copy(cropPreset = preset)) }
    }

    fun updateMaxDimension(px: Int) {
        _state.update { it.copy(processOptions = it.processOptions.copy(maxDimensionPx = px)) }
    }

    fun rotate90() {
        _state.update {
            val next = (it.processOptions.rotationDegrees + 90) % 360
            it.copy(processOptions = it.processOptions.copy(rotationDegrees = next))
        }
    }

    fun toggleFlipHorizontal() {
        _state.update {
            it.copy(processOptions = it.processOptions.copy(flipHorizontal = !it.processOptions.flipHorizontal))
        }
    }

    fun updateOutputFormat(format: LocalImageOutputFormat) {
        _state.update { it.copy(processOptions = it.processOptions.copy(format = format)) }
    }

    fun updateOutputQuality(quality: Int) {
        _state.update { it.copy(processOptions = it.processOptions.copy(quality = quality.coerceIn(40, 95))) }
    }

    fun processLocalImage(outputDirectory: File) {
        val raw = pickedLocalRawBytes
        if (raw == null || raw.isEmpty()) {
            _state.update { it.copy(processError = "Pick a local image from your device to edit on-device.") }
            return
        }
        val options = _state.value.processOptions
        val baseName = _state.value.pickedLocalName?.substringBeforeLast('.') ?: "aci_image"
        _state.update { it.copy(isProcessingLocal = true, processError = null) }
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                LocalImageProcessor.processBytes(
                    originalBytes = raw,
                    options = options,
                    outputDirectory = outputDirectory,
                    baseName = baseName
                )
            }
            res.onSuccess { out ->
                _state.update {
                    it.copy(
                        isProcessingLocal = false,
                        processError = null,
                        processResult = out
                    )
                }
                onNotice("Saved derived ${out.format.label} copy (original preserved).")
            }.onFailure { err ->
                _state.update {
                    it.copy(
                        isProcessingLocal = false,
                        processError = err.localizedMessage ?: "Failed to process image locally."
                    )
                }
            }
        }
    }

    fun refreshAiUsage() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("loading AI usage & limits") { msg ->
                _aiUsageError.value = msg
                _isLoadingAiUsage.value = false
            } ?: return@launch

            _isLoadingAiUsage.value = true
            _aiUsageError.value = null
            try {
                gateway.fetchAiUsage(s.workerBaseUrl, s.timeoutSeconds)
                    .onSuccess { summary ->
                        _aiUsage.value = summary
                        _isLoadingAiUsage.value = false
                    }.onFailure { err ->
                        _aiUsageError.value = (err as? BackendApiException)?.message
                            ?: err.localizedMessage
                            ?: "Unable to load AI usage."
                        _isLoadingAiUsage.value = false
                    }
            } catch (ce: CancellationException) {
                throw ce
            }
        }
    }

    private fun refreshAiUsageSilently() {
        scope.launch {
            val s = effectiveSettings()
            if (s.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) return@launch
            gateway.fetchAiUsage(s.workerBaseUrl, s.timeoutSeconds)
                .onSuccess { _aiUsage.value = it }
        }
    }

    fun updateAiSpendingSettings(request: UpdateAiSettingsRequestDto) {
        scope.launch {
            val s = requireConfiguredAndSignedIn("saving AI spending limits") { msg ->
                _aiUsageError.value = msg
                _isSavingAiSettings.value = false
            } ?: return@launch

            _isSavingAiSettings.value = true
            _aiUsageError.value = null
            try {
                gateway.updateAiSettings(s.workerBaseUrl, s.timeoutSeconds, request)
                    .onSuccess { summary ->
                        _aiUsage.value = summary
                        _isSavingAiSettings.value = false
                        onNotice("AI spending safeguards saved.")
                    }.onFailure { err ->
                        val msg = (err as? BackendApiException)?.message
                            ?: err.localizedMessage
                            ?: "Failed to save AI settings."
                        _aiUsageError.value = msg
                        _isSavingAiSettings.value = false
                        onNotice(msg)
                    }
            } catch (ce: CancellationException) {
                throw ce
            }
        }
    }
}
