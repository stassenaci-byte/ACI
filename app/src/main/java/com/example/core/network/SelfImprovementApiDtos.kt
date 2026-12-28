package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class ImprovementMetricsDto(
    @Json(name = "computed_at") val computedAt: Long = 0L,
    @Json(name = "capabilities_planned") val capabilitiesPlanned: Int = 0,
    @Json(name = "capabilities_implemented") val capabilitiesImplemented: Int = 0,
    @Json(name = "capabilities_tested") val capabilitiesTested: Int = 0,
    @Json(name = "capabilities_verified") val capabilitiesVerified: Int = 0,
    @Json(name = "capabilities_blocked") val capabilitiesBlocked: Int = 0,
    @Json(name = "defects_detected") val defectsDetected: Int = 0,
    @Json(name = "defects_fixed") val defectsFixed: Int = 0,
    @Json(name = "test_success_rate") val testSuccessRate: Double = 0.0,
    @Json(name = "improvement_success_rate") val improvementSuccessRate: Double = 0.0,
    @Json(name = "regression_rate") val regressionRate: Double = 0.0,
    @Json(name = "avg_detect_to_repair_ms") val avgDetectToRepairMs: Long = 0L,
    @Json(name = "api_reliability_rate") val apiReliabilityRate: Double = 0.0,
    @Json(name = "backlog_count") val backlogCount: Int = 0,
    @Json(name = "autonomous_completion_rate") val autonomousCompletionRate: Double = 0.0,
    @Json(name = "implementation_coverage_pct") val implementationCoveragePct: Double = 0.0,
    @Json(name = "verified_operational_pct") val verifiedOperationalPct: Double = 0.0
)

