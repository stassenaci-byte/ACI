package com.example.core.model

data class ImprovementMetricsSummary(
    val computedAtMillis: Long = 0L,
    val capabilitiesPlanned: Int = 0,
    val capabilitiesImplemented: Int = 0,
    val capabilitiesTested: Int = 0,
    val capabilitiesVerified: Int = 0,
    val capabilitiesBlocked: Int = 0,
    val defectsDetected: Int = 0,
    val defectsFixed: Int = 0,
    val testSuccessRate: Double = 0.0,
    val improvementSuccessRate: Double = 0.0,
    val regressionRate: Double = 0.0,
    val avgDetectToRepairMs: Long = 0L,
    val apiReliabilityRate: Double = 0.0,
    val backlogCount: Int = 0,
    val autonomousCompletionRate: Double = 0.0,
    val implementationCoveragePct: Double = 0.0,
    val verifiedOperationalPct: Double = 0.0
)

data class ImprovementReadinessStatus(
    val engineVersion: String = "1.0.0",
    val aiConfigured: Boolean = false,
    val aiModel: String = "gemini-3.5-flash-lite",
    val aiOperationalVerified: Boolean = false,
    val aiNote: String = "",
    val githubConfigured: Boolean = false,
    val githubRepo: String? = null,
    val githubBaseBranch: String = "main",
    val githubMissing: List<String> = emptyList(),
    val auditChainValid: Boolean = true,
    val auditEventCount: Int = 0,
    val activeMissions: Int = 0,
    val totalMissions: Int = 0,
    val capabilityCount: Int = 0,
    val metrics: ImprovementMetricsSummary = ImprovementMetricsSummary()
)

data class ImprovementCapabilityItem(
    val id: String,
    val capabilityKey: String,
    val domain: String,
    val name: String,
    val status: String,
    val notes: String? = null,
    val lastVerifiedAtMillis: Long? = null,
    val updatedAtMillis: Long = 0L
)

data class ImprovementProposalItem(
    val id: String,
    val title: String,
    val category: String,
    val severity: String,
    val riskLevel: String,
    val status: String,
    val problemDescription: String,
    val proposedSolution: String,
    val expectedBenefits: String,
    val riskAssessment: String,
    val effortEstimate: String,
    val acceptanceCriteria: String,
    val verificationMethod: String,
    val priorityScore: Int,
    val impactScore: Int,
    val targetFiles: List<String> = emptyList(),
    val requiresOwnerApproval: Boolean = true,
    val occurrenceCount: Int = 1,
    val updatedAtMillis: Long = 0L
)

data class ImprovementCodeChangeItem(
    val id: String,
    val branchName: String,
    val baseBranch: String,
    val commitSha: String? = null,
    val prNumber: Int? = null,
    val prUrl: String? = null,
    val diffSummary: String,
    val safetyCheckStatus: String,
    val generatedByProvider: String,
    val generatedByModel: String? = null,
    val createdAtMillis: Long = 0L
)

data class ImprovementTestRunItem(
    val id: String,
    val suiteName: String,
    val status: String,
    val passedCount: Int,
    val failedCount: Int,
    val skippedCount: Int,
    val durationMs: Long,
    val rootCauseSummary: String? = null,
    val createdAtMillis: Long = 0L
)

data class ImprovementRepairAttemptItem(
    val id: String,
    val attemptNumber: Int,
    val diagnosis: String,
    val proposedFix: String,
    val outcome: String,
    val createdAtMillis: Long = 0L
)

data class ImprovementCodePatchItem(
    val id: String,
    val codeChangeId: String,
    val filePath: String,
    val fromPath: String? = null,
    val action: String,
    val baseCommitSha: String? = null,
    val expectedBranchHeadSha: String? = null,
    val contentSha256: String? = null,
    val byteSize: Int = 0,
    val contentPreview: String = ""
)

data class ImprovementCiDiagnostics(
    val branchName: String,
    val prNumber: Int? = null,
    val prUrl: String? = null,
    val headSha: String = "",
    val overallStatus: String = "missing",
    val failingStepSummary: String = "",
    val failedJobCount: Int = 0,
    val requiredChecksStatus: String = "none",
    val missingRequiredChecks: List<String> = emptyList(),
    val incomplete: Boolean = false,
    val apiErrors: List<String> = emptyList(),
    val workflowJobsChecked: Int = 0
)

data class ImprovementGitHubCheckResult(
    val connected: Boolean,
    val repo: String,
    val defaultBranch: String,
    val canPush: Boolean,
    val baseBranchSha: String? = null
)

data class ImprovementProposalDetail(
    val proposal: ImprovementProposalItem,
    val codeChanges: List<ImprovementCodeChangeItem> = emptyList(),
    val codePatches: List<ImprovementCodePatchItem> = emptyList(),
    val testRuns: List<ImprovementTestRunItem> = emptyList(),
    val repairAttempts: List<ImprovementRepairAttemptItem> = emptyList()
)

data class ImprovementMissionItem(
    val id: String,
    val title: String,
    val objective: String,
    val status: String,
    val priority: Int,
    val concurrencyLimit: Int,
    val maxRetries: Int,
    val activeTaskCount: Int,
    val summary: String? = null,
    val taskCount: Int = 0,
    val updatedAtMillis: Long = 0L
)

data class ImprovementLearningItem(
    val id: String,
    val proposalId: String? = null,
    val recordType: String,
    val title: String,
    val summary: String,
    val tags: List<String> = emptyList(),
    val confidence: Double = 0.5,
    val createdAtMillis: Long = 0L
)

data class ImprovementAuditItem(
    val id: String,
    val eventType: String,
    val actor: String,
    val entityType: String,
    val severity: String,
    val summary: String,
    val eventHash: String,
    val createdAtMillis: Long = 0L
)
