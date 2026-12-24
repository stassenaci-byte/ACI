package com.example.core.network

import com.example.core.model.ImprovementAuditItem
import com.example.core.model.ImprovementCapabilityItem
import com.example.core.model.ImprovementCiDiagnostics
import com.example.core.model.ImprovementCodeChangeItem
import com.example.core.model.ImprovementCodePatchItem
import com.example.core.model.ImprovementGitHubCheckResult
import com.example.core.model.ImprovementLearningItem
import com.example.core.model.ImprovementMetricsSummary
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.ImprovementReadinessStatus
import com.example.core.model.ImprovementRepairAttemptItem
import com.example.core.model.ImprovementTestRunItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

private suspend inline fun <T> BackendGateway.executeImprovementProtected(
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
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30)))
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

private fun ImprovementMetricsDto.toModel(): ImprovementMetricsSummary =
    ImprovementMetricsSummary(
        computedAtMillis = computedAt,
        capabilitiesPlanned = capabilitiesPlanned,
        capabilitiesImplemented = capabilitiesImplemented,
        capabilitiesTested = capabilitiesTested,
        capabilitiesVerified = capabilitiesVerified,
        capabilitiesBlocked = capabilitiesBlocked,
        defectsDetected = defectsDetected,
        defectsFixed = defectsFixed,
        testSuccessRate = testSuccessRate,
        improvementSuccessRate = improvementSuccessRate,
        regressionRate = regressionRate,
        avgDetectToRepairMs = avgDetectToRepairMs,
        apiReliabilityRate = apiReliabilityRate,
        backlogCount = backlogCount,
        autonomousCompletionRate = autonomousCompletionRate,
        implementationCoveragePct = implementationCoveragePct,
        verifiedOperationalPct = verifiedOperationalPct
    )

private fun ImprovementProposalDto.toModel(): ImprovementProposalItem =
    ImprovementProposalItem(
        id = id,
        title = title,
        category = category,
        severity = severity,
        riskLevel = riskLevel,
        status = status,
        problemDescription = problemDescription,
        proposedSolution = proposedSolution,
        expectedBenefits = expectedBenefits,
        riskAssessment = riskAssessment,
        effortEstimate = effortEstimate,
        acceptanceCriteria = acceptanceCriteria,
        verificationMethod = verificationMethod,
        priorityScore = priorityScore,
        impactScore = impactScore,
        targetFiles = targetFiles,
        requiresOwnerApproval = requiresOwnerApproval,
        occurrenceCount = occurrenceCount,
        updatedAtMillis = updatedAt
    )

private fun ImprovementMissionDto.toModel(): ImprovementMissionItem =
    ImprovementMissionItem(
        id = id,
        title = title,
        objective = objective,
        status = status,
        priority = priority,
        concurrencyLimit = concurrencyLimit,
        maxRetries = maxRetries,
        activeTaskCount = activeTaskCount,
        summary = summary,
        taskCount = tasks.size,
        updatedAtMillis = updatedAt
    )

suspend fun BackendGateway.fetchImprovementStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<ImprovementReadinessStatus> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.getImprovementStatus()
}.map { dto ->
    ImprovementReadinessStatus(
        engineVersion = dto.engineVersion,
        aiConfigured = dto.ai.configured,
        aiModel = dto.ai.model,
        aiOperationalVerified = dto.ai.operationalVerified,
        aiNote = dto.ai.note,
        githubConfigured = dto.github.configured,
        githubRepo = dto.github.repo,
        githubBaseBranch = dto.github.baseBranch,
        githubMissing = dto.github.missing,
        auditChainValid = dto.auditChainValid,
        auditEventCount = dto.auditEventCount,
        activeMissions = dto.activeMissions,
        totalMissions = dto.totalMissions,
        capabilityCount = dto.capabilityCount,
        metrics = dto.metrics.toModel()
    )
}

suspend fun BackendGateway.runImprovementAnalysis(
    rawUrl: String,
    timeoutSeconds: Int,
    useAi: Boolean = false
): Result<ImprovementAnalyzeResponse> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.analyzeImprovements(ImprovementAnalyzeRequest(useAi = useAi))
}

