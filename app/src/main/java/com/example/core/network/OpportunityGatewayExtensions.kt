package com.example.core.network

import com.example.core.model.DiscoveredOpportunity
import com.example.core.model.EarningsDashboardData
import com.example.core.model.OpportunityAlertItem
import com.example.core.model.OpportunityDetailData
import com.example.core.model.OpportunityEvidenceItem
import com.example.core.model.OpportunityGuide
import com.example.core.model.OpportunityHistoryItem
import com.example.core.model.OpportunityMonitorRun
import com.example.core.model.OpportunityMonitorSettings
import com.example.core.model.OpportunityPlatformItem
import com.example.core.model.PlatformPerformanceItem
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

@JsonClass(generateAdapter = true)
data class OpportunityPlatformDto(
    @Json(name = "platform_key") val platformKey: String = "",
    @Json(name = "display_name") val displayName: String = "",
    @Json(name = "website_url") val websiteUrl: String = "",
    @Json(name = "access_mode") val accessMode: String = "manual_import_only",
    @Json(name = "api_available") val apiAvailable: Boolean = false,
    @Json(name = "worker_listing_api_supported") val workerListingApiSupported: Boolean = false,
    val enabled: Boolean = true,
    @Json(name = "zero_cost_compliant") val zeroCostCompliant: Boolean = true,
    @Json(name = "namibia_access_note") val namibiaAccessNote: String = "",
    @Json(name = "payment_methods") val paymentMethods: List<String> = emptyList(),
    @Json(name = "min_withdrawal_note") val minWithdrawalNote: String = "",
    @Json(name = "automation_restrictions") val automationRestrictions: String = "",
    val capabilities: List<String> = emptyList(),
    val limitations: List<String> = emptyList(),
    @Json(name = "last_checked_at") val lastCheckedAt: Long? = null,
    @Json(name = "last_success_at") val lastSuccessAt: Long? = null,
    @Json(name = "last_error") val lastError: String? = null
)

