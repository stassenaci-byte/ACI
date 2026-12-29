package com.example.core.network

import com.example.core.model.FreshnessCounts
import com.example.core.model.KnowledgeFreshnessState
import com.example.core.model.KnowledgeFreshnessStatus
import com.example.core.model.KnowledgeOutdatedItem
import com.example.core.model.KnowledgeRefreshSummary
import com.example.core.model.KnowledgeRetrievalLogItem
import com.example.core.model.KnowledgeVersionItem
import com.example.core.model.LiveRetrievalOutcome
import com.example.core.model.LiveRetrievedKnowledgeItem
import com.example.core.model.LiveSourceInfo
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

@JsonClass(generateAdapter = true)
data class LiveSourceInfoDto(
    val id: String,
    val name: String,
    val categories: List<String> = emptyList(),
    val host: String,
    @Json(name = "reliability_score") val reliabilityScore: Int = 80,
    @Json(name = "requires_key") val requiresKey: Boolean = false
)

@JsonClass(generateAdapter = true)
data class FreshnessCountsDto(
    @Json(name = "current_verified") val currentVerified: Int = 0,
    @Json(name = "valid_older") val validOlder: Int = 0,
    @Json(name = "potentially_outdated") val potentiallyOutdated: Int = 0,
    val unverified: Int = 0,
    val superseded: Int = 0,
    val contradicted: Int = 0,
    val total: Int = 0
)