suspend fun BackendGateway.fetchImprovementCapabilities(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<ImprovementCapabilityItem>> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.listImprovementCapabilities()
}.map { res ->
    res.capabilities.map {
        ImprovementCapabilityItem(
            id = it.id,
            capabilityKey = it.capabilityKey,
            domain = it.domain,
            name = it.name,
            status = it.status,
            notes = it.notes,
            lastVerifiedAtMillis = it.lastVerifiedAt,
            updatedAtMillis = it.updatedAt
        )
    }
}

suspend fun BackendGateway.fetchImprovementProposals(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<ImprovementProposalItem>> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.listImprovementProposals()
}.map { res -> res.proposals.map { it.toModel() } }

suspend fun BackendGateway.fetchImprovementProposalDetail(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementProposalDetail> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.getImprovementProposalDetail(proposalId)
}.map { res ->
    ImprovementProposalDetail(
        proposal = res.proposal.toModel(),
        codeChanges = res.codeChanges.map {
            ImprovementCodeChangeItem(
                id = it.id,
                branchName = it.branchName,
                baseBranch = it.baseBranch,
                commitSha = it.commitSha,
                prNumber = it.prNumber,
                prUrl = it.prUrl,
                diffSummary = it.diffSummary,
                safetyCheckStatus = it.safetyCheckStatus,
                generatedByProvider = it.generatedByProvider,
                generatedByModel = it.generatedByModel,
                createdAtMillis = it.createdAt
            )
        },
        codePatches = res.codePatches.map {
            ImprovementCodePatchItem(
                id = it.id,
                codeChangeId = it.codeChangeId,
                filePath = it.filePath,
                fromPath = it.fromPath,
                action = it.action,
                baseCommitSha = it.baseCommitSha,
                expectedBranchHeadSha = it.expectedBranchHeadSha,
                contentSha256 = it.contentSha256,
                byteSize = it.byteSize,
                contentPreview = it.contentPreview
            )
        },
        testRuns = res.testRuns.map {
            ImprovementTestRunItem(
                id = it.id,
                suiteName = it.suiteName,
                status = it.status,
                passedCount = it.passedCount,
                failedCount = it.failedCount,
                skippedCount = it.skippedCount,
                durationMs = it.durationMs,
                rootCauseSummary = it.rootCauseSummary,
                createdAtMillis = it.createdAt
            )
        },
        repairAttempts = res.repairAttempts.map {
            ImprovementRepairAttemptItem(
                id = it.id,
                attemptNumber = it.attemptNumber,
                diagnosis = it.diagnosis,
                proposedFix = it.proposedFix,
                outcome = it.outcome,
                createdAtMillis = it.createdAt
            )
        }
    )
}

suspend fun BackendGateway.planImprovementProposal(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementProposalItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.planImprovementProposal(proposalId)
}.map { it.proposal.toModel() }

suspend fun BackendGateway.generateImprovementCode(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementGenerateCodeResponse> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.generateImprovementCodeChange(proposalId)
}

suspend fun BackendGateway.submitImprovementPr(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementSubmitPrResponse> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.submitImprovementProposalPr(proposalId)
}

suspend fun BackendGateway.checkImprovementCi(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementCiDiagnostics> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.checkImprovementProposalCi(proposalId)
}.map { res ->
    ImprovementCiDiagnostics(
        branchName = res.branchName,
        prNumber = res.prNumber,
        prUrl = res.prUrl,
        headSha = res.headSha,
        overallStatus = res.overallStatus,
        failingStepSummary = res.failingStepSummary,
        failedJobCount = res.failedJobs.size,
        requiredChecksStatus = res.requiredChecks.status,
        missingRequiredChecks = res.requiredChecks.missing,
        incomplete = res.incomplete,
        apiErrors = res.apiErrors,
        workflowJobsChecked = res.workflowJobsChecked
    )
}

