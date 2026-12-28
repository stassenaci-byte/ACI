package com.example.core.model

data class AiSpendingSettings(
    val openaiPaidEnabled: Boolean = false,
    val openaiEnvBlocked: Boolean = false,
    val dailyRequestLimit: Int = 25,
    val dailyTokenLimit: Int = 50_000,
    val dailyCostLimitUsd: Double = 0.50,
    val monthlyCostLimitUsd: Double = 5.00,
    val visionDefaultDetail: String = "low",
    val preferredProvider: String = "gemini",
    val preferredOpenAiModel: String = "gpt-4o-mini"
)

data class AiUsageTotals(
    val openaiRequests: Int = 0,
    val openaiTokens: Int = 0,
    val openaiEstimatedCostUsd: Double = 0.0,
    val totalRequests: Int = 0,
    val totalTokens: Int = 0,
    val totalEstimatedCostUsd: Double = 0.0
)

data class AiUsageRemaining(
    val openaiDailyRequests: Int = 0,
    val openaiDailyTokens: Int = 0,
    val openaiDailyCostUsd: Double = 0.0,
    val openaiMonthlyCostUsd: Double = 0.0
)

data class AiUsageSummary(
    val dayUtc: String = "",
    val monthUtc: String = "",
    val openaiConfigured: Boolean = false,
    val openaiAllowedModels: List<String> = listOf("gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o"),
    val settings: AiSpendingSettings = AiSpendingSettings(),
    val today: AiUsageTotals = AiUsageTotals(),
    val month: AiUsageTotals = AiUsageTotals(),
    val remaining: AiUsageRemaining = AiUsageRemaining(),
    val note: String = ""
)

data class ImageSearchCandidate(
    val id: String,
    val title: String,
    val thumbnailUrl: String,
    val originalUrl: String,
    val sourcePageUrl: String,
    val sourceName: String,
    val provider: String,
    val creator: String? = null,
    val license: String = "unknown",
    val licenseUrl: String? = null,
    val attribution: String = "",
    val width: Int? = null,
    val height: Int? = null,
    val tags: List<String> = emptyList(),
    val commercialFriendly: Boolean = false,
    val relevanceScore: Int = 0
)

data class ImageSearchResponseModel(
    val query: String,
    val licenseFilter: String,
    val sourceFilter: String,
    val cached: Boolean,
    val cacheAgeSeconds: Int,
    val providersQueried: List<String>,
    val warnings: List<String>,
    val candidates: List<ImageSearchCandidate>,
    val fetchedAt: Long
)

data class ImageRequirementAssessment(
    val existingImagePolicy: String,
    val summary: String,
    val explanation: String,
    val warnings: List<String>,
    val recommendedWorkflow: String,
    val suggestedSearchQuery: String?,
    val requiresImageGeneration: Boolean
)

data class VisionAnalysisData(
    val summary: String,
    val visibleText: List<String>,
    val objects: List<String>,
    val productsOrBrands: List<String>,
    val instructionExplanation: String,
    val suitabilityNotes: String,
    val riskFlags: List<String>
)

data class VisionAnalysisResult(
    val sourceKind: String,
    val sourceUrl: String?,
    val provider: String,
    val model: String,
    val imageDetail: String,
    val analysis: VisionAnalysisData,
    val promptTokens: Int,
    val completionTokens: Int,
    val totalTokens: Int,
    val estimatedCostUsd: Double,
    val latencyMs: Long
)

enum class LocalImageOutputFormat(val label: String, val extension: String, val mimeType: String) {
    JPEG("JPEG", "jpg", "image/jpeg"),
    PNG("PNG", "png", "image/png"),
    WEBP("WEBP", "webp", "image/webp")
}

enum class ImageCropPreset(val label: String, val aspectRatio: Float?) {
    NONE("Original", null),
    SQUARE("1:1 Square", 1f),
    LANDSCAPE_16_9("16:9 Wide", 16f / 9f),
    CLASSIC_4_3("4:3 Standard", 4f / 3f),
    PORTRAIT_3_4("3:4 Portrait", 3f / 4f)
}

data class LocalImageProcessOptions(
    val cropPreset: ImageCropPreset = ImageCropPreset.NONE,
    val maxDimensionPx: Int = 1280,
    val rotationDegrees: Int = 0,
    val flipHorizontal: Boolean = false,
    val quality: Int = 82,
    val format: LocalImageOutputFormat = LocalImageOutputFormat.JPEG
)

data class LocalImageProcessResult(
    val outputPath: String,
    val format: LocalImageOutputFormat,
    val originalWidth: Int,
    val originalHeight: Int,
    val originalBytes: Long,
    val outputWidth: Int,
    val outputHeight: Int,
    val outputBytes: Long,
    val bytesSavedPct: Int,
    val originalPreserved: Boolean = true
)

data class ImageStudioUiState(
    val searchQuery: String = "",
    val licenseFilter: String = "all",
    val sourceFilter: String = "all",
    val isSearching: Boolean = false,
    val searchError: String? = null,
    val searchResult: ImageSearchResponseModel? = null,
    val selectedForCompareIds: Set<String> = emptySet(),
    val activeCandidate: ImageSearchCandidate? = null,
    val pickedLocalUriString: String? = null,
    val pickedLocalName: String? = null,
    val pickedLocalMime: String? = null,
    val pickedLocalBase64: String? = null,
    val pickedLocalBytes: Long = 0L,
    val requirementAssessment: ImageRequirementAssessment? = null,
    val isAssessingRequirement: Boolean = false,
    val visionProviderChoice: String = "auto",
    val visionDetailChoice: String = "low",
    val visionPrompt: String = "",
    val isAnalyzingVision: Boolean = false,
    val visionError: String? = null,
    val visionResult: VisionAnalysisResult? = null,
    val processOptions: LocalImageProcessOptions = LocalImageProcessOptions(),
    val isProcessingLocal: Boolean = false,
    val processError: String? = null,
    val processResult: LocalImageProcessResult? = null
)
