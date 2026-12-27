package com.example.core.network

import com.example.core.model.MicroworkerAccountInfo
import com.example.core.model.MicroworkerSubmissionItem
import com.example.core.model.MicroworkerSummaryMetrics
import com.example.core.model.MicroworkerTaskAnalysisItem
import com.example.core.model.MicroworkerTaskWarning
import com.example.core.model.MicroworkerUsageBucket
import com.example.core.model.MicroworkerUsageDay
import com.example.core.model.MicroworkerUsageInfo
import com.example.core.model.MicroworkerWalletEntry
import com.example.core.model.MicroworkerWalletInfo
import com.example.core.model.MicroworkerWorkerAssistResult
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

@JsonClass(generateAdapter = true)
data class MicroworkerCapabilitiesDto(
    @Json(name = "api_base_url") val apiBaseUrl: String = "https://microworker.app/api/v1",
    @Json(name = "worker_web_url") val workerWebUrl: String = "https://microworker.app/",
    @Json(name = "read_only_enforced") val readOnlyEnforced: Boolean = true,
    @Json(name = "financial_operations_disabled") val financialOperationsDisabled: Boolean = true,
    @Json(name = "worker_marketplace_api_supported") val workerMarketplaceApiSupported: Boolean = false,
    @Json(name = "automated_capabilities") val automatedCapabilities: List<String> = emptyList(),
    @Json(name = "manual_worker_actions_required") val manualWorkerActionsRequired: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class MicroworkerMeResponseDto(
    val connected: Boolean = false,
    @Json(name = "read_only") val readOnly: Boolean = true,
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    val account: Map<String, Any?> = emptyMap(),
    val capabilities: MicroworkerCapabilitiesDto = MicroworkerCapabilitiesDto()
)

@JsonClass(generateAdapter = true)
data class MicroworkerWalletResponseDto(
    @Json(name = "read_only") val readOnly: Boolean = true,
    @Json(name = "financial_operations_disabled") val financialOperationsDisabled: Boolean = true,
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    val data: Map<String, Any?> = emptyMap(),
    val note: String? = null
)

@JsonClass(generateAdapter = true)
data class MicroworkerTaskWarningDto(
    val code: String = "",
    val severity: String = "low",
    val message: String = ""
)

@JsonClass(generateAdapter = true)
data class MicroworkerTaskAnalysisDto(
    @Json(name = "task_id") val taskId: String? = null,
    val title: String = "Untitled task",
    val status: String = "unknown",
    @Json(name = "reward_minor") val rewardMinor: Int? = null,
    @Json(name = "reward_usd") val rewardUsd: Double? = null,
    @Json(name = "estimated_minutes_min") val estimatedMinutesMin: Int = 1,
    @Json(name = "estimated_minutes_max") val estimatedMinutesMax: Int = 5,
    @Json(name = "effort_tier") val effortTier: String = "quick",
    @Json(name = "estimated_usd_per_hour") val estimatedUsdPerHour: Double? = null,
    val suitability: String = "review_carefully",
    @Json(name = "suitability_reason") val suitabilityReason: String = "",
    @Json(name = "step_explanation") val stepExplanation: List<String> = emptyList(),
    @Json(name = "proof_requirements") val proofRequirements: List<String> = emptyList(),
    val warnings: List<MicroworkerTaskWarningDto> = emptyList(),
    @Json(name = "is_duplicate") val isDuplicate: Boolean = false,
    @Json(name = "eligibility_note") val eligibilityNote: String = ""
)

@JsonClass(generateAdapter = true)
data class MicroworkerSummaryDto(
    @Json(name = "tasks_total") val tasksTotal: Int = 0,
    @Json(name = "tasks_open") val tasksOpen: Int = 0,
    @Json(name = "tasks_completed") val tasksCompleted: Int = 0,
    @Json(name = "slots_total") val slotsTotal: Int = 0,
    @Json(name = "slots_filled") val slotsFilled: Int = 0,
    @Json(name = "completion_rate_pct") val completionRatePct: Double? = null,
    @Json(name = "total_budget_minor") val totalBudgetMinor: Long = 0L,
    @Json(name = "total_escrow_minor") val totalEscrowMinor: Long = 0L,
    @Json(name = "avg_reward_minor") val avgRewardMinor: Int? = null,
    @Json(name = "submissions_total") val submissionsTotal: Int = 0,
    @Json(name = "submissions_approved") val submissionsApproved: Int = 0,
    @Json(name = "submissions_auto_approved") val submissionsAutoApproved: Int = 0,
    @Json(name = "submissions_pending") val submissionsPending: Int = 0,
    @Json(name = "submissions_claimed") val submissionsClaimed: Int = 0,
    @Json(name = "submissions_rejected") val submissionsRejected: Int = 0,
    @Json(name = "submissions_other") val submissionsOther: Int = 0,
    @Json(name = "approval_rate_pct") val approvalRatePct: Double? = null,
    @Json(name = "duplicate_task_count") val duplicateTaskCount: Int = 0,
    @Json(name = "flagged_task_count") val flaggedTaskCount: Int = 0,
    @Json(name = "recommended_task_count") val recommendedTaskCount: Int = 0,
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class MicroworkerTasksResponseDto(
    @Json(name = "read_only") val readOnly: Boolean = true,
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    val total: Int = 0,
    val intelligence: List<MicroworkerTaskAnalysisDto> = emptyList(),
    val summary: MicroworkerSummaryDto = MicroworkerSummaryDto()
)

@JsonClass(generateAdapter = true)
data class MicroworkerSubmissionsResponseDto(
    @Json(name = "read_only") val readOnly: Boolean = true,
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    val data: Map<String, Any?> = emptyMap(),
    val summary: MicroworkerSummaryDto = MicroworkerSummaryDto()
)

@JsonClass(generateAdapter = true)
data class MicroworkerUsageResponseDto(
    @Json(name = "read_only") val readOnly: Boolean = true,
    @Json(name = "synced_at") val syncedAt: Long = 0L,
    val data: Map<String, Any?> = emptyMap()
)

@JsonClass(generateAdapter = true)
data class MicroworkerAnalyzeTaskRequestDto(
    val title: String,
    val instructions: String,
    @Json(name = "reward_usd") val rewardUsd: Double? = null,
    @Json(name = "proof_type") val proofType: String? = null,
    @Json(name = "existing_titles") val existingTitles: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class MicroworkerAnalyzeResultDto(
    val title: String = "",
    @Json(name = "reward_usd") val rewardUsd: Double? = null,
    @Json(name = "estimated_minutes_min") val estimatedMinutesMin: Int = 1,
    @Json(name = "estimated_minutes_max") val estimatedMinutesMax: Int = 5,
    @Json(name = "effort_tier") val effortTier: String = "quick",
    @Json(name = "estimated_usd_per_hour") val estimatedUsdPerHour: Double? = null,
    val suitability: String = "review_carefully",
    @Json(name = "suitability_reason") val suitabilityReason: String = "",
    @Json(name = "explanation_summary") val explanationSummary: String = "",
    val steps: List<String> = emptyList(),
    @Json(name = "proof_requirements") val proofRequirements: List<String> = emptyList(),
    val warnings: List<MicroworkerTaskWarningDto> = emptyList(),
    @Json(name = "proof_draft_template") val proofDraftTemplate: String = "",
    @Json(name = "requires_manual_browser_action") val requiresManualBrowserAction: Boolean = true,
    @Json(name = "auto_submit_supported") val autoSubmitSupported: Boolean = false
)

@JsonClass(generateAdapter = true)
data class MicroworkerAnalyzeTaskResponseDto(
    @Json(name = "read_only") val readOnly: Boolean = true,
    val analysis: MicroworkerAnalyzeResultDto
)

data class MicroworkerMeResult(
    val connected: Boolean,
    val syncedAt: Long,
    val account: MicroworkerAccountInfo,
    val capabilities: MicroworkerCapabilitiesDto
)

data class MicroworkerWalletResult(
    val syncedAt: Long,
    val wallet: MicroworkerWalletInfo
)

data class MicroworkerTasksResult(
    val syncedAt: Long,
    val total: Int,
    val items: List<MicroworkerTaskAnalysisItem>,
    val summary: MicroworkerSummaryMetrics
)

data class MicroworkerSubmissionsResult(
    val syncedAt: Long,
    val items: List<MicroworkerSubmissionItem>,
    val summary: MicroworkerSummaryMetrics
)

data class MicroworkerUsageResult(
    val syncedAt: Long,
    val usage: MicroworkerUsageInfo
)

@Suppress("UNCHECKED_CAST")
private fun Any?.asStringKeyMap(): Map<String, Any?> =
    (this as? Map<*, *>)?.entries?.associate { (k, v) -> k.toString() to v } ?: emptyMap()

private fun Any?.asLongOrNull(): Long? = when (this) {
    is Number -> this.toLong()
    is String -> this.toLongOrNull()
    else -> null
}

private fun Any?.asIntOrNull(): Int? = when (this) {
    is Number -> this.toInt()
    is String -> this.toIntOrNull()
    else -> null
}

private fun MicroworkerSummaryDto.toModel(): MicroworkerSummaryMetrics = MicroworkerSummaryMetrics(
    tasksTotal = tasksTotal,
    tasksOpen = tasksOpen,
    tasksCompleted = tasksCompleted,
    slotsTotal = slotsTotal,
    slotsFilled = slotsFilled,
    completionRatePct = completionRatePct,
    totalBudgetMinor = totalBudgetMinor,
    totalEscrowMinor = totalEscrowMinor,
    avgRewardMinor = avgRewardMinor,
    submissionsTotal = submissionsTotal,
    submissionsApproved = submissionsApproved,
    submissionsAutoApproved = submissionsAutoApproved,
    submissionsPending = submissionsPending,
    submissionsClaimed = submissionsClaimed,
    submissionsRejected = submissionsRejected,
    submissionsOther = submissionsOther,
    approvalRatePct = approvalRatePct,
    duplicateTaskCount = duplicateTaskCount,
    flaggedTaskCount = flaggedTaskCount,
    recommendedTaskCount = recommendedTaskCount,
    note = note
)

private fun Map<String, Any?>.toUsageBucket(): MicroworkerUsageBucket = MicroworkerUsageBucket(
    calls = this["calls"].asIntOrNull() ?: 0,
    writes = this["writes"].asIntOrNull() ?: 0,
    errors = this["errors"].asIntOrNull() ?: 0
)

private suspend inline fun <T> BackendGateway.executeMicroworkerProtected(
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

suspend fun BackendGateway.fetchMicroworkerMe(
    rawUrl: String,
    timeoutSeconds: Int
): Result<MicroworkerMeResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.getMicroworkerMe()
}.map { res ->
    val userMap = res.account["user"].asStringKeyMap()
    val keyMap = res.account["key"].asStringKeyMap()
    val limitsMap = res.account["limits"].asStringKeyMap()
    val scopes = (keyMap["scopes"] as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
    MicroworkerMeResult(
        connected = res.connected,
        syncedAt = res.syncedAt,
        account = MicroworkerAccountInfo(
            userId = userMap["id"]?.toString(),
            email = userMap["email"]?.toString(),
            displayName = userMap["display_name"]?.toString(),
            verifiedEmployer = userMap["verified_employer"] as? Boolean ?: false,
            keyName = keyMap["name"]?.toString(),
            keyPrefix = keyMap["prefix"]?.toString(),
            keyScopes = scopes,
            rpmLimit = limitsMap["rpm"].asIntOrNull(),
            moneyRpmLimit = limitsMap["money_rpm"].asIntOrNull(),
            writesPerHourLimit = limitsMap["write_per_hour"].asIntOrNull()
        ),
        capabilities = res.capabilities
    )
}

suspend fun BackendGateway.fetchMicroworkerWallet(
    rawUrl: String,
    timeoutSeconds: Int
): Result<MicroworkerWalletResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.getMicroworkerWallet()
}.map { res ->
    val walletMap = res.data["wallet"].asStringKeyMap()
    val entriesRaw = (res.data["entries"] as? List<*>).orEmpty()
    val entries = entriesRaw.mapIndexedNotNull { index, raw ->
        val m = raw.asStringKeyMap()
        if (m.isEmpty()) return@mapIndexedNotNull null
        MicroworkerWalletEntry(
            id = m["id"]?.toString() ?: "entry-$index",
            type = m["type"]?.toString() ?: m["kind"]?.toString() ?: "ledger",
            amountMinor = m["amount_minor"].asLongOrNull(),
            note = m["note"]?.toString() ?: m["description"]?.toString(),
            createdAt = m["created_at"]?.toString()
        )
    }
    MicroworkerWalletResult(
        syncedAt = res.syncedAt,
        wallet = MicroworkerWalletInfo(
            availableMinor = walletMap["available_minor"].asLongOrNull(),
            escrowedMinor = walletMap["escrowed_minor"].asLongOrNull(),
            entries = entries
        )
    )
}

suspend fun BackendGateway.fetchMicroworkerTasks(
    rawUrl: String,
    timeoutSeconds: Int,
    status: String? = null,
    page: Int = 1,
    pageSize: Int = 25
): Result<MicroworkerTasksResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.getMicroworkerTasks(status = status, page = page, pageSize = pageSize)
}.map { res ->
    MicroworkerTasksResult(
        syncedAt = res.syncedAt,
        total = res.total,
        items = res.intelligence.map { t ->
            MicroworkerTaskAnalysisItem(
                taskId = t.taskId,
                title = t.title,
                status = t.status,
                rewardMinor = t.rewardMinor,
                rewardUsd = t.rewardUsd,
                estimatedMinutesMin = t.estimatedMinutesMin,
                estimatedMinutesMax = t.estimatedMinutesMax,
                effortTier = t.effortTier,
                estimatedUsdPerHour = t.estimatedUsdPerHour,
                suitability = t.suitability,
                suitabilityReason = t.suitabilityReason,
                stepExplanation = t.stepExplanation,
                proofRequirements = t.proofRequirements,
                warnings = t.warnings.map { MicroworkerTaskWarning(it.code, it.severity, it.message) },
                isDuplicate = t.isDuplicate,
                eligibilityNote = t.eligibilityNote
            )
        },
        summary = res.summary.toModel()
    )
}

suspend fun BackendGateway.fetchMicroworkerSubmissions(
    rawUrl: String,
    timeoutSeconds: Int,
    status: String? = null,
    limit: Int = 50
): Result<MicroworkerSubmissionsResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.getMicroworkerSubmissions(status = status, limit = limit)
}.map { res ->
    val rowsRaw = (res.data["rows"] as? List<*>) ?: (res.data["submissions"] as? List<*>) ?: emptyList<Any>()
    val items = rowsRaw.mapIndexedNotNull { idx, raw ->
        val m = raw.asStringKeyMap()
        if (m.isEmpty()) return@mapIndexedNotNull null
        MicroworkerSubmissionItem(
            id = m["id"]?.toString() ?: "sub-$idx",
            taskId = m["task_id"]?.toString(),
            status = m["status"]?.toString() ?: "unknown",
            workerName = m["worker_name"]?.toString(),
            proofTextPreview = m["proof_text"]?.toString()?.take(180),
            updatedAt = m["updated_at"]?.toString()
        )
    }
    MicroworkerSubmissionsResult(
        syncedAt = res.syncedAt,
        items = items,
        summary = res.summary.toModel()
    )
}

suspend fun BackendGateway.fetchMicroworkerUsage(
    rawUrl: String,
    timeoutSeconds: Int
): Result<MicroworkerUsageResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.getMicroworkerUsage()
}.map { res ->
    val keyMap = res.data["key"].asStringKeyMap()
    val usageMap = keyMap["usage"].asStringKeyMap()
    val daysRaw = (usageMap["days"] as? List<*>).orEmpty()
    val recentDays = daysRaw.mapNotNull { raw ->
        val m = raw.asStringKeyMap()
        val day = m["day"]?.toString() ?: return@mapNotNull null
        MicroworkerUsageDay(
            day = day,
            calls = m["calls"].asIntOrNull() ?: 0,
            writes = m["writes"].asIntOrNull() ?: 0,
            errors = m["errors"].asIntOrNull() ?: 0
        )
    }
    MicroworkerUsageResult(
        syncedAt = res.syncedAt,
        usage = MicroworkerUsageInfo(
            keyName = keyMap["name"]?.toString(),
            keyPrefix = keyMap["prefix"]?.toString(),
            today = usageMap["today"].asStringKeyMap().toUsageBucket(),
            last7Days = usageMap["last_7_days"].asStringKeyMap().toUsageBucket(),
            last30Days = usageMap["last_30_days"].asStringKeyMap().toUsageBucket(),
            writesThisHour = usageMap["writes_this_hour"].asIntOrNull() ?: 0,
            writeLimitPerHour = usageMap["write_limit_per_hour"].asIntOrNull(),
            recentDays = recentDays
        )
    )
}