@JsonClass(generateAdapter = true)
data class ImprovementAiStatusDto(
    val provider: String = "gemini",
    val configured: Boolean = false,
    val model: String = "gemini-3.5-flash-lite",
    @Json(name = "operational_verified") val operationalVerified: Boolean = false,
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementGitHubStatusDto(
    val configured: Boolean = false,
    val repo: String? = null,
    @Json(name = "base_branch") val baseBranch: String = "main",
    val missing: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementStatusResponse(
    @Json(name = "engine_version") val engineVersion: String = "1.0.0",
    val ai: ImprovementAiStatusDto = ImprovementAiStatusDto(),
    val github: ImprovementGitHubStatusDto = ImprovementGitHubStatusDto(),
    @Json(name = "audit_chain_valid") val auditChainValid: Boolean = true,
    @Json(name = "audit_event_count") val auditEventCount: Int = 0,
    @Json(name = "active_missions") val activeMissions: Int = 0,
    @Json(name = "total_missions") val totalMissions: Int = 0,
    @Json(name = "capability_count") val capabilityCount: Int = 0,
    val metrics: ImprovementMetricsDto = ImprovementMetricsDto()
)

@JsonClass(generateAdapter = true)
data class ImprovementAnalyzeRequest(
    @Json(name = "use_ai") val useAi: Boolean = false,
    val files: List<ImprovementManifestFileDto>? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementManifestFileDto(
    val path: String,
    @Json(name = "sizeBytes") val sizeBytes: Int? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementAnalyzeResponse(
    @Json(name = "snapshotId") val snapshotId: String = "",
    @Json(name = "sourceMode") val sourceMode: String = "snapshot",
    @Json(name = "fileCount") val fileCount: Int = 0,
    @Json(name = "inspectedFiles") val inspectedFiles: List<String> = emptyList(),
    @Json(name = "cachedFiles") val cachedFiles: List<String> = emptyList(),
    @Json(name = "uninspectedFiles") val uninspectedFiles: List<String> = emptyList(),
    @Json(name = "corruptedCachePaths") val corruptedCachePaths: List<String> = emptyList(),
    @Json(name = "deletedCachePaths") val deletedCachePaths: List<String> = emptyList(),
    @Json(name = "timedOut") val timedOut: Boolean = false,
    @Json(name = "proposalsCreated") val proposalsCreated: Int = 0,
    @Json(name = "proposalsDeduplicated") val proposalsDeduplicated: Int = 0,
    @Json(name = "promptInjectionWarnings") val promptInjectionWarnings: Int = 0,
    @Json(name = "aiAnalysisUsed") val aiAnalysisUsed: Boolean = false,
    @Json(name = "aiWarning") val aiWarning: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementCapabilityDto(
    val id: String = "",
    @Json(name = "capability_key") val capabilityKey: String = "",
    val domain: String = "",
    val name: String = "",
    val status: String = "planned",
    val notes: String? = null,
    @Json(name = "last_verified_at") val lastVerifiedAt: Long? = null,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementCapabilitiesResponse(
    val capabilities: List<ImprovementCapabilityDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementProposalDto(
    val id: String = "",
    val title: String = "",
    val category: String = "reliability",
    val severity: String = "medium",
    @Json(name = "risk_level") val riskLevel: String = "medium",
    val status: String = "discovered",
    @Json(name = "problem_description") val problemDescription: String = "",
    @Json(name = "proposed_solution") val proposedSolution: String = "",
    @Json(name = "expected_benefits") val expectedBenefits: String = "",
    @Json(name = "risk_assessment") val riskAssessment: String = "",
    @Json(name = "effort_estimate") val effortEstimate: String = "",
    @Json(name = "acceptance_criteria") val acceptanceCriteria: String = "",
    @Json(name = "verification_method") val verificationMethod: String = "",
    @Json(name = "priority_score") val priorityScore: Int = 50,
    @Json(name = "impact_score") val impactScore: Int = 50,
    @Json(name = "target_files") val targetFiles: List<String> = emptyList(),
    val dependencies: List<String> = emptyList(),
    val plan: ImprovementPlanDto? = null,
    @Json(name = "requires_owner_approval") val requiresOwnerApproval: Boolean = true,
    @Json(name = "occurrence_count") val occurrenceCount: Int = 1,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementPlanDto(
    @Json(name = "recommended_approach") val recommendedApproach: String? = null,
    val steps: List<String> = emptyList(),
    @Json(name = "test_plan") val testPlan: List<String> = emptyList(),
    @Json(name = "rollback_plan") val rollbackPlan: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementApprovalDto(
    val id: String = "",
    val decision: String = "",
    @Json(name = "owner_note") val ownerNote: String? = null,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementCycleRequest(
    val force: Boolean = false,
    @Json(name = "use_ai") val useAi: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementCycleResponse(
    val ranAnalysis: Boolean = false,
    val skippedReason: String? = null,
    val proposalsCreated: Int = 0,
    val proposalsDeduplicated: Int = 0,
    val missionCreatedId: String? = null,
    val missionProposalId: String? = null,
    val cooldownRemainingMs: Long = 0L,
    val activeMissionCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImprovementProposalsResponse(
    val proposals: List<ImprovementProposalDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementCodeChangeDto(
    val id: String = "",
    @Json(name = "branch_name") val branchName: String = "",
    @Json(name = "base_branch") val baseBranch: String = "main",
    @Json(name = "commit_sha") val commitSha: String? = null,
    @Json(name = "pr_number") val prNumber: Int? = null,
    @Json(name = "pr_url") val prUrl: String? = null,
    @Json(name = "diff_summary") val diffSummary: String = "",
    @Json(name = "safety_check_status") val safetyCheckStatus: String = "passed",
    @Json(name = "generated_by_provider") val generatedByProvider: String = "",
    @Json(name = "generated_by_model") val generatedByModel: String? = null,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementTestRunDto(
    val id: String = "",
    @Json(name = "suite_name") val suiteName: String = "",
    val status: String = "passed",
    @Json(name = "passed_count") val passedCount: Int = 0,
    @Json(name = "failed_count") val failedCount: Int = 0,
    @Json(name = "skipped_count") val skippedCount: Int = 0,
    @Json(name = "duration_ms") val durationMs: Long = 0L,
    @Json(name = "root_cause_summary") val rootCauseSummary: String? = null,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementRepairAttemptDto(
    val id: String = "",
    @Json(name = "attempt_number") val attemptNumber: Int = 1,
    val diagnosis: String = "",
    @Json(name = "proposed_fix") val proposedFix: String = "",
    val outcome: String = "failed",
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementCodePatchDto(
    val id: String = "",
    @Json(name = "code_change_id") val codeChangeId: String = "",
    @Json(name = "file_path") val filePath: String = "",
    @Json(name = "from_path") val fromPath: String? = null,
    val action: String = "update",
    @Json(name = "base_commit_sha") val baseCommitSha: String? = null,
    @Json(name = "expected_branch_head_sha") val expectedBranchHeadSha: String? = null,
    @Json(name = "content_sha256") val contentSha256: String? = null,
    @Json(name = "byte_size") val byteSize: Int = 0,
    @Json(name = "content_preview") val contentPreview: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementProposalDetailResponse(
    val proposal: ImprovementProposalDto,
    @Json(name = "code_changes") val codeChanges: List<ImprovementCodeChangeDto> = emptyList(),
    @Json(name = "code_patches") val codePatches: List<ImprovementCodePatchDto> = emptyList(),
    @Json(name = "test_runs") val testRuns: List<ImprovementTestRunDto> = emptyList(),
    @Json(name = "repair_attempts") val repairAttempts: List<ImprovementRepairAttemptDto> = emptyList(),
    val approvals: List<ImprovementApprovalDto> = emptyList(),
    @Json(name = "learning_records") val learningRecords: List<ImprovementLearningDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementGenerateCodeResponse(
    @Json(name = "codeChangeId") val codeChangeId: String = "",
    @Json(name = "branchName") val branchName: String = "",
    @Json(name = "baseCommitSha") val baseCommitSha: String? = null,
    @Json(name = "safetyStatus") val safetyStatus: String = "passed",
    val provider: String = "",
    val model: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementSubmitPrResponse(
    @Json(name = "branchName") val branchName: String = "",
    @Json(name = "commitSha") val commitSha: String = "",
    @Json(name = "prNumber") val prNumber: Int = 0,
    @Json(name = "prUrl") val prUrl: String = "",
    @Json(name = "prUpdated") val prUpdated: Boolean = false,
    @Json(name = "codeChangeId") val codeChangeId: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementFailedJobRefDto(
    @Json(name = "jobId") val jobId: Long = 0L,
    @Json(name = "jobName") val jobName: String = "",
    @Json(name = "failedSteps") val failedSteps: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementRequiredChecksDto(
    val status: String = "none",
    val contexts: List<String> = emptyList(),
    val missing: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementCheckCiResponse(
    @Json(name = "branchName") val branchName: String = "",
    @Json(name = "prNumber") val prNumber: Int? = null,
    @Json(name = "prUrl") val prUrl: String? = null,
    @Json(name = "headSha") val headSha: String = "",
    @Json(name = "overallStatus") val overallStatus: String = "missing",
    @Json(name = "failingStepSummary") val failingStepSummary: String = "",
    @Json(name = "failedJobs") val failedJobs: List<ImprovementFailedJobRefDto> = emptyList(),
    @Json(name = "requiredChecks") val requiredChecks: ImprovementRequiredChecksDto = ImprovementRequiredChecksDto(),
    val incomplete: Boolean = false,
    @Json(name = "apiErrors") val apiErrors: List<String> = emptyList(),
    @Json(name = "workflowJobsChecked") val workflowJobsChecked: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImprovementRepairResponse(
    val outcome: String = "",
    @Json(name = "attemptNumber") val attemptNumber: Int = 0,
    @Json(name = "maxRetries") val maxRetries: Int = 0,
    val diagnosis: String = "",
    @Json(name = "commitSha") val commitSha: String? = null,
    @Json(name = "branchName") val branchName: String? = null,
    @Json(name = "prNumber") val prNumber: Int? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementGitHubPermissionsDto(
    val pull: Boolean = false,
    val push: Boolean = false,
    val admin: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ImprovementGitHubCheckResponse(
    val connected: Boolean = false,
    val repo: String = "",
    @Json(name = "defaultBranch") val defaultBranch: String = "main",
    val permissions: ImprovementGitHubPermissionsDto = ImprovementGitHubPermissionsDto(),
    @Json(name = "baseBranchSha") val baseBranchSha: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementMetricsResponse(
    val current: ImprovementMetricsDto = ImprovementMetricsDto()
)

@JsonClass(generateAdapter = true)
data class ImprovementDecisionRequest(
    val decision: String,
    val note: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementDecisionResponse(
    @Json(name = "approval_id") val approvalId: String = "",
    val proposal: ImprovementProposalDto
)

@JsonClass(generateAdapter = true)
data class ImprovementPlanResponse(
    val proposal: ImprovementProposalDto,
    @Json(name = "aiUsed") val aiUsed: Boolean = false,
    val warning: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementMissionDto(
    val id: String = "",
    val title: String = "",
    val objective: String = "",
    val status: String = "active",
    val priority: Int = 50,
    @Json(name = "concurrency_limit") val concurrencyLimit: Int = 1,
    @Json(name = "max_retries") val maxRetries: Int = 2,
    @Json(name = "active_task_count") val activeTaskCount: Int = 0,
    val summary: String? = null,
    val tasks: List<ImprovementTaskRefDto> = emptyList(),
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementTaskRefDto(
    val id: String = "",
    @Json(name = "task_type") val taskType: String = "plan",
    val status: String = "queued",
    @Json(name = "attempt_count") val attemptCount: Int = 0,
    @Json(name = "max_attempts") val maxAttempts: Int = 3,
    @Json(name = "branch_name") val branchName: String? = null,
    @Json(name = "pr_number") val prNumber: Int? = null,
    @Json(name = "pr_url") val prUrl: String? = null,
    @Json(name = "last_error") val lastError: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementMissionsResponse(
    val missions: List<ImprovementMissionDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementMissionMutationResponse(
    val mission: ImprovementMissionDto
)

@JsonClass(generateAdapter = true)
data class ImprovementCreateMissionRequest(
    val title: String,
    val objective: String,
    val priority: Int = 60,
    @Json(name = "max_retries") val maxRetries: Int = 2,
    @Json(name = "proposal_id") val proposalId: String? = null,
    @Json(name = "task_type") val taskType: String? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementStepMissionResponse(
    val status: String = "idle",
    val message: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementLearningDto(
    val id: String = "",
    @Json(name = "proposal_id") val proposalId: String? = null,
    @Json(name = "record_type") val recordType: String = "lesson",
    val title: String = "",
    val summary: String = "",
    val tags: List<String> = emptyList(),
    val confidence: Double = 0.5,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementLearningResponse(
    val query: String = "",
    val records: List<ImprovementLearningDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementAuditEventDto(
    val id: String = "",
    @Json(name = "event_type") val eventType: String = "",
    val actor: String = "engine",
    @Json(name = "entity_type") val entityType: String = "",
    val severity: String = "info",
    val summary: String = "",
    @Json(name = "event_hash") val eventHash: String = "",
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class ImprovementAuditResponse(
    @Json(name = "chain_valid") val chainValid: Boolean = true,
    @Json(name = "event_count") val eventCount: Int = 0,
    val events: List<ImprovementAuditEventDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementEpistemicMemoryDto(
    val total: Int = 0,
    @Json(name = "verified_facts") val verifiedFacts: Int = 0,
    val hypotheses: Int = 0,
    val historical: Int = 0,
    @Json(name = "failed_assumptions") val failedAssumptions: Int = 0,
    @Json(name = "owner_decisions") val ownerDecisions: Int = 0,
    @Json(name = "stale_count") val staleCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImprovementDependencyGraphDto(
    @Json(name = "total_files") val totalFiles: Int = 0,
    @Json(name = "edge_count") val edgeCount: Int = 0,
    @Json(name = "backend_routes") val backendRoutes: Int = 0,
    @Json(name = "android_consumers") val androidConsumers: Int = 0,
    @Json(name = "cross_layer_links") val crossLayerLinks: Int = 0,
    @Json(name = "security_sensitive_files") val securitySensitiveFiles: Int = 0,
    @Json(name = "untested_source_files") val untestedSourceFiles: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImprovementSafetyBenchmarkSummaryDto(
    @Json(name = "total_cases") val totalCases: Int = 0,
    @Json(name = "precision_pct") val precisionPct: Double = 0.0,
    @Json(name = "recall_pct") val recallPct: Double = 0.0,
    @Json(name = "f1_pct") val f1Pct: Double = 0.0
)

@JsonClass(generateAdapter = true)
data class ImprovementIntelligenceResponse(
    @Json(name = "engine_version") val engineVersion: String = "2.0.0",
    @Json(name = "worthwhile_priority_threshold") val worthwhilePriorityThreshold: Int = 45,
    @Json(name = "dependency_graph") val dependencyGraph: ImprovementDependencyGraphDto = ImprovementDependencyGraphDto(),
    @Json(name = "epistemic_memory") val epistemicMemory: ImprovementEpistemicMemoryDto = ImprovementEpistemicMemoryDto(),
    @Json(name = "safety_benchmark") val safetyBenchmark: ImprovementSafetyBenchmarkSummaryDto = ImprovementSafetyBenchmarkSummaryDto(),
    @Json(name = "active_missions") val activeMissions: Int = 0,
    @Json(name = "open_proposals") val openProposals: Int = 0,
    @Json(name = "google_drive_required") val googleDriveRequired: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ImprovementImpactRequest(
    @Json(name = "proposal_id") val proposalId: String? = null,
    @Json(name = "target_files") val targetFiles: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementImpactDto(
    val blastRadiusScore: Int = 0,
    val riskTier: String = "low",
    val dependentModules: List<String> = emptyList(),
    val uncoveredFiles: List<String> = emptyList(),
    val databaseCompatibilityRisks: List<String> = emptyList(),
    val securityImplications: List<String> = emptyList(),
    val crossLayerApiImpacts: List<Map<String, Any>> = emptyList(),
    val overlappingMissions: List<Map<String, Any>> = emptyList(),
    val summary: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementImpactResponse(
    val impact: ImprovementImpactDto = ImprovementImpactDto()
)

@JsonClass(generateAdapter = true)
data class ImprovementPipelineStageDto(
    val stage: String = "",
    val order: Int = 0,
    val status: String = "pending",
    val summary: String = "",
    val findings: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ImprovementFailureDiagnosisDto(
    val category: String = "",
    val codeFixable: Boolean = false,
    val confidence: Double = 0.0,
    val recommendedAction: String = "",
    val summary: String = ""
)

@JsonClass(generateAdapter = true)
data class ImprovementRepairHypothesisDto(
    val strategyKey: String = "",
    val description: String = "",
    val safetyScore: Int = 0,
    val alreadyFailed: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ImprovementPipelineReportDto(
    val proposalId: String = "",
    val executionMode: String = "deterministic_static",
    val overallStatus: String = "in_progress",
    val stages: List<ImprovementPipelineStageDto> = emptyList(),
    val impact: ImprovementImpactDto = ImprovementImpactDto(),
    val failureDiagnosis: ImprovementFailureDiagnosisDto? = null,
    val selectedRepairHypothesis: ImprovementRepairHypothesisDto? = null
)

@JsonClass(generateAdapter = true)
data class ImprovementPipelineResponse(
    val pipeline: ImprovementPipelineReportDto = ImprovementPipelineReportDto()
)

