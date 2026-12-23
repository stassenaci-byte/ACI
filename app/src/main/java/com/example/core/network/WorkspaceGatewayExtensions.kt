package com.example.core.network

import com.example.core.model.AciTaskEventItem
import com.example.core.model.AciTaskItem
import com.example.core.model.AiProviderStatusItem
import com.example.core.model.AiRouteDecisionInfo
import com.example.core.model.AiRouteFallbackEntry
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.DiscoveredResourceItem
import com.example.core.model.DueTasksRunSummary
import com.example.core.model.IncomeOpportunityItem
import com.example.core.model.IncomeRiskAssessment
import com.example.core.model.IncomeSummaryTotals
import com.example.core.model.IntegrationCatalogItem
import com.example.core.model.WorkspaceTaskStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

private suspend inline fun <T> BackendGateway.executeWorkspaceProtected(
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
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(15)))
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

private fun AciTaskDto.toModel() = AciTaskItem(
    id = id,
    title = title,
    description = description,
    taskType = taskType,
    priority = priority,
    status = WorkspaceTaskStatus.fromWire(status),
    requiresApproval = requiresApproval,
    approvalReason = approvalReason,
    approvedBy = approvedBy,
    scheduleCron = scheduleCron,
    retryCount = retryCount,
    maxRetries = maxRetries,
    lastError = lastError,
    resultSummary = resultSummary,
    updatedAtMillis = updatedAt
)

private fun AciTaskEventDto.toModel() = AciTaskEventItem(
    id = id,
    taskId = taskId,
    eventType = eventType,
    actor = actor,
    fromStatus = fromStatus,
    toStatus = toStatus,
    detail = detail,
    createdAtMillis = createdAt
)

private fun IntegrationCatalogDto.toModel() = IntegrationCatalogItem(
    providerKey = providerKey,
    displayName = displayName,
    category = category,
    authMode = authMode,
    zeroCostTier = zeroCostTier,
    runtimeConfigured = runtimeConfigured,
    ownerApproved = ownerApproved,
    status = status,
    description = description,
    notes = notes
)

private fun IncomeOpportunityDto.toModel() = IncomeOpportunityItem(
    id = id,
    title = title,
    platform = platform,
    category = category,
    sourceUrl = sourceUrl,
    upfrontCostUsd = upfrontCostUsd,
    estimatedPayoutUsd = estimatedPayoutUsd,
    currency = currency,
    namibiaEligibility = namibiaEligibility,
    paymentMethods = paymentMethods,
    feesNotes = feesNotes,
    scamRiskLevel = scamRiskLevel,
    scamRiskFlags = scamRiskFlags,
    status = status,
    ownerApproved = ownerApproved,
    earnedAmount = earnedAmount,
    expenseAmount = expenseAmount,
    netAmount = netAmount,
    notes = notes,
    updatedAtMillis = updatedAt
)

suspend fun BackendGateway.createWorkspaceCreation(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    category: String,
    summary: String,
    artifactFormat: String? = null
): Result<CreationArtifact> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.createCreation(
        CreateCreationRequestDto(
            title = title,
            category = category,
            summary = summary,
            artifactFormat = artifactFormat?.takeIf { it.isNotBlank() },
            body = summary.takeIf { it.isNotBlank() }
        )
    )
}.map { dto ->
    val c = dto.creation
    CreationArtifact(
        id = c.id,
        title = c.title,
        category = when (c.category.lowercase()) {
            "code", "system" -> CreationCategory.Code
            "media" -> CreationCategory.Media
            else -> CreationCategory.Document
        },
        summary = c.summary,
        updatedAtMillis = c.updatedAtMillis,
        r2Key = c.r2Key ?: dto.artifact?.filename
    )
}

suspend fun BackendGateway.publishCreationToDrive(
    rawUrl: String,
    timeoutSeconds: Int,
    creationId: String,
    slotIndex: Int
): Result<Boolean> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.publishCreationToDrive(
        creationId = creationId,
        request = PublishCreationToDriveRequestDto(slotIndex = slotIndex)
    )
}.map { it.published }

