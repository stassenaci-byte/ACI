package com.example.core.network

import com.example.core.model.AiSpendingSettings
import com.example.core.model.AiUsageRemaining
import com.example.core.model.AiUsageSummary
import com.example.core.model.AiUsageTotals
import com.example.core.model.ImageRequirementAssessment
import com.example.core.model.ImageSearchCandidate
import com.example.core.model.ImageSearchResponseModel
import com.example.core.model.VisionAnalysisData
import com.example.core.model.VisionAnalysisResult
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

@JsonClass(generateAdapter = true)
data class AiOpenAiConfigDto(
    val configured: Boolean = false,
    @Json(name = "paid_enabled") val paidEnabled: Boolean = false,
    @Json(name = "env_blocked") val envBlocked: Boolean = false,
    @Json(name = "default_model") val defaultModel: String = "gpt-4o-mini",
    @Json(name = "allowed_models") val allowedModels: List<String> = emptyList(),
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class AiSpendingSettingsDto(
    @Json(name = "openai_paid_enabled") val openaiPaidEnabled: Boolean = false,
    @Json(name = "openai_env_blocked") val openaiEnvBlocked: Boolean = false,
    @Json(name = "daily_request_limit") val dailyRequestLimit: Int = 25,
    @Json(name = "daily_token_limit") val dailyTokenLimit: Int = 50_000,
    @Json(name = "daily_cost_limit_usd") val dailyCostLimitUsd: Double = 0.50,
    @Json(name = "monthly_cost_limit_usd") val monthlyCostLimitUsd: Double = 5.00,
    @Json(name = "vision_default_detail") val visionDefaultDetail: String = "low",
    @Json(name = "preferred_provider") val preferredProvider: String = "gemini",
    @Json(name = "preferred_openai_model") val preferredOpenAiModel: String = "gpt-4o-mini"
)

@JsonClass(generateAdapter = true)
data class AiUsageTotalsDto(
    @Json(name = "openai_requests") val openaiRequests: Int = 0,
    @Json(name = "openai_tokens") val openaiTokens: Int = 0,
    @Json(name = "openai_estimated_cost_usd") val openaiEstimatedCostUsd: Double = 0.0,
    @Json(name = "total_requests") val totalRequests: Int = 0,
    @Json(name = "total_tokens") val totalTokens: Int = 0,
    @Json(name = "total_estimated_cost_usd") val totalEstimatedCostUsd: Double = 0.0
)

@JsonClass(generateAdapter = true)
data class AiUsageRemainingDto(
    @Json(name = "openai_daily_requests") val openaiDailyRequests: Int = 0,
    @Json(name = "openai_daily_tokens") val openaiDailyTokens: Int = 0,
    @Json(name = "openai_daily_cost_usd") val openaiDailyCostUsd: Double = 0.0,
    @Json(name = "openai_monthly_cost_usd") val openaiMonthlyCostUsd: Double = 0.0
)

@JsonClass(generateAdapter = true)
data class AiUsageSummaryResponseDto(
    @Json(name = "day_utc") val dayUtc: String = "",
    @Json(name = "month_utc") val monthUtc: String = "",
    @Json(name = "openai_configured") val openaiConfigured: Boolean = false,
    @Json(name = "openai_allowed_models") val openaiAllowedModels: List<String> = emptyList(),
    val settings: AiSpendingSettingsDto = AiSpendingSettingsDto(),
    val today: AiUsageTotalsDto = AiUsageTotalsDto(),
    val month: AiUsageTotalsDto = AiUsageTotalsDto(),
    val remaining: AiUsageRemainingDto = AiUsageRemainingDto(),
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class UpdateAiSettingsRequestDto(
    @Json(name = "openai_paid_enabled") val openaiPaidEnabled: Boolean? = null,
    @Json(name = "daily_request_limit") val dailyRequestLimit: Int? = null,
    @Json(name = "daily_token_limit") val dailyTokenLimit: Int? = null,
    @Json(name = "daily_cost_limit_usd") val dailyCostLimitUsd: Double? = null,
    @Json(name = "monthly_cost_limit_usd") val monthlyCostLimitUsd: Double? = null,
    @Json(name = "vision_default_detail") val visionDefaultDetail: String? = null,
    @Json(name = "preferred_provider") val preferredProvider: String? = null,
    @Json(name = "preferred_openai_model") val preferredOpenAiModel: String? = null
)

@JsonClass(generateAdapter = true)
data class UpdateAiSettingsResponseDto(
    val settings: AiSpendingSettingsDto = AiSpendingSettingsDto(),
    val usage: AiUsageSummaryResponseDto? = null
)

@JsonClass(generateAdapter = true)
data class ImageSearchCandidateDto(
    val id: String = "",
    val title: String = "",
    @Json(name = "thumbnail_url") val thumbnailUrl: String = "",
    @Json(name = "original_url") val originalUrl: String = "",
    @Json(name = "source_page_url") val sourcePageUrl: String = "",
    @Json(name = "source_name") val sourceName: String = "",
    val provider: String = "openverse",
    val creator: String? = null,
    val license: String = "unknown",
    @Json(name = "license_url") val licenseUrl: String? = null,
    val attribution: String = "",
    val width: Int? = null,
    val height: Int? = null,
    val tags: List<String> = emptyList(),
    @Json(name = "commercial_friendly") val commercialFriendly: Boolean = false,
    @Json(name = "relevance_score") val relevanceScore: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImageSearchResponseDto(
    val query: String = "",
    @Json(name = "license_filter") val licenseFilter: String = "all",
    @Json(name = "source_filter") val sourceFilter: String = "all",
    val cached: Boolean = false,
    @Json(name = "cache_age_seconds") val cacheAgeSeconds: Int = 0,
    @Json(name = "providers_queried") val providersQueried: List<String> = emptyList(),
    val warnings: List<String> = emptyList(),
    val candidates: List<ImageSearchCandidateDto> = emptyList(),
    @Json(name = "fetched_at") val fetchedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class AssessImageRequirementRequestDto(
    val title: String,
    val instructions: String,
    @Json(name = "image_hint") val imageHint: String? = null
)

@JsonClass(generateAdapter = true)
data class ImageRequirementAssessmentDto(
    @Json(name = "existing_image_policy") val existingImagePolicy: String = "uncertain_verify",
    val summary: String = "",
    val explanation: String = "",
    val warnings: List<String> = emptyList(),
    @Json(name = "recommended_workflow") val recommendedWorkflow: String = "",
    @Json(name = "suggested_search_query") val suggestedSearchQuery: String? = null,
    @Json(name = "requires_image_generation") val requiresImageGeneration: Boolean = false
)

@JsonClass(generateAdapter = true)
data class AssessImageRequirementResponseDto(
    val assessment: ImageRequirementAssessmentDto = ImageRequirementAssessmentDto()
)

@JsonClass(generateAdapter = true)
data class AnalyzeImageRequestDto(
    @Json(name = "image_base64") val imageBase64: String? = null,
    @Json(name = "mime_type") val mimeType: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    val prompt: String? = null,
    val provider: String = "auto",
    val model: String? = null,
    val detail: String = "low"
)

@JsonClass(generateAdapter = true)
data class VisionAnalysisDataDto(
    val summary: String = "",
    @Json(name = "visible_text") val visibleText: List<String> = emptyList(),
    val objects: List<String> = emptyList(),
    @Json(name = "products_or_brands") val productsOrBrands: List<String> = emptyList(),
    @Json(name = "instruction_explanation") val instructionExplanation: String = "",
    @Json(name = "suitability_notes") val suitabilityNotes: String = "",
    @Json(name = "risk_flags") val riskFlags: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class AnalyzeImageResponseDto(
    @Json(name = "source_kind") val sourceKind: String = "remote_url",
    @Json(name = "source_url") val sourceUrl: String? = null,
    val provider: String = "gemini",
    val model: String = "",
    @Json(name = "image_detail") val imageDetail: String = "low",
    val analysis: VisionAnalysisDataDto = VisionAnalysisDataDto(),
    val usage: ChatUsageDto? = null,
    @Json(name = "estimated_cost_usd") val estimatedCostUsd: Double = 0.0,
    @Json(name = "latency_ms") val latencyMs: Long = 0L
)

private fun AiSpendingSettingsDto.toModel() = AiSpendingSettings(
    openaiPaidEnabled = openaiPaidEnabled,
    openaiEnvBlocked = openaiEnvBlocked,
    dailyRequestLimit = dailyRequestLimit,
    dailyTokenLimit = dailyTokenLimit,
    dailyCostLimitUsd = dailyCostLimitUsd,
    monthlyCostLimitUsd = monthlyCostLimitUsd,
    visionDefaultDetail = visionDefaultDetail,
    preferredProvider = preferredProvider,
    preferredOpenAiModel = preferredOpenAiModel
)

private fun AiUsageTotalsDto.toModel() = AiUsageTotals(
    openaiRequests = openaiRequests,
    openaiTokens = openaiTokens,
    openaiEstimatedCostUsd = openaiEstimatedCostUsd,
    totalRequests = totalRequests,
    totalTokens = totalTokens,
    totalEstimatedCostUsd = totalEstimatedCostUsd
)

private fun AiUsageSummaryResponseDto.toModel() = AiUsageSummary(
    dayUtc = dayUtc,
    monthUtc = monthUtc,
    openaiConfigured = openaiConfigured,
    openaiAllowedModels = openaiAllowedModels.ifEmpty {
        listOf("gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o")
    },
    settings = settings.toModel(),
    today = today.toModel(),
    month = month.toModel(),
    remaining = AiUsageRemaining(
        openaiDailyRequests = remaining.openaiDailyRequests,
        openaiDailyTokens = remaining.openaiDailyTokens,
        openaiDailyCostUsd = remaining.openaiDailyCostUsd,
        openaiMonthlyCostUsd = remaining.openaiMonthlyCostUsd
    ),
    note = note
)

private suspend fun <T> BackendGateway.executeAiImageProtected(
    rawUrl: String,
    timeoutSeconds: Int,
    call: suspend (AciBackendApi) -> Response<T>
): Result<T> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = call(createApi(validation.getOrThrow(), timeoutSeconds))
        val body = response.body()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.fetchAiUsage(
    rawUrl: String,
    timeoutSeconds: Int
): Result<AiUsageSummary> = executeAiImageProtected(rawUrl, timeoutSeconds) { api ->
    api.getAiUsage()
}.map { it.toModel() }

suspend fun BackendGateway.updateAiSettings(
    rawUrl: String,
    timeoutSeconds: Int,
    request: UpdateAiSettingsRequestDto
): Result<AiUsageSummary> = executeAiImageProtected(rawUrl, timeoutSeconds) { api ->
    api.updateAiSettings(request)
}.map { res ->
    res.usage?.toModel() ?: AiUsageSummary(settings = res.settings.toModel())
}

suspend fun BackendGateway.searchPublicImages(
    rawUrl: String,
    timeoutSeconds: Int,
    query: String,
    license: String = "all",
    source: String = "all",
    limit: Int = 8,
    bypassCache: Boolean = false
): Result<ImageSearchResponseModel> = executeAiImageProtected(rawUrl, timeoutSeconds) { api ->
    api.searchImages(
        query = query,
        limit = limit,
        license = license,
        source = source,
        noCache = if (bypassCache) true else null
    )
}.map { res ->
    ImageSearchResponseModel(
        query = res.query,
        licenseFilter = res.licenseFilter,
        sourceFilter = res.sourceFilter,
        cached = res.cached,
        cacheAgeSeconds = res.cacheAgeSeconds,
        providersQueried = res.providersQueried,
        warnings = res.warnings,
        candidates = res.candidates.map { c ->
            ImageSearchCandidate(
                id = c.id,
                title = c.title,
                thumbnailUrl = c.thumbnailUrl,
                originalUrl = c.originalUrl,
                sourcePageUrl = c.sourcePageUrl,
                sourceName = c.sourceName,
                provider = c.provider,
                creator = c.creator,
                license = c.license,
                licenseUrl = c.licenseUrl,
                attribution = c.attribution,
                width = c.width,
                height = c.height,
                tags = c.tags,
                commercialFriendly = c.commercialFriendly,
                relevanceScore = c.relevanceScore
            )
        },
        fetchedAt = res.fetchedAt
    )
}

suspend fun BackendGateway.assessImageRequirement(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    instructions: String,
    imageHint: String? = null
): Result<ImageRequirementAssessment> = executeAiImageProtected(rawUrl, timeoutSeconds) { api ->
    api.assessImageRequirement(
        AssessImageRequirementRequestDto(
            title = title,
            instructions = instructions,
            imageHint = imageHint
        )
    )
}.map { res ->
    val a = res.assessment
    ImageRequirementAssessment(
        existingImagePolicy = a.existingImagePolicy,
        summary = a.summary,
        explanation = a.explanation,
        warnings = a.warnings,
        recommendedWorkflow = a.recommendedWorkflow,
        suggestedSearchQuery = a.suggestedSearchQuery,
        requiresImageGeneration = a.requiresImageGeneration
    )
}

suspend fun BackendGateway.analyzeImageOnDemand(
    rawUrl: String,
    timeoutSeconds: Int,
    request: AnalyzeImageRequestDto
): Result<VisionAnalysisResult> = executeAiImageProtected(rawUrl, timeoutSeconds.coerceAtLeast(30)) { api ->
    api.analyzeImage(request)
}.map { res ->
    VisionAnalysisResult(
        sourceKind = res.sourceKind,
        sourceUrl = res.sourceUrl,
        provider = res.provider,
        model = res.model,
        imageDetail = res.imageDetail,
        analysis = VisionAnalysisData(
            summary = res.analysis.summary,
            visibleText = res.analysis.visibleText,
            objects = res.analysis.objects,
            productsOrBrands = res.analysis.productsOrBrands,
            instructionExplanation = res.analysis.instructionExplanation,
            suitabilityNotes = res.analysis.suitabilityNotes,
            riskFlags = res.analysis.riskFlags
        ),
        promptTokens = res.usage?.promptTokens ?: 0,
        completionTokens = res.usage?.candidatesTokens ?: 0,
        totalTokens = res.usage?.totalTokens ?: 0,
        estimatedCostUsd = res.estimatedCostUsd,
        latencyMs = res.latencyMs
    )
}