@JsonClass(generateAdapter = true)
data class RetrievalLogDto(
    val id: String,
    val query: String,
    @Json(name = "source_id") val sourceId: String,
    @Json(name = "source_url") val sourceUrl: String? = null,
    val status: String,
    @Json(name = "result_count") val resultCount: Int = 0,
    @Json(name = "http_status") val httpStatus: Int? = null,
    @Json(name = "error_message") val errorMessage: String? = null,
    @Json(name = "latency_ms") val latencyMs: Long = 0L,
    @Json(name = "retrieved_at") val retrievedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class OutdatedMemoryItemDto(
    val id: String,
    val title: String,
    @Json(name = "freshness_status") val freshnessStatus: String? = null,
    @Json(name = "verification_status") val verificationStatus: String = "unverified",
    @Json(name = "source_url") val sourceUrl: String? = null,
    @Json(name = "source_ref") val sourceRef: String? = null,
    @Json(name = "last_verified_at") val lastVerifiedAt: Long? = null,
    @Json(name = "expires_at") val expiresAt: Long? = null,
    @Json(name = "revision_number") val revisionNumber: Int = 1,
    @Json(name = "last_refresh_error") val lastRefreshError: String? = null
)

@JsonClass(generateAdapter = true)
data class KnowledgeFreshnessStatusResponse(
    @Json(name = "storage_ready") val storageReady: Boolean = true,
    @Json(name = "storage_warning") val storageWarning: String? = null,
    @Json(name = "current_utc_time") val currentUtcTime: String = "",
    @Json(name = "current_date_utc") val currentDateUtc: String = "",
    @Json(name = "current_epoch_ms") val currentEpochMs: Long = 0L,
    @Json(name = "fixed_cutoff_date") val fixedCutoffDate: String? = null,
    @Json(name = "march_2026_hardcoded") val march2026Hardcoded: Boolean = false,
    @Json(name = "live_retrieval_available") val liveRetrievalAvailable: Boolean = true,
    @Json(name = "zero_cost_only") val zeroCostOnly: Boolean = true,
    val sources: List<LiveSourceInfoDto> = emptyList(),
    val counts: FreshnessCountsDto = FreshnessCountsDto(),
    @Json(name = "last_successful_retrieval") val lastSuccessfulRetrieval: RetrievalLogDto? = null,
    @Json(name = "recent_logs") val recentLogs: List<RetrievalLogDto> = emptyList(),
    @Json(name = "needs_review_items") val needsReviewItems: List<OutdatedMemoryItemDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class LiveRetrieveRequest(
    val query: String,
    val persist: Boolean = true,
    @Json(name = "max_items") val maxItems: Int = 5
)

@JsonClass(generateAdapter = true)
data class LiveRetrievedItemDto(
    @Json(name = "source_id") val sourceId: String,
    @Json(name = "source_name") val sourceName: String,
    @Json(name = "source_tier") val sourceTier: String = "public_api",
    @Json(name = "reliability_score") val reliabilityScore: Int = 75,
    val title: String,
    val summary: String,
    @Json(name = "article_text") val articleText: String? = null,
    @Json(name = "content_extracted") val contentExtracted: Boolean = false,
    @Json(name = "publisher_domain") val publisherDomain: String? = null,
    @Json(name = "article_word_count") val articleWordCount: Int? = null,
    @Json(name = "source_url") val sourceUrl: String,
    @Json(name = "published_at") val publishedAt: Long? = null,
    @Json(name = "retrieved_at") val retrievedAt: Long = 0L,
    @Json(name = "last_verified_at") val lastVerifiedAt: Long? = null,
    @Json(name = "expires_at") val expiresAt: Long? = null,
    val confidence: Int = 75,
    @Json(name = "freshness_status") val freshnessStatus: String? = null
)

@JsonClass(generateAdapter = true)
data class LiveRetrieveResponse(
    val query: String = "",
    @Json(name = "current_utc_time") val currentUtcTime: String = "",
    @Json(name = "is_time_sensitive") val isTimeSensitive: Boolean = false,
    val disclosure: String = "",
    @Json(name = "quarantined_count") val quarantinedCount: Int = 0,
    @Json(name = "succeeded_count") val succeededCount: Int = 0,
    @Json(name = "failed_count") val failedCount: Int = 0,
    val items: List<LiveRetrievedItemDto> = emptyList(),
    @Json(name = "persistence_available") val persistenceAvailable: Boolean = true,
    @Json(name = "persistence_warning") val persistenceWarning: String? = null
)

@JsonClass(generateAdapter = true)
data class RefreshOutdatedRequest(
    val limit: Int = 5
)

@JsonClass(generateAdapter = true)
data class RefreshOutdatedResponse(
    @Json(name = "checked_at") val checkedAt: String = "",
    @Json(name = "checked_count") val checkedCount: Int = 0,
    @Json(name = "updated_count") val updatedCount: Int = 0,
    @Json(name = "kept_count") val keptCount: Int = 0,
    @Json(name = "conflict_count") val conflictCount: Int = 0,
    @Json(name = "failed_count") val failedCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class KnowledgeVersionDto(
    val id: String,
    @Json(name = "memory_item_id") val memoryItemId: String,
    @Json(name = "revision_number") val revisionNumber: Int,
    val title: String,
    val content: String,
    @Json(name = "source_type") val sourceType: String,
    @Json(name = "source_ref") val sourceRef: String? = null,
    @Json(name = "source_url") val sourceUrl: String? = null,
    val confidence: Int = 70,
    @Json(name = "verification_status") val verificationStatus: String = "unverified",
    @Json(name = "freshness_status") val freshnessStatus: String? = null,
    @Json(name = "published_at") val publishedAt: Long? = null,
    @Json(name = "retrieved_at") val retrievedAt: Long? = null,
    @Json(name = "last_verified_at") val lastVerifiedAt: Long? = null,
    @Json(name = "expires_at") val expiresAt: Long? = null,
    @Json(name = "change_reason") val changeReason: String = "",
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class MemoryVersionsResponse(
    @Json(name = "item_id") val itemId: String = "",
    val title: String = "",
    val versions: List<KnowledgeVersionDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class CancelMissionRequest(
    val reason: String? = null
)

private suspend inline fun <T> BackendGateway.executeFreshnessProtected(
    rawUrl: String,
    timeoutSeconds: Int,
    crossinline block: suspend (AciBackendApi) -> Response<T>
): Result<T> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds))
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

private fun RetrievalLogDto.toModel(): KnowledgeRetrievalLogItem = KnowledgeRetrievalLogItem(
    id = id,
    query = query,
    sourceId = sourceId,
    sourceUrl = sourceUrl,
    status = status,
    resultCount = resultCount,
    httpStatus = httpStatus,
    errorMessage = errorMessage,
    latencyMs = latencyMs,
    retrievedAtMillis = retrievedAt
)

suspend fun BackendGateway.fetchKnowledgeFreshnessStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<KnowledgeFreshnessStatus> = executeFreshnessProtected(rawUrl, timeoutSeconds) { api ->
    api.getKnowledgeFreshnessStatus()
}.map { res ->
    KnowledgeFreshnessStatus(
        storageReady = res.storageReady,
        storageWarning = res.storageWarning,
        currentUtcTime = res.currentUtcTime,
        currentDateUtc = res.currentDateUtc,
        currentEpochMs = res.currentEpochMs,
        fixedCutoffDate = res.fixedCutoffDate,
        march2026Hardcoded = res.march2026Hardcoded,
        liveRetrievalAvailable = res.liveRetrievalAvailable,
        zeroCostOnly = res.zeroCostOnly,
        sources = res.sources.map {
            LiveSourceInfo(
                id = it.id,
                name = it.name,
                categories = it.categories,
                host = it.host,
                reliabilityScore = it.reliabilityScore,
                requiresKey = it.requiresKey
            )
        },
        counts = FreshnessCounts(
            currentVerified = res.counts.currentVerified,
            validOlder = res.counts.validOlder,
            potentiallyOutdated = res.counts.potentiallyOutdated,
            unverified = res.counts.unverified,
            superseded = res.counts.superseded,
            contradicted = res.counts.contradicted,
            total = res.counts.total
        ),
        lastSuccessfulRetrieval = res.lastSuccessfulRetrieval?.toModel(),
        recentLogs = res.recentLogs.map { it.toModel() },
        needsReviewItems = res.needsReviewItems.map {
            KnowledgeOutdatedItem(
                id = it.id,
                title = it.title,
                freshnessStatus = KnowledgeFreshnessState.fromApi(it.freshnessStatus),
                verificationStatus = it.verificationStatus,
                sourceUrl = it.sourceUrl,
                sourceRef = it.sourceRef,
                lastVerifiedAtMillis = it.lastVerifiedAt,
                expiresAtMillis = it.expiresAt,
                revisionNumber = it.revisionNumber,
                lastRefreshError = it.lastRefreshError
            )
        }
    )
}

suspend fun BackendGateway.retrieveLiveKnowledge(
    rawUrl: String,
    timeoutSeconds: Int,
    query: String,
    persist: Boolean = true,
    maxItems: Int = 5
): Result<LiveRetrievalOutcome> = executeFreshnessProtected(rawUrl, timeoutSeconds) { api ->
    api.retrieveLiveKnowledge(LiveRetrieveRequest(query = query.trim(), persist = persist, maxItems = maxItems))
}.map { res ->
    LiveRetrievalOutcome(
        query = res.query,
        currentUtcTime = res.currentUtcTime,
        isTimeSensitive = res.isTimeSensitive,
        disclosure = res.disclosure,
        quarantinedCount = res.quarantinedCount,
        succeededCount = res.succeededCount,
        failedCount = res.failedCount,
        persistenceAvailable = res.persistenceAvailable,
        persistenceWarning = res.persistenceWarning,
        items = res.items.map {
            LiveRetrievedKnowledgeItem(
                sourceId = it.sourceId,
                sourceName = it.sourceName,
                sourceTier = it.sourceTier,
                reliabilityScore = it.reliabilityScore,
                title = it.title,
                summary = it.summary,
                articleText = it.articleText,
                contentExtracted = it.contentExtracted,
                publisherDomain = it.publisherDomain,
                articleWordCount = it.articleWordCount,
                sourceUrl = it.sourceUrl,
                publishedAtMillis = it.publishedAt,
                retrievedAtMillis = it.retrievedAt,
                lastVerifiedAtMillis = it.lastVerifiedAt,
                expiresAtMillis = it.expiresAt,
                confidence = it.confidence,
                freshnessStatus = KnowledgeFreshnessState.fromApi(it.freshnessStatus)
            )
        }
    )
}

suspend fun BackendGateway.refreshOutdatedKnowledge(
    rawUrl: String,
    timeoutSeconds: Int,
    limit: Int = 5
): Result<KnowledgeRefreshSummary> = executeFreshnessProtected(rawUrl, timeoutSeconds) { api ->
    api.refreshOutdatedKnowledge(RefreshOutdatedRequest(limit = limit))
}.map { res ->
    KnowledgeRefreshSummary(
        checkedAt = res.checkedAt,
        checkedCount = res.checkedCount,
        updatedCount = res.updatedCount,
        keptCount = res.keptCount,
        conflictCount = res.conflictCount,
        failedCount = res.failedCount
    )
}

suspend fun BackendGateway.fetchMemoryItemVersions(
    rawUrl: String,
    timeoutSeconds: Int,
    itemId: String
): Result<List<KnowledgeVersionItem>> = executeFreshnessProtected(rawUrl, timeoutSeconds) { api ->
    api.getMemoryItemVersions(itemId)
}.map { res ->
    res.versions.map {
        KnowledgeVersionItem(
            id = it.id,
            memoryItemId = it.memoryItemId,
            revisionNumber = it.revisionNumber,
            title = it.title,
            content = it.content,
            sourceType = it.sourceType,
            sourceRef = it.sourceRef,
            sourceUrl = it.sourceUrl,
            confidence = it.confidence,
            verificationStatus = it.verificationStatus,
            freshnessStatus = KnowledgeFreshnessState.fromApi(it.freshnessStatus),
            publishedAtMillis = it.publishedAt,
            retrievedAtMillis = it.retrievedAt,
            lastVerifiedAtMillis = it.lastVerifiedAt,
            expiresAtMillis = it.expiresAt,
            changeReason = it.changeReason,
            createdAtMillis = it.createdAt
        )
    }
}