suspend fun BackendGateway.fetchWorkspaceTasks(
    rawUrl: String,
    timeoutSeconds: Int,
    statusFilter: String? = null
): Result<List<AciTaskItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.listWorkspaceTasks(status = statusFilter)
}.map { resp -> resp.tasks.map { it.toModel() } }

suspend fun BackendGateway.createWorkspaceTask(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    description: String,
    taskType: String,
    requiresApproval: Boolean,
    approvalReason: String?
): Result<AciTaskItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.createWorkspaceTask(
        CreateTaskRequestDto(
            title = title,
            description = description,
            taskType = taskType,
            requiresApproval = requiresApproval,
            approvalReason = approvalReason
        )
    )
}.map { it.task.toModel() }

suspend fun BackendGateway.approveWorkspaceTask(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String,
    note: String? = null
): Result<AciTaskItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.approveWorkspaceTask(taskId, TaskActionNoteRequestDto(note = note))
}.map { it.task.toModel() }

suspend fun BackendGateway.cancelWorkspaceTask(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String,
    reason: String? = null
): Result<AciTaskItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.cancelWorkspaceTask(taskId, TaskActionNoteRequestDto(reason = reason))
}.map { it.task.toModel() }

suspend fun BackendGateway.retryWorkspaceTask(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String
): Result<AciTaskItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.retryWorkspaceTask(taskId)
}.map { it.task.toModel() }

suspend fun BackendGateway.runWorkspaceTask(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String
): Result<Pair<String, AciTaskItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.runWorkspaceTask(taskId)
}.map { resp -> resp.execution.status to resp.task.toModel() }

suspend fun BackendGateway.runDueWorkspaceTasks(
    rawUrl: String,
    timeoutSeconds: Int
): Result<DueTasksRunSummary> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.runDueWorkspaceTasks(mapOf("max_concurrency" to 3, "max_tasks" to 6))
}.map { resp ->
    val r = resp.report
    DueTasksRunSummary(
        recoveredStaleLeases = r.recoveredStaleLeases,
        selectedCount = r.selectedCount,
        completedCount = r.completedCount,
        failedCount = r.failedCount,
        retryScheduledCount = r.retryScheduledCount,
        skippedCount = r.skippedCount
    )
}

suspend fun BackendGateway.fetchWorkspaceTaskHistory(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String
): Result<List<AciTaskEventItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.getWorkspaceTaskHistory(taskId)
}.map { it.events.map { e -> e.toModel() } }

suspend fun BackendGateway.fetchIntegrationsCatalog(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<IntegrationCatalogItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.listIntegrations()
}.map { it.integrations.map { row -> row.toModel() } }

suspend fun BackendGateway.fetchDiscoveredResources(
    rawUrl: String,
    timeoutSeconds: Int,
    category: String? = null
): Result<List<DiscoveredResourceItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.discoverResources(category = category, zeroCostOnly = true)
}.map { resp ->
    resp.resources.map { r ->
        DiscoveredResourceItem(
            id = r.id,
            name = r.name,
            category = r.category,
            zeroCostTier = r.zeroCostTier,
            pricingNote = r.pricingNote,
            namibiaNotes = r.namibiaNotes,
            requiresApproval = r.requiresApproval,
            capabilities = r.capabilities,
            limitations = r.limitations
        )
    }
}

suspend fun BackendGateway.setIntegrationApproval(
    rawUrl: String,
    timeoutSeconds: Int,
    providerKey: String,
    approved: Boolean,
    disabled: Boolean = false
): Result<IntegrationCatalogItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.setIntegrationApproval(
        providerKey = providerKey,
        request = SetIntegrationApprovalRequestDto(approved = approved, disabled = disabled)
    )
}.map { it.integration.toModel() }

suspend fun BackendGateway.fetchAiProvidersStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<AiProviderStatusItem>> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.getAiConfig()
}.map { cfg ->
    cfg.providers.map { p ->
        AiProviderStatusItem(
            id = p.id,
            displayName = p.displayName,
            configured = p.configured,
            zeroCostCompatible = p.zeroCostCompatible,
            defaultModel = p.defaultModel,
            streamingSupported = p.streamingSupported,
            structuredOutputSupported = p.structuredOutputSupported,
            multimodalSupported = p.multimodalSupported,
            note = p.note
        )
    }
}

