package com.example.core.model

data class OpportunityPlatformItem(
    val platformKey: String,
    val displayName: String,
    val websiteUrl: String,
    val accessMode: String,
    val apiAvailable: Boolean,
    val workerListingApiSupported: Boolean,
    val enabled: Boolean,
    val zeroCostCompliant: Boolean,
    val namibiaAccessNote: String,
    val paymentMethods: List<String> = emptyList(),
    val minWithdrawalNote: String = "",
    val automationRestrictions: String = "",
    val capabilities: List<String> = emptyList(),
    val limitations: List<String> = emptyList(),
    val lastCheckedAt: Long? = null,
    val lastSuccessAt: Long? = null,
    val lastError: String? = null
)

data class DiscoveredOpportunity(
    val id: String,
    val platformKey: String,
    val title: String,
    val description: String,
    val category: String,
    val difficulty: String,
    val rewardUsd: Double?,
    val rewardRawText: String?,
    val estMinutesMin: Int?,
    val estMinutesMax: Int?,
    val estHourlyUsd: Double?,
    val isRewardEstimated: Boolean,
    val isTimeEstimated: Boolean,
    val regionScope: String,
    val countries: List<String>,
    val namibiaEligibility: String,
    val positionsAvailable: Int?,
    val availabilityStatus: String,
    val sourceUrl: String?,
    val proofType: String,
    val evidenceRequirements: List<String>,
    val rejectionRisk: String,
    val riskFlags: List<String>,
    val rankScore: Double,
    val rankReasons: List<String>,
    val isDuplicate: Boolean,
    val workflowState: String,
    val timeSpentMinutes: Int,
    val confirmedEarningUsd: Double,
    val pendingRewardUsd: Double,
    val ownerNotes: String?,
    val firstSeenAt: Long,
    val lastSeenAt: Long,
    val expiresAt: Long?
)

data class OpportunityGuide(
    val summary: String,
    val category: String,
    val difficulty: String,
    val estMinutesMin: Int,
    val estMinutesMax: Int,
    val isTimeEstimated: Boolean,
    val steps: List<String>,
    val requiredWebsitesOrTools: List<String>,
    val requiredEvidence: List<String>,
    val automatableSteps: List<String>,
    val manualOnlySteps: List<String>,
    val riskFlags: List<String>,
    val existingImagePolicy: String,
    val imagePolicyExplanation: String,
    val proofTemplate: String,
    val autoSubmitSupported: Boolean,
    val disclaimer: String
)

data class OpportunityHistoryItem(
    val id: String,
    val eventType: String,
    val summary: String,
    val createdAt: Long
)

data class OpportunityEvidenceItem(
    val id: String,
    val evidenceKind: String,
    val label: String,
    val referenceValue: String?,
    val sourceAttribution: String?,
    val ownerVerified: Boolean,
    val createdAt: Long
)

data class OpportunityDetailData(
    val opportunity: DiscoveredOpportunity,
    val guide: OpportunityGuide,
    val history: List<OpportunityHistoryItem>,
    val evidence: List<OpportunityEvidenceItem>
)

data class OpportunityMonitorSettings(
    val enabled: Boolean = true,
    val intervalMinutes: Int = 60,
    val minRewardUsd: Double = 0.0,
    val minHourlyUsd: Double = 0.5,
    val notifyNamibiaOnly: Boolean = false,
    val notifyMinRewardUsd: Double = 1.0,
    val notifyHighPaying: Boolean = true,
    val notifyExpiringSaved: Boolean = true,
    val lastRunAt: Long? = null,
    val nextRunAt: Long? = null,
    val lastSuccessAt: Long? = null,
    val lastError: String? = null,
    val consecutiveFailures: Int = 0,
    val lastSourcesChecked: Int = 0,
    val lastDiscoveredCount: Int = 0
)

data class OpportunityMonitorRun(
    val id: String,
    val triggerSource: String,
    val status: String,
    val sourcesChecked: Int,
    val fetchedCount: Int,
    val newCount: Int,
    val updatedCount: Int,
    val expiredCount: Int,
    val alertsCreated: Int,
    val errorSummary: String?,
    val startedAt: Long,
    val finishedAt: Long
)

data class OpportunityAlertItem(
    val id: String,
    val opportunityId: String?,
    val dedupeKey: String,
    val alertType: String,
    val title: String,
    val body: String,
    val severity: String,
    val isRead: Boolean,
    val createdAt: Long
)

data class PlatformPerformanceItem(
    val platformKey: String,
    val displayName: String,
    val totalListed: Int,
    val availableCount: Int,
    val approvedCount: Int,
    val rejectedCount: Int,
    val confirmedEarningsUsd: Double,
    val pendingRewardsUsd: Double,
    val timeSpentMinutes: Int
)

data class EarningsDashboardData(
    val totalAvailable: Int = 0,
    val newLast24h: Int = 0,
    val highestPayingUsd: Double? = null,
    val internationalCount: Int = 0,
    val namibiaEligibleCount: Int = 0,
    val savedCount: Int = 0,
    val inProgressCount: Int = 0,
    val submittedPendingCount: Int = 0,
    val approvedCount: Int = 0,
    val rejectedCount: Int = 0,
    val expiredCount: Int = 0,
    val confirmedEarningsUsd: Double = 0.0,
    val pendingRewardsUsd: Double = 0.0,
    val estimatedPipelineRewardsUsd: Double = 0.0,
    val totalTimeSpentMinutes: Int = 0,
    val realizedUsdPerHour: Double? = null,
    val unreadAlertsCount: Int = 0,
    val platformPerformance: List<PlatformPerformanceItem> = emptyList(),
    val currencyNote: String = ""
)

data class OpportunityUiState(
    val isLoading: Boolean = false,
    val isRunningMonitor: Boolean = false,
    val isImporting: Boolean = false,
    val isUpdatingItem: Boolean = false,
    val errorMessage: String? = null,
    val lastRefreshedAt: Long? = null,
    val dashboard: EarningsDashboardData = EarningsDashboardData(),
    val monitorSettings: OpportunityMonitorSettings = OpportunityMonitorSettings(),
    val recentRuns: List<OpportunityMonitorRun> = emptyList(),
    val opportunities: List<DiscoveredOpportunity> = emptyList(),
    val platforms: List<OpportunityPlatformItem> = emptyList(),
    val alerts: List<OpportunityAlertItem> = emptyList(),
    val selectedDetail: OpportunityDetailData? = null,
    val activeFilterChip: String = "all",
    val activeSort: String = "rank",
    val searchQuery: String = ""
)