suspend fun BackendGateway.repairImprovementProposal(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String
): Result<ImprovementRepairResponse> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.repairImprovementProposal(proposalId)
}

suspend fun BackendGateway.checkImprovementGitHub(
    rawUrl: String,
    timeoutSeconds: Int
): Result<ImprovementGitHubCheckResult> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.checkImprovementGitHub()
}.map { res ->
    ImprovementGitHubCheckResult(
        connected = res.connected,
        repo = res.repo,
        defaultBranch = res.defaultBranch,
        canPush = res.permissions.push,
        baseBranchSha = res.baseBranchSha
    )
}

suspend fun BackendGateway.fetchImprovementMetrics(
    rawUrl: String,
    timeoutSeconds: Int
): Result<ImprovementMetricsSummary> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.getImprovementMetrics()
}.map { it.current.toModel() }

suspend fun BackendGateway.decideImprovementProposal(
    rawUrl: String,
    timeoutSeconds: Int,
    proposalId: String,
    decision: String,
    note: String? = null
): Result<ImprovementProposalItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.submitImprovementDecision(proposalId, ImprovementDecisionRequest(decision = decision, note = note))
}.map { it.proposal.toModel() }

suspend fun BackendGateway.fetchImprovementMissions(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<ImprovementMissionItem>> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.listImprovementMissions()
}.map { res -> res.missions.map { it.toModel() } }

suspend fun BackendGateway.createImprovementMission(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    objective: String,
    proposalId: String? = null,
    taskType: String? = null
): Result<ImprovementMissionItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.createImprovementMission(
        ImprovementCreateMissionRequest(
            title = title,
            objective = objective,
            proposalId = proposalId,
            taskType = taskType
        )
    )
}.map { it.mission.toModel() }

suspend fun BackendGateway.pauseImprovementMission(
    rawUrl: String,
    timeoutSeconds: Int,
    missionId: String
): Result<ImprovementMissionItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.pauseImprovementMission(missionId)
}.map { it.mission.toModel() }

suspend fun BackendGateway.resumeImprovementMission(
    rawUrl: String,
    timeoutSeconds: Int,
    missionId: String
): Result<ImprovementMissionItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.resumeImprovementMission(missionId)
}.map { it.mission.toModel() }

suspend fun BackendGateway.stepImprovementMission(
    rawUrl: String,
    timeoutSeconds: Int,
    missionId: String
): Result<ImprovementStepMissionResponse> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.stepImprovementMission(missionId)
}

suspend fun BackendGateway.cancelImprovementMission(
    rawUrl: String,
    timeoutSeconds: Int,
    missionId: String,
    reason: String? = null
): Result<ImprovementMissionItem> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.cancelImprovementMission(missionId, CancelMissionRequest(reason = reason?.trim()?.takeIf { it.isNotEmpty() }))
}.map { it.mission.toModel() }

suspend fun BackendGateway.searchImprovementLearning(
    rawUrl: String,
    timeoutSeconds: Int,
    query: String
): Result<List<ImprovementLearningItem>> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.searchImprovementLearning(query)
}.map { res ->
    res.records.map {
        ImprovementLearningItem(
            id = it.id,
            proposalId = it.proposalId,
            recordType = it.recordType,
            title = it.title,
            summary = it.summary,
            tags = it.tags,
            confidence = it.confidence,
            createdAtMillis = it.createdAt
        )
    }
}

suspend fun BackendGateway.fetchImprovementAudit(
    rawUrl: String,
    timeoutSeconds: Int
): Result<Pair<Boolean, List<ImprovementAuditItem>>> = executeImprovementProtected(rawUrl, timeoutSeconds) { api ->
    api.getImprovementAudit()
}.map { res ->
    res.chainValid to res.events.map {
        ImprovementAuditItem(
            id = it.id,
            eventType = it.eventType,
            actor = it.actor,
            entityType = it.entityType,
            severity = it.severity,
            summary = it.summary,
            eventHash = it.eventHash,
            createdAtMillis = it.createdAt
        )
    }
}