suspend fun BackendGateway.analyzeMicroworkerTask(
    rawUrl: String,
    timeoutSeconds: Int,
    title: String,
    instructions: String,
    rewardUsd: Double?,
    proofType: String,
    existingTitles: List<String> = emptyList()
): Result<MicroworkerWorkerAssistResult> = executeMicroworkerProtected(rawUrl, timeoutSeconds) { api ->
    api.analyzeMicroworkerTask(
        MicroworkerAnalyzeTaskRequestDto(
            title = title,
            instructions = instructions,
            rewardUsd = rewardUsd,
            proofType = proofType,
            existingTitles = existingTitles
        )
    )
}.map { res ->
    val a = res.analysis
    MicroworkerWorkerAssistResult(
        title = a.title,
        rewardUsd = a.rewardUsd,
        estimatedMinutesMin = a.estimatedMinutesMin,
        estimatedMinutesMax = a.estimatedMinutesMax,
        effortTier = a.effortTier,
        estimatedUsdPerHour = a.estimatedUsdPerHour,
        suitability = a.suitability,
        suitabilityReason = a.suitabilityReason,
        explanationSummary = a.explanationSummary,
        steps = a.steps,
        proofRequirements = a.proofRequirements,
        warnings = a.warnings.map { MicroworkerTaskWarning(it.code, it.severity, it.message) },
        proofDraftTemplate = a.proofDraftTemplate,
        requiresManualBrowserAction = a.requiresManualBrowserAction,
        autoSubmitSupported = a.autoSubmitSupported
    )
}
