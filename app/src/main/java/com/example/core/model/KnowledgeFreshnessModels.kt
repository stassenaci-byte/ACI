package com.example.core.model

enum class KnowledgeFreshnessState(val apiValue: String, val label: String) {
    CurrentVerified("current_verified", "Current"),
    ValidOlder("valid_older", "Valid Older"),
    PotentiallyOutdated("potentially_outdated", "Outdated"),
    Unverified("unverified", "Unverified"),
    Superseded("superseded", "Superseded"),
    Contradicted("contradicted", "Conflict");

    companion object {
        fun fromApi(value: String?): KnowledgeFreshnessState =
            entries.firstOrNull { it.apiValue == value?.lowercase() } ?: Unverified
    }
}

data class LiveSourceInfo(
    val id: String,
    val name: String,
    val categories: List<String> = emptyList(),
    val host: String,
    val reliabilityScore: Int = 80,
    val requiresKey: Boolean = false
)

data class FreshnessCounts(
    val currentVerified: Int = 0,
    val validOlder: Int = 0,
    val potentiallyOutdated: Int = 0,
    val unverified: Int = 0,
    val superseded: Int = 0,
    val contradicted: Int = 0,
    val total: Int = 0
)

data class KnowledgeRetrievalLogItem(
    val id: String,
    val query: String,
    val sourceId: String,
    val sourceUrl: String? = null,
    val status: String,
    val resultCount: Int = 0,
    val httpStatus: Int? = null,
    val errorMessage: String? = null,
    val latencyMs: Long = 0L,
    val retrievedAtMillis: Long = 0L
)

data class KnowledgeOutdatedItem(
    val id: String,
    val title: String,
    val freshnessStatus: KnowledgeFreshnessState,
    val verificationStatus: String,
    val sourceUrl: String? = null,
    val sourceRef: String? = null,
    val lastVerifiedAtMillis: Long? = null,
    val expiresAtMillis: Long? = null,
    val revisionNumber: Int = 1,
    val lastRefreshError: String? = null
)

data class KnowledgeFreshnessStatus(
    val storageReady: Boolean = true,
    val storageWarning: String? = null,
    val currentUtcTime: String,
    val currentDateUtc: String,
    val currentEpochMs: Long,
    val fixedCutoffDate: String? = null,
    val march2026Hardcoded: Boolean = false,
    val liveRetrievalAvailable: Boolean = true,
    val zeroCostOnly: Boolean = true,
    val sources: List<LiveSourceInfo> = emptyList(),
    val counts: FreshnessCounts = FreshnessCounts(),
    val lastSuccessfulRetrieval: KnowledgeRetrievalLogItem? = null,
    val recentLogs: List<KnowledgeRetrievalLogItem> = emptyList(),
    val needsReviewItems: List<KnowledgeOutdatedItem> = emptyList()
)

data class LiveRetrievedKnowledgeItem(
    val sourceId: String,
    val sourceName: String,
    val sourceTier: String,
    val reliabilityScore: Int,
    val title: String,
    val summary: String,
    val articleText: String? = null,
    val contentExtracted: Boolean = false,
    val publisherDomain: String? = null,
    val articleWordCount: Int? = null,
    val sourceUrl: String,
    val publishedAtMillis: Long? = null,
    val retrievedAtMillis: Long = 0L,
    val lastVerifiedAtMillis: Long? = null,
    val expiresAtMillis: Long? = null,
    val confidence: Int = 75,
    val freshnessStatus: KnowledgeFreshnessState = KnowledgeFreshnessState.CurrentVerified
)

data class LiveRetrievalOutcome(
    val query: String,
    val currentUtcTime: String,
    val isTimeSensitive: Boolean,
    val disclosure: String,
    val quarantinedCount: Int,
    val succeededCount: Int,
    val failedCount: Int,
    val items: List<LiveRetrievedKnowledgeItem> = emptyList(),
    val persistenceAvailable: Boolean = true,
    val persistenceWarning: String? = null
)

data class KnowledgeRefreshSummary(
    val checkedAt: String,
    val checkedCount: Int,
    val updatedCount: Int,
    val keptCount: Int,
    val conflictCount: Int,
    val failedCount: Int
)

data class KnowledgeVersionItem(
    val id: String,
    val memoryItemId: String,
    val revisionNumber: Int,
    val title: String,
    val content: String,
    val sourceType: String,
    val sourceRef: String? = null,
    val sourceUrl: String? = null,
    val confidence: Int,
    val verificationStatus: String,
    val freshnessStatus: KnowledgeFreshnessState,
    val publishedAtMillis: Long? = null,
    val retrievedAtMillis: Long? = null,
    val lastVerifiedAtMillis: Long? = null,
    val expiresAtMillis: Long? = null,
    val changeReason: String,
    val createdAtMillis: Long = 0L
)

data class KnowledgeFreshnessUiState(
    val isLoadingStatus: Boolean = false,
    val isRetrieving: Boolean = false,
    val isRefreshingOutdated: Boolean = false,
    val status: KnowledgeFreshnessStatus? = null,
    val liveQuery: String = "",
    val lastRetrieval: LiveRetrievalOutcome? = null,
    val lastRefreshSummary: KnowledgeRefreshSummary? = null,
    val isLoadingVersions: Boolean = false,
    val activeVersionTitle: String? = null,
    val activeVersions: List<KnowledgeVersionItem>? = null,
    val errorMessage: String? = null
)