@JsonClass(generateAdapter = true)
data class OpportunityPlatformsResponseDto(
    val platforms: List<OpportunityPlatformDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class DiscoveredOpportunityDto(
    val id: String = "",
    @Json(name = "platform_key") val platformKey: String = "",
    val title: String = "",
    val description: String = "",
    val category: String = "general",
    val difficulty: String = "medium",
    @Json(name = "reward_usd") val rewardUsd: Double? = null,
    @Json(name = "reward_raw_text") val rewardRawText: String? = null,
    @Json(name = "est_minutes_min") val estMinutesMin: Int? = null,
    @Json(name = "est_minutes_max") val estMinutesMax: Int? = null,
    @Json(name = "est_hourly_usd") val estHourlyUsd: Double? = null,
    @Json(name = "is_reward_estimated") val isRewardEstimated: Boolean = false,
    @Json(name = "is_time_estimated") val isTimeEstimated: Boolean = true,
    @Json(name = "region_scope") val regionScope: String = "unknown",
    val countries: List<String> = emptyList(),
    @Json(name = "namibia_eligibility") val namibiaEligibility: String = "unverified",
    @Json(name = "positions_available") val positionsAvailable: Int? = null,
    @Json(name = "availability_status") val availabilityStatus: String = "available",
    @Json(name = "source_url") val sourceUrl: String? = null,
    @Json(name = "proof_type") val proofType: String = "manual",
    @Json(name = "evidence_requirements") val evidenceRequirements: List<String> = emptyList(),
    @Json(name = "rejection_risk") val rejectionRisk: String = "medium",
    @Json(name = "risk_flags") val riskFlags: List<String> = emptyList(),
    @Json(name = "rank_score") val rankScore: Double = 0.0,
    @Json(name = "rank_reasons") val rankReasons: List<String> = emptyList(),
    @Json(name = "is_duplicate") val isDuplicate: Boolean = false,
    @Json(name = "workflow_state") val workflowState: String = "discovered",
    @Json(name = "time_spent_minutes") val timeSpentMinutes: Int = 0,
    @Json(name = "confirmed_earning_usd") val confirmedEarningUsd: Double = 0.0,
    @Json(name = "pending_reward_usd") val pendingRewardUsd: Double = 0.0,
    @Json(name = "owner_notes") val ownerNotes: String? = null,
    @Json(name = "first_seen_at") val firstSeenAt: Long = 0L,
    @Json(name = "last_seen_at") val lastSeenAt: Long = 0L,
    @Json(name = "expires_at") val expiresAt: Long? = null
)

@JsonClass(generateAdapter = true)
data class OpportunityListResponseDto(
    val opportunities: List<DiscoveredOpportunityDto> = emptyList(),
    val count: Int = 0
)

@JsonClass(generateAdapter = true)
data class ImageReqShortDto(
    @Json(name = "existing_image_policy") val existingImagePolicy: String = "not_required",
    val explanation: String = ""
)

@JsonClass(generateAdapter = true)
data class OpportunityGuideDto(
    val summary: String = "",
    val category: String = "general",
    val difficulty: String = "medium",
    @Json(name = "est_minutes_min") val estMinutesMin: Int = 5,
    @Json(name = "est_minutes_max") val estMinutesMax: Int = 15,
    @Json(name = "is_time_estimated") val isTimeEstimated: Boolean = true,
    val steps: List<String> = emptyList(),
    @Json(name = "required_websites_or_tools") val requiredWebsitesOrTools: List<String> = emptyList(),
    @Json(name = "required_evidence") val requiredEvidence: List<String> = emptyList(),
    @Json(name = "automatable_steps") val automatableSteps: List<String> = emptyList(),
    @Json(name = "manual_only_steps") val manualOnlySteps: List<String> = emptyList(),
    @Json(name = "risk_flags") val riskFlags: List<String> = emptyList(),
    @Json(name = "image_requirement") val imageRequirement: ImageReqShortDto = ImageReqShortDto(),
    @Json(name = "proof_template") val proofTemplate: String = "",
    @Json(name = "auto_submit_supported") val autoSubmitSupported: Boolean = false,
    val disclaimer: String = ""
)

@JsonClass(generateAdapter = true)
data class OpportunityHistoryDto(
    val id: String = "",
    @Json(name = "event_type") val eventType: String = "",
    val summary: String = "",
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class OpportunityEvidenceDto(
    val id: String = "",
    @Json(name = "evidence_kind") val evidenceKind: String = "note",
    val label: String = "",
    @Json(name = "reference_value") val referenceValue: String? = null,
    @Json(name = "source_attribution") val sourceAttribution: String? = null,
    @Json(name = "owner_verified") val ownerVerified: Boolean = false,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class OpportunityDetailResponseDto(
    val opportunity: DiscoveredOpportunityDto,
    @Json(name = "completion_guide") val completionGuide: OpportunityGuideDto = OpportunityGuideDto(),
    val history: List<OpportunityHistoryDto> = emptyList(),
    val evidence: List<OpportunityEvidenceDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class OpportunityMonitorSettingsDto(
    val enabled: Boolean = true,
    @Json(name = "interval_minutes") val intervalMinutes: Int = 60,
    @Json(name = "min_reward_usd") val minRewardUsd: Double = 0.0,
    @Json(name = "min_hourly_usd") val minHourlyUsd: Double = 0.5,
    @Json(name = "notify_namibia_only") val notifyNamibiaOnly: Boolean = false,
    @Json(name = "notify_min_reward_usd") val notifyMinRewardUsd: Double = 1.0,
    @Json(name = "notify_high_paying") val notifyHighPaying: Boolean = true,
    @Json(name = "notify_expiring_saved") val notifyExpiringSaved: Boolean = true,
    @Json(name = "last_run_at") val lastRunAt: Long? = null,
    @Json(name = "next_run_at") val nextRunAt: Long? = null,
    @Json(name = "last_success_at") val lastSuccessAt: Long? = null,
    @Json(name = "last_error") val lastError: String? = null,
    @Json(name = "consecutive_failures") val consecutiveFailures: Int = 0,
    @Json(name = "last_sources_checked") val lastSourcesChecked: Int = 0,
    @Json(name = "last_discovered_count") val lastDiscoveredCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class OpportunityMonitorRunDto(
    val id: String = "",
    @Json(name = "trigger_source") val triggerSource: String = "manual",
    val status: String = "ok",
    @Json(name = "sources_checked") val sourcesChecked: Int = 0,
    @Json(name = "fetched_count") val fetchedCount: Int = 0,
    @Json(name = "new_count") val newCount: Int = 0,
    @Json(name = "updated_count") val updatedCount: Int = 0,
    @Json(name = "expired_count") val expiredCount: Int = 0,
    @Json(name = "alerts_created") val alertsCreated: Int = 0,
    @Json(name = "error_summary") val errorSummary: String? = null,
    @Json(name = "started_at") val startedAt: Long = 0L,
    @Json(name = "finished_at") val finishedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class MonitorStatusResponseDto(
    val settings: OpportunityMonitorSettingsDto = OpportunityMonitorSettingsDto(),
    @Json(name = "recent_runs") val recentRuns: List<OpportunityMonitorRunDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class MonitorRunCycleResponseDto(
    val run: OpportunityMonitorRunCycleDto = OpportunityMonitorRunCycleDto()
)

@JsonClass(generateAdapter = true)
data class OpportunityMonitorRunCycleDto(
    val skipped: Boolean = false,
    val status: String = "ok",
    @Json(name = "sources_checked") val sourcesChecked: Int = 0,
    @Json(name = "fetched_count") val fetchedCount: Int = 0,
    @Json(name = "new_count") val newCount: Int = 0,
    @Json(name = "updated_count") val updatedCount: Int = 0,
    @Json(name = "alerts_created") val alertsCreated: Int = 0,
    val errors: List<String> = emptyList()
)

@JsonClass(generateAdapter = true)
data class OpportunityAlertDto(
    val id: String = "",
    @Json(name = "opportunity_id") val opportunityId: String? = null,
    @Json(name = "dedupe_key") val dedupeKey: String = "",
    @Json(name = "alert_type") val alertType: String = "",
    val title: String = "",
    val body: String = "",
    val severity: String = "info",
    @Json(name = "is_read") val isRead: Boolean = false,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class OpportunityAlertsResponseDto(
    val notifications: List<OpportunityAlertDto> = emptyList(),
    @Json(name = "unread_count") val unreadCount: Int = 0
)

@JsonClass(generateAdapter = true)
data class PlatformPerformanceDto(
    @Json(name = "platform_key") val platformKey: String = "",
    @Json(name = "display_name") val displayName: String = "",
    @Json(name = "total_listed") val totalListed: Int = 0,
    @Json(name = "available_count") val availableCount: Int = 0,
    @Json(name = "approved_count") val approvedCount: Int = 0,
    @Json(name = "rejected_count") val rejectedCount: Int = 0,
    @Json(name = "confirmed_earnings_usd") val confirmedEarningsUsd: Double = 0.0,
    @Json(name = "pending_rewards_usd") val pendingRewardsUsd: Double = 0.0,
    @Json(name = "time_spent_minutes") val timeSpentMinutes: Int = 0
)

@JsonClass(generateAdapter = true)
data class EarningsDashboardDto(
    @Json(name = "total_available") val totalAvailable: Int = 0,
    @Json(name = "new_last_24h") val newLast24h: Int = 0,
    @Json(name = "highest_paying_usd") val highestPayingUsd: Double? = null,
    @Json(name = "international_count") val internationalCount: Int = 0,
    @Json(name = "namibia_eligible_count") val namibiaEligibleCount: Int = 0,
    @Json(name = "saved_count") val savedCount: Int = 0,
    @Json(name = "in_progress_count") val inProgressCount: Int = 0,
    @Json(name = "submitted_pending_count") val submittedPendingCount: Int = 0,
    @Json(name = "approved_count") val approvedCount: Int = 0,
    @Json(name = "rejected_count") val rejectedCount: Int = 0,
    @Json(name = "expired_count") val expiredCount: Int = 0,
    @Json(name = "confirmed_earnings_usd") val confirmedEarningsUsd: Double = 0.0,
    @Json(name = "pending_rewards_usd") val pendingRewardsUsd: Double = 0.0,
    @Json(name = "estimated_pipeline_rewards_usd") val estimatedPipelineRewardsUsd: Double = 0.0,
    @Json(name = "total_time_spent_minutes") val totalTimeSpentMinutes: Int = 0,
    @Json(name = "realized_usd_per_hour") val realizedUsdPerHour: Double? = null,
    @Json(name = "unread_alerts_count") val unreadAlertsCount: Int = 0,
    @Json(name = "platform_performance") val platformPerformance: List<PlatformPerformanceDto> = emptyList(),
    @Json(name = "currency_note") val currencyNote: String = ""
)

@JsonClass(generateAdapter = true)
data class OpportunityDashboardResponseDto(
    val dashboard: EarningsDashboardDto = EarningsDashboardDto(),
    val monitor: OpportunityMonitorSettingsDto = OpportunityMonitorSettingsDto()
)

@JsonClass(generateAdapter = true)
data class ImportOpportunityRequestDto(
    @Json(name = "platform_key") val platformKey: String = "manual",
    val title: String,
    val description: String = "",
    @Json(name = "reward_usd") val rewardUsd: Double? = null,
    @Json(name = "region_text") val regionText: String? = null,
    @Json(name = "source_url") val sourceUrl: String? = null,
    @Json(name = "proof_type") val proofType: String = "manual",
    @Json(name = "save_immediately") val saveImmediately: Boolean = true
)

@JsonClass(generateAdapter = true)
data class UpdateOpportunityRequestDto(
    @Json(name = "workflow_state") val workflowState: String? = null,
    @Json(name = "time_spent_minutes") val timeSpentMinutes: Int? = null,
    @Json(name = "confirmed_earning_usd") val confirmedEarningUsd: Double? = null,
    @Json(name = "pending_reward_usd") val pendingRewardUsd: Double? = null,
    @Json(name = "owner_notes") val ownerNotes: String? = null,
    @Json(name = "namibia_eligibility") val namibiaEligibility: String? = null
)

@JsonClass(generateAdapter = true)
data class UpdateOpportunityResponseDto(
    val opportunity: DiscoveredOpportunityDto
)

@JsonClass(generateAdapter = true)
data class UpdateMonitorSettingsRequestDto(
    val enabled: Boolean? = null,
    @Json(name = "interval_minutes") val intervalMinutes: Int? = null,
    @Json(name = "min_reward_usd") val minRewardUsd: Double? = null,
    @Json(name = "notify_namibia_only") val notifyNamibiaOnly: Boolean? = null,
    @Json(name = "notify_min_reward_usd") val notifyMinRewardUsd: Double? = null
)

@JsonClass(generateAdapter = true)
data class UpdatePlatformRequestDto(
    val enabled: Boolean
)

@JsonClass(generateAdapter = true)
data class AddEvidenceRequestDto(
    @Json(name = "evidence_kind") val evidenceKind: String,
    val label: String,
    @Json(name = "reference_value") val referenceValue: String? = null,
    @Json(name = "owner_verified") val ownerVerified: Boolean = false
)

@JsonClass(generateAdapter = true)
data class SimpleAckResponseDto(
    val read: Boolean = false,
    @Json(name = "marked_read") val markedRead: Int = 0
)

private fun DiscoveredOpportunityDto.toModel() = DiscoveredOpportunity(
    id = id, platformKey = platformKey, title = title, description = description,
    category = category, difficulty = difficulty, rewardUsd = rewardUsd,
    rewardRawText = rewardRawText, estMinutesMin = estMinutesMin, estMinutesMax = estMinutesMax,
    estHourlyUsd = estHourlyUsd, isRewardEstimated = isRewardEstimated, isTimeEstimated = isTimeEstimated,
    regionScope = regionScope, countries = countries, namibiaEligibility = namibiaEligibility,
    positionsAvailable = positionsAvailable, availabilityStatus = availabilityStatus,
    sourceUrl = sourceUrl, proofType = proofType, evidenceRequirements = evidenceRequirements,
    rejectionRisk = rejectionRisk, riskFlags = riskFlags, rankScore = rankScore,
    rankReasons = rankReasons, isDuplicate = isDuplicate, workflowState = workflowState,
    timeSpentMinutes = timeSpentMinutes, confirmedEarningUsd = confirmedEarningUsd,
    pendingRewardUsd = pendingRewardUsd, ownerNotes = ownerNotes, firstSeenAt = firstSeenAt,
    lastSeenAt = lastSeenAt, expiresAt = expiresAt
)

private fun OpportunityMonitorSettingsDto.toModel() = OpportunityMonitorSettings(
    enabled = enabled, intervalMinutes = intervalMinutes, minRewardUsd = minRewardUsd,
    minHourlyUsd = minHourlyUsd, notifyNamibiaOnly = notifyNamibiaOnly,
    notifyMinRewardUsd = notifyMinRewardUsd, notifyHighPaying = notifyHighPaying,
    notifyExpiringSaved = notifyExpiringSaved, lastRunAt = lastRunAt, nextRunAt = nextRunAt,
    lastSuccessAt = lastSuccessAt, lastError = lastError, consecutiveFailures = consecutiveFailures,
    lastSourcesChecked = lastSourcesChecked, lastDiscoveredCount = lastDiscoveredCount
)

private fun OpportunityGuideDto.toModel() = OpportunityGuide(
    summary = summary, category = category, difficulty = difficulty,
    estMinutesMin = estMinutesMin, estMinutesMax = estMinutesMax, isTimeEstimated = isTimeEstimated,
    steps = steps, requiredWebsitesOrTools = requiredWebsitesOrTools,
    requiredEvidence = requiredEvidence, automatableSteps = automatableSteps,
    manualOnlySteps = manualOnlySteps, riskFlags = riskFlags,
    existingImagePolicy = imageRequirement.existingImagePolicy,
    imagePolicyExplanation = imageRequirement.explanation,
    proofTemplate = proofTemplate, autoSubmitSupported = autoSubmitSupported,
    disclaimer = disclaimer
)

private suspend fun <T> BackendGateway.execOpp(
    rawUrl: String,
    timeoutSeconds: Int,
    call: suspend (AciBackendApi) -> Response<T>
): Result<T> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalArgumentException("Invalid Worker URL.")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val resp = call(createApi(validation.getOrThrow(), timeoutSeconds))
        val body = resp.body()
        if (resp.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(resp))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (e: Exception) {
        Result.failure(e)
    }
}

suspend fun BackendGateway.fetchOpportunityDashboard(
    rawUrl: String,
    timeoutSeconds: Int
): Result<Pair<EarningsDashboardData, OpportunityMonitorSettings>> =
    execOpp(rawUrl, timeoutSeconds) { it.getOpportunityDashboard() }.map { dto ->
        val d = dto.dashboard
        val model = EarningsDashboardData(
            totalAvailable = d.totalAvailable, newLast24h = d.newLast24h,
            highestPayingUsd = d.highestPayingUsd, internationalCount = d.internationalCount,
            namibiaEligibleCount = d.namibiaEligibleCount, savedCount = d.savedCount,
            inProgressCount = d.inProgressCount, submittedPendingCount = d.submittedPendingCount,
            approvedCount = d.approvedCount, rejectedCount = d.rejectedCount, expiredCount = d.expiredCount,
            confirmedEarningsUsd = d.confirmedEarningsUsd, pendingRewardsUsd = d.pendingRewardsUsd,
            estimatedPipelineRewardsUsd = d.estimatedPipelineRewardsUsd,
            totalTimeSpentMinutes = d.totalTimeSpentMinutes, realizedUsdPerHour = d.realizedUsdPerHour,
            unreadAlertsCount = d.unreadAlertsCount,
            platformPerformance = d.platformPerformance.map { p ->
                PlatformPerformanceItem(
                    p.platformKey, p.displayName, p.totalListed, p.availableCount,
                    p.approvedCount, p.rejectedCount, p.confirmedEarningsUsd, p.pendingRewardsUsd, p.timeSpentMinutes
                )
            },
            currencyNote = d.currencyNote
        )
        model to dto.monitor.toModel()
    }

suspend fun BackendGateway.fetchDiscoveredOpportunities(
    rawUrl: String,
    timeoutSeconds: Int,
    eligibility: String? = null,
    state: String? = null,
    sort: String = "rank",
    query: String? = null
): Result<List<DiscoveredOpportunity>> =
    execOpp(rawUrl, timeoutSeconds) {
        it.listDiscoveredOpportunities(eligibility = eligibility, state = state, sort = sort, query = query)
    }.map { dto -> dto.opportunities.map { it.toModel() } }

suspend fun BackendGateway.fetchOpportunityPlatforms(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<OpportunityPlatformItem>> =
    execOpp(rawUrl, timeoutSeconds) { it.listOpportunityPlatforms() }.map { dto ->
        dto.platforms.map { p ->
            OpportunityPlatformItem(
                p.platformKey, p.displayName, p.websiteUrl, p.accessMode, p.apiAvailable,
                p.workerListingApiSupported, p.enabled, p.zeroCostCompliant, p.namibiaAccessNote,
                p.paymentMethods, p.minWithdrawalNote, p.automationRestrictions, p.capabilities,
                p.limitations, p.lastCheckedAt, p.lastSuccessAt, p.lastError
            )
        }
    }

suspend fun BackendGateway.fetchOpportunityMonitorStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<Pair<OpportunityMonitorSettings, List<OpportunityMonitorRun>>> =
    execOpp(rawUrl, timeoutSeconds) { it.getOpportunityMonitorStatus() }.map { dto ->
        dto.settings.toModel() to dto.recentRuns.map { r ->
            OpportunityMonitorRun(
                r.id, r.triggerSource, r.status, r.sourcesChecked, r.fetchedCount, r.newCount,
                r.updatedCount, r.expiredCount, r.alertsCreated, r.errorSummary, r.startedAt, r.finishedAt
            )
        }
    }

suspend fun BackendGateway.runOpportunityMonitorNow(
    rawUrl: String,
    timeoutSeconds: Int
): Result<OpportunityMonitorRunCycleDto> =
    execOpp(rawUrl, timeoutSeconds) { it.runOpportunityMonitorNow() }.map { it.run }

suspend fun BackendGateway.updateOpportunityMonitorSettings(
    rawUrl: String,
    timeoutSeconds: Int,
    request: UpdateMonitorSettingsRequestDto
): Result<Unit> = execOpp(rawUrl, timeoutSeconds) { it.updateOpportunityMonitorSettings(request) }.map { }

suspend fun BackendGateway.toggleOpportunityPlatform(
    rawUrl: String,
    timeoutSeconds: Int,
    platformKey: String,
    enabled: Boolean
): Result<Unit> = execOpp(rawUrl, timeoutSeconds) {
    it.updateOpportunityPlatform(platformKey, UpdatePlatformRequestDto(enabled = enabled))
}.map { }

suspend fun BackendGateway.fetchOpportunityDetail(
    rawUrl: String,
    timeoutSeconds: Int,
    id: String
): Result<OpportunityDetailData> =
    execOpp(rawUrl, timeoutSeconds) { it.getOpportunityDetail(id) }.map { dto ->
        OpportunityDetailData(
            opportunity = dto.opportunity.toModel(),
            guide = dto.completionGuide.toModel(),
            history = dto.history.map { OpportunityHistoryItem(it.id, it.eventType, it.summary, it.createdAt) },
            evidence = dto.evidence.map {
                OpportunityEvidenceItem(it.id, it.evidenceKind, it.label, it.referenceValue, it.sourceAttribution, it.ownerVerified, it.createdAt)
            }
        )
    }

suspend fun BackendGateway.importOpportunityListing(
    rawUrl: String,
    timeoutSeconds: Int,
    request: ImportOpportunityRequestDto
): Result<OpportunityDetailData> =
    execOpp(rawUrl, timeoutSeconds) { it.importOpportunity(request) }.map { dto ->
        OpportunityDetailData(
            opportunity = dto.opportunity.toModel(),
            guide = dto.completionGuide.toModel(),
            history = emptyList(),
            evidence = emptyList()
        )
    }

suspend fun BackendGateway.updateOpportunityItem(
    rawUrl: String,
    timeoutSeconds: Int,
    id: String,
    request: UpdateOpportunityRequestDto
): Result<DiscoveredOpportunity> =
    execOpp(rawUrl, timeoutSeconds) { it.updateOpportunity(id, request) }.map { it.opportunity.toModel() }

suspend fun BackendGateway.addOpportunityEvidence(
    rawUrl: String,
    timeoutSeconds: Int,
    id: String,
    request: AddEvidenceRequestDto
): Result<Unit> = execOpp(rawUrl, timeoutSeconds) { it.addOpportunityEvidence(id, request) }.map { }

suspend fun BackendGateway.fetchOpportunityAlerts(
    rawUrl: String,
    timeoutSeconds: Int
): Result<List<OpportunityAlertItem>> =
    execOpp(rawUrl, timeoutSeconds) { it.listOpportunityNotifications() }.map { dto ->
        dto.notifications.map {
            OpportunityAlertItem(it.id, it.opportunityId, it.dedupeKey, it.alertType, it.title, it.body, it.severity, it.isRead, it.createdAt)
        }
    }

suspend fun BackendGateway.markAllOpportunityAlertsRead(
    rawUrl: String,
    timeoutSeconds: Int
): Result<Int> = execOpp(rawUrl, timeoutSeconds) { it.markAllOpportunityNotificationsRead() }.map { it.markedRead }
