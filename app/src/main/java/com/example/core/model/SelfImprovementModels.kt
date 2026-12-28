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
    val dependencies: List<String> = emptyList(),
    val planApproach: String? = null,
    val planSteps: List<String> = emptyList(),
    val planTestPlan: List<String> = emptyList(),
    val planRollback: String? = null,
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

data class ImprovementApprovalItem(
    val id: String,
    val decision: String,
    val ownerNote: String? = null,
    val createdAtMillis: Long = 0L
)

data class ImprovementMissionTaskItem(
    val id: String,
    val taskType: String = "plan",
    val status: String = "queued",
    val attemptCount: Int = 0,
    val maxAttempts: Int = 3,
    val branchName: String? = null,
    val prNumber: Int? = null,
    val prUrl: String? = null,
    val lastError: String? = null
)

data class ImprovementProposalDetail(
    val proposal: ImprovementProposalItem,
    val codeChanges: List<ImprovementCodeChangeItem> = emptyList(),
    val codePatches: List<ImprovementCodePatchItem> = emptyList(),
    val testRuns: List<ImprovementTestRunItem> = emptyList(),
    val repairAttempts: List<ImprovementRepairAttemptItem> = emptyList(),
    val approvals: List<ImprovementApprovalItem> = emptyList(),
    val learningRecords: List<ImprovementLearningItem> = emptyList()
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
    val tasks: List<ImprovementMissionTaskItem> = emptyList(),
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

data class ImprovementEpistemicMemorySummary(
    val total: Int = 0,
    val verifiedFacts: Int = 0,
    val hypotheses: Int = 0,
    val historical: Int = 0,
    val failedAssumptions: Int = 0,
    val ownerDecisions: Int = 0,
    val staleCount: Int = 0
)

data class ImprovementDependencyGraphSummary(
    val totalFiles: Int = 0,
    val edgeCount: Int = 0,
    val backendRoutes: Int = 0,
    val androidConsumers: Int = 0,
    val crossLayerLinks: Int = 0,
    val securitySensitiveFiles: Int = 0,
    val untestedSourceFiles: Int = 0
)

data class ImprovementIntelligenceSummary(
    val engineVersion: String = "2.0.0",
    val worthwhilePriorityThreshold: Int = 45,
    val dependencyGraph: ImprovementDependencyGraphSummary = ImprovementDependencyGraphSummary(),
    val epistemicMemory: ImprovementEpistemicMemorySummary = ImprovementEpistemicMemorySummary(),
    val safetyPrecisionPct: Double = 0.0,
    val safetyRecallPct: Double = 0.0,
    val safetyF1Pct: Double = 0.0,
    val safetyTotalCases: Int = 0,
    val googleDriveRequired: Boolean = false
)

data class ImprovementImpactSummary(
    val blastRadiusScore: Int = 0,
    val riskTier: String = "low",
    val dependentModules: List<String> = emptyList(),
    val uncoveredFiles: List<String> = emptyList(),
    val dbRisks: List<String> = emptyList(),
    val securityImplications: List<String> = emptyList(),
    val crossLayerApiCount: Int = 0,
    val overlappingMissionCount: Int = 0,
    val summary: String = ""
)

data class ImprovementPipelineStageItem(
    val stage: String,
    val order: Int,
    val status: String,
    val summary: String,
    val findings: List<String> = emptyList()
)

data class ImprovementPipelineReport(
    val proposalId: String,
    val executionMode: String = "deterministic_static",
    val overallStatus: String = "in_progress",
    val stages: List<ImprovementPipelineStageItem> = emptyList(),
    val impact: ImprovementImpactSummary = ImprovementImpactSummary(),
    val failureCategory: String? = null,
    val codeFixable: Boolean? = null,
    val selectedStrategy: String? = null
)