suspend fun BackendGateway.testAiRoute(
    rawUrl: String,
    timeoutSeconds: Int,
    prompt: String,
    taskType: String? = null,
    requiresMultimodal: Boolean = false
): Result<AiRouteDecisionInfo> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.routeAiTask(
        AiRouteRequestDto(
            prompt = prompt,
            taskType = taskType,
            requiresMultimodal = requiresMultimodal
        )
    )
}.map { resp ->
    val d = resp.decision
    AiRouteDecisionInfo(
        taskType = d.taskType,
        selectedProvider = d.selectedProvider,
        selectedModel = d.selectedModel,
        reason = d.reason,
        shouldQueue = d.shouldQueue,
        queuedReason = d.queuedReason,
        fallbackChain = d.fallbackChain.map { AiRouteFallbackEntry(it.providerId, it.model, it.status) }
    )
}

suspend fun BackendGateway.fetchIncomeOpportunities(
    rawUrl: String,
    timeoutSeconds: Int
): Result<Pair<List<IncomeOpportunityItem>, IncomeSummaryTotals>> =
    executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
        api.listIncomeOpportunities()
    }.map { resp ->
        resp.opportunities.map { it.toModel() } to IncomeSummaryTotals(
            count = resp.summary.count,
            totalEarned = resp.summary.totalEarned,
            totalExpenses = resp.summary.totalExpenses,
            netTotal = resp.summary.netTotal
        )
    }

suspend fun BackendGateway.createIncomeOpportunity(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    platform: String,
    upfrontCostUsd: Double,
    namibiaEligibility: String,
    paymentMethods: List<String>,
    notes: String?
): Result<IncomeOpportunityItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.createIncomeOpportunity(
        CreateIncomeOpportunityRequestDto(
            title = title,
            platform = platform,
            upfrontCostUsd = upfrontCostUsd,
            namibiaEligibility = namibiaEligibility,
            paymentMethods = paymentMethods,
            notes = notes
        )
    )
}.map { it.opportunity.toModel() }

suspend fun BackendGateway.updateIncomeOpportunity(
    rawUrl: String,
    timeoutSeconds: Int,
    id: String,
    status: String? = null,
    ownerApproved: Boolean? = null,
    earnedAmount: Double? = null,
    expenseAmount: Double? = null
): Result<IncomeOpportunityItem> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.updateIncomeOpportunity(
        opportunityId = id,
        request = UpdateIncomeOpportunityRequestDto(
            status = status,
            ownerApproved = ownerApproved,
            earnedAmount = earnedAmount,
            expenseAmount = expenseAmount
        )
    )
}.map { it.opportunity.toModel() }

suspend fun BackendGateway.deleteIncomeOpportunity(
    rawUrl: String,
    timeoutSeconds: Int,
    id: String
): Result<Boolean> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.deleteIncomeOpportunity(id)
}.map { it.deleted }

suspend fun BackendGateway.assessIncomeRisk(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    platform: String,
    upfrontCostUsd: Double,
    namibiaEligibility: String,
    paymentMethods: List<String>,
    description: String
): Result<IncomeRiskAssessment> = executeWorkspaceProtected(rawUrl, timeoutSeconds) { api ->
    api.assessIncomeOpportunity(
        AssessIncomeRequestDto(
            title = title,
            description = description,
            platform = platform,
            upfrontCostUsd = upfrontCostUsd,
            namibiaEligibility = namibiaEligibility,
            paymentMethods = paymentMethods
        )
    )
}.map { resp ->
    val a = resp.assessment
    IncomeRiskAssessment(
        scamRiskLevel = a.scamRiskLevel,
        scamRiskFlags = a.scamRiskFlags,
        zeroCostCompliant = a.zeroCostCompliant,
        recommendedAction = a.recommendedAction,
        summary = a.summary
    )
}
