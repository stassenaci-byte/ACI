package com.example.core.model

data class MicroworkerAccountInfo(
    val userId: String? = null,
    val email: String? = null,
    val displayName: String? = null,
    val verifiedEmployer: Boolean = false,
    val keyName: String? = null,
    val keyPrefix: String? = null,
    val keyScopes: List<String> = emptyList(),
    val rpmLimit: Int? = null,
    val moneyRpmLimit: Int? = null,
    val writesPerHourLimit: Int? = null
)

data class MicroworkerWalletEntry(
    val id: String,
    val type: String,
    val amountMinor: Long?,
    val note: String? = null,
    val createdAt: String? = null
)

data class MicroworkerWalletInfo(
    val availableMinor: Long?,
    val escrowedMinor: Long?,
    val entries: List<MicroworkerWalletEntry> = emptyList()
)

data class MicroworkerTaskWarning(
    val code: String,
    val severity: String,
    val message: String
)

data class MicroworkerTaskAnalysisItem(
    val taskId: String? = null,
    val title: String,
    val status: String,
    val rewardMinor: Int? = null,
    val rewardUsd: Double? = null,
    val estimatedMinutesMin: Int = 1,
    val estimatedMinutesMax: Int = 5,
    val effortTier: String = "quick",
    val estimatedUsdPerHour: Double? = null,
    val suitability: String = "review_carefully",
    val suitabilityReason: String = "",
    val stepExplanation: List<String> = emptyList(),
    val proofRequirements: List<String> = emptyList(),
    val warnings: List<MicroworkerTaskWarning> = emptyList(),
    val isDuplicate: Boolean = false,
    val eligibilityNote: String = ""
)

data class MicroworkerSummaryMetrics(
    val tasksTotal: Int = 0,
    val tasksOpen: Int = 0,
    val tasksCompleted: Int = 0,
    val slotsTotal: Int = 0,
    val slotsFilled: Int = 0,
    val completionRatePct: Double? = null,
    val totalBudgetMinor: Long = 0L,
    val totalEscrowMinor: Long = 0L,
    val avgRewardMinor: Int? = null,
    val submissionsTotal: Int = 0,
    val submissionsApproved: Int = 0,
    val submissionsAutoApproved: Int = 0,
    val submissionsPending: Int = 0,
    val submissionsClaimed: Int = 0,
    val submissionsRejected: Int = 0,
    val submissionsOther: Int = 0,
    val approvalRatePct: Double? = null,
    val duplicateTaskCount: Int = 0,
    val flaggedTaskCount: Int = 0,
    val recommendedTaskCount: Int = 0,
    val note: String = ""
)

data class MicroworkerSubmissionItem(
    val id: String,
    val taskId: String? = null,
    val status: String,
    val workerName: String? = null,
    val proofTextPreview: String? = null,
    val updatedAt: String? = null
)

data class MicroworkerUsageBucket(
    val calls: Int = 0,
    val writes: Int = 0,
    val errors: Int = 0
)

data class MicroworkerUsageDay(
    val day: String,
    val calls: Int = 0,
    val writes: Int = 0,
    val errors: Int = 0
)

data class MicroworkerUsageInfo(
    val keyName: String? = null,
    val keyPrefix: String? = null,
    val today: MicroworkerUsageBucket = MicroworkerUsageBucket(),
    val last7Days: MicroworkerUsageBucket = MicroworkerUsageBucket(),
    val last30Days: MicroworkerUsageBucket = MicroworkerUsageBucket(),
    val writesThisHour: Int = 0,
    val writeLimitPerHour: Int? = null,
    val recentDays: List<MicroworkerUsageDay> = emptyList()
)

data class MicroworkerWorkerAssistResult(
    val title: String,
    val rewardUsd: Double? = null,
    val estimatedMinutesMin: Int = 1,
    val estimatedMinutesMax: Int = 5,
    val effortTier: String = "quick",
    val estimatedUsdPerHour: Double? = null,
    val suitability: String = "review_carefully",
    val suitabilityReason: String = "",
    val explanationSummary: String = "",
    val steps: List<String> = emptyList(),
    val proofRequirements: List<String> = emptyList(),
    val warnings: List<MicroworkerTaskWarning> = emptyList(),
    val proofDraftTemplate: String = "",
    val requiresManualBrowserAction: Boolean = true,
    val autoSubmitSupported: Boolean = false
)

enum class MicroworkerRestAuthStatus(val label: String) {
    Unlinked("UNLINKED"),
    KeyNotSet("KEY NOT SET"),
    NotTested("NOT YET TESTED"),
    AuthVerified("AUTH VERIFIED"),
    AuthRejected("AUTH REJECTED"),
    UpstreamUnavailable("UPSTREAM UNAVAILABLE"),
    Error("ERROR")
}

data class MicroworkerUiState(
    val isLoading: Boolean = false,
    val connected: Boolean = false,
    val isConfigured: Boolean = true,
    val restAuthStatus: MicroworkerRestAuthStatus = MicroworkerRestAuthStatus.NotTested,
    val restRecoveryHint: String? = null,
    val readOnlyEnforced: Boolean = true,
    val financialOperationsDisabled: Boolean = true,
    val workerMarketplaceApiSupported: Boolean = false,
    val lastSyncedAtMillis: Long? = null,
    val statusError: String? = null,
    val account: MicroworkerAccountInfo? = null,
    val wallet: MicroworkerWalletInfo? = null,
    val walletError: String? = null,
    val tasksTotal: Int = 0,
    val tasks: List<MicroworkerTaskAnalysisItem> = emptyList(),
    val tasksSummary: MicroworkerSummaryMetrics = MicroworkerSummaryMetrics(),
    val tasksError: String? = null,
    val submissions: List<MicroworkerSubmissionItem> = emptyList(),
    val submissionsSummary: MicroworkerSummaryMetrics = MicroworkerSummaryMetrics(),
    val submissionsError: String? = null,
    val usage: MicroworkerUsageInfo? = null,
    val usageError: String? = null,
    val automatedCapabilities: List<String> = emptyList(),
    val manualWorkerActions: List<String> = emptyList(),
    // Safe local Worker Assist state (manual browser workflow)
    val assistTitle: String = "",
    val assistSourceUrl: String = "",
    val assistRewardText: String = "",
    val assistProofType: String = "screenshot",
    val assistInstructions: String = "",
    val isAnalyzingTask: Boolean = false,
    val assistError: String? = null,
    val assistResult: MicroworkerWorkerAssistResult? = null,
    val proofDraftText: String = "",
    val ownerReviewedDraft: Boolean = false
)
