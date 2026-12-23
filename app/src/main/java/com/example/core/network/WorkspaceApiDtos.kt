package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class AiProviderDescriptorDto(
    val id: String,
    @Json(name = "display_name") val displayName: String,
    val configured: Boolean = false,
    @Json(name = "zero_cost_compatible") val zeroCostCompatible: Boolean = true,
    @Json(name = "default_model") val defaultModel: String? = null,
    @Json(name = "allowed_models") val allowedModels: List<String> = emptyList(),
    @Json(name = "streaming_supported") val streamingSupported: Boolean = false,
    @Json(name = "structured_output_supported") val structuredOutputSupported: Boolean = false,
    @Json(name = "multimodal_supported") val multimodalSupported: Boolean = false,
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class AiRouteRequestDto(
    val prompt: String? = null,
    @Json(name = "task_type") val taskType: String? = null,
    @Json(name = "requires_multimodal") val requiresMultimodal: Boolean = false,
    @Json(name = "requires_json") val requiresJson: Boolean = false,
    @Json(name = "prefer_low_cost") val preferLowCost: Boolean = true,
    @Json(name = "preferred_provider") val preferredProvider: String? = null
)

@JsonClass(generateAdapter = true)
data class AiRouteFallbackDto(
    @Json(name = "provider_id") val providerId: String,
    val model: String? = null,
    val status: String = ""
)

@JsonClass(generateAdapter = true)
data class AiRouteDecisionDto(
    @Json(name = "task_type") val taskType: String = "fast_qa",
    @Json(name = "selected_provider") val selectedProvider: String? = null,
    @Json(name = "selected_model") val selectedModel: String? = null,
    val reason: String = "",
    @Json(name = "fallback_chain") val fallbackChain: List<AiRouteFallbackDto> = emptyList(),
    @Json(name = "should_queue") val shouldQueue: Boolean = false,
    @Json(name = "queued_reason") val queuedReason: String? = null
)

@JsonClass(generateAdapter = true)
data class AiRouteResponseDto(
    val decision: AiRouteDecisionDto
)

@JsonClass(generateAdapter = true)
data class CreateCreationRequestDto(
    val title: String,
    val category: String = "document",
    val summary: String = ""
)

@JsonClass(generateAdapter = true)
data class CreateCreationResponseDto(
    val creation: CreationDto
)

@JsonClass(generateAdapter = true)
data class AciTaskDto(
    val id: String,
    val title: String,
    val description: String = "",
    @Json(name = "task_type") val taskType: String = "general",
    val priority: Int = 50,
    val status: String = "pending",
    @Json(name = "requires_approval") val requiresApproval: Boolean = false,
    @Json(name = "approval_reason") val approvalReason: String? = null,
    @Json(name = "approved_by") val approvedBy: String? = null,
    @Json(name = "schedule_cron") val scheduleCron: String? = null,
    @Json(name = "retry_count") val retryCount: Int = 0,
    @Json(name = "max_retries") val maxRetries: Int = 3,
    @Json(name = "last_error") val lastError: String? = null,
    @Json(name = "result_summary") val resultSummary: String? = null,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class AciTaskEventDto(
    val id: String,
    @Json(name = "task_id") val taskId: String,
    @Json(name = "event_type") val eventType: String,
    val actor: String = "owner",
    @Json(name = "from_status") val fromStatus: String? = null,
    @Json(name = "to_status") val toStatus: String? = null,
    val detail: String? = null,
    @Json(name = "created_at") val createdAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class TasksListResponseDto(
    val tasks: List<AciTaskDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class TaskMutationResponseDto(
    val task: AciTaskDto
)

@JsonClass(generateAdapter = true)
data class TaskHistoryResponseDto(
    val task: AciTaskDto,
    val events: List<AciTaskEventDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class CreateTaskRequestDto(
    val title: String,
    val description: String = "",
    @Json(name = "task_type") val taskType: String = "general",
    val priority: Int = 50,
    @Json(name = "requires_approval") val requiresApproval: Boolean = false,
    @Json(name = "approval_reason") val approvalReason: String? = null
)

@JsonClass(generateAdapter = true)
data class TaskActionNoteRequestDto(
    val note: String? = null,
    val reason: String? = null
)

@JsonClass(generateAdapter = true)
data class IntegrationCatalogDto(
    @Json(name = "provider_key") val providerKey: String,
    @Json(name = "display_name") val displayName: String,
    val category: String = "general",
    @Json(name = "auth_mode") val authMode: String = "none",
    @Json(name = "zero_cost_tier") val zeroCostTier: Boolean = true,
    @Json(name = "runtime_configured") val runtimeConfigured: Boolean = false,
    @Json(name = "owner_approved") val ownerApproved: Boolean = false,
    val status: String = "available",
    val description: String = "",
    val notes: String? = null
)

@JsonClass(generateAdapter = true)
data class IntegrationsListResponseDto(
    val integrations: List<IntegrationCatalogDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class SetIntegrationApprovalRequestDto(
    val approved: Boolean,
    val disabled: Boolean = false,
    val notes: String? = null
)

@JsonClass(generateAdapter = true)
data class IntegrationMutationResponseDto(
    val integration: IntegrationCatalogDto
)

@JsonClass(generateAdapter = true)
data class IncomeOpportunityDto(
    val id: String,
    val title: String,
    val platform: String,
    val category: String = "freelance",
    @Json(name = "source_url") val sourceUrl: String? = null,
    @Json(name = "upfront_cost_usd") val upfrontCostUsd: Double = 0.0,
    @Json(name = "estimated_payout_usd") val estimatedPayoutUsd: Double? = null,
    val currency: String = "USD",
    @Json(name = "namibia_eligibility") val namibiaEligibility: String = "unverified",
    @Json(name = "payment_methods") val paymentMethods: List<String> = emptyList(),
    @Json(name = "fees_notes") val feesNotes: String? = null,
    @Json(name = "scam_risk_level") val scamRiskLevel: String = "medium",
    @Json(name = "scam_risk_flags") val scamRiskFlags: List<String> = emptyList(),
    val status: String = "researching",
    @Json(name = "owner_approved") val ownerApproved: Boolean = false,
    @Json(name = "earned_amount") val earnedAmount: Double = 0.0,
    @Json(name = "expense_amount") val expenseAmount: Double = 0.0,
    @Json(name = "net_amount") val netAmount: Double = 0.0,
    val notes: String? = null,
    @Json(name = "updated_at") val updatedAt: Long = 0L
)

@JsonClass(generateAdapter = true)
data class IncomeSummaryDto(
    val count: Int = 0,
    @Json(name = "total_earned") val totalEarned: Double = 0.0,
    @Json(name = "total_expenses") val totalExpenses: Double = 0.0,
    @Json(name = "net_total") val netTotal: Double = 0.0
)

@JsonClass(generateAdapter = true)
data class IncomeListResponseDto(
    val opportunities: List<IncomeOpportunityDto> = emptyList(),
    val summary: IncomeSummaryDto = IncomeSummaryDto()
)

@JsonClass(generateAdapter = true)
data class CreateIncomeOpportunityRequestDto(
    val title: String,
    val platform: String,
    val category: String = "freelance",
    @Json(name = "upfront_cost_usd") val upfrontCostUsd: Double = 0.0,
    @Json(name = "estimated_payout_usd") val estimatedPayoutUsd: Double? = null,
    @Json(name = "namibia_eligibility") val namibiaEligibility: String = "unverified",
    @Json(name = "payment_methods") val paymentMethods: List<String> = emptyList(),
    @Json(name = "fees_notes") val feesNotes: String? = null,
    val notes: String? = null
)

@JsonClass(generateAdapter = true)
data class UpdateIncomeOpportunityRequestDto(
    val status: String? = null,
    @Json(name = "owner_approved") val ownerApproved: Boolean? = null,
    @Json(name = "namibia_eligibility") val namibiaEligibility: String? = null,
    @Json(name = "earned_amount") val earnedAmount: Double? = null,
    @Json(name = "expense_amount") val expenseAmount: Double? = null,
    val notes: String? = null
)

@JsonClass(generateAdapter = true)
data class IncomeMutationResponseDto(
    val opportunity: IncomeOpportunityDto
)

@JsonClass(generateAdapter = true)
data class DeleteIncomeResponseDto(
    val deleted: Boolean = false,
    val id: String = ""
)

@JsonClass(generateAdapter = true)
data class AssessIncomeRequestDto(
    val title: String,
    val description: String = "",
    val platform: String = "",
    @Json(name = "upfront_cost_usd") val upfrontCostUsd: Double = 0.0,
    @Json(name = "namibia_eligibility") val namibiaEligibility: String = "unverified",
    @Json(name = "payment_methods") val paymentMethods: List<String> = emptyList(),
    @Json(name = "fees_notes") val feesNotes: String = ""
)

@JsonClass(generateAdapter = true)
data class IncomeAssessmentDto(
    @Json(name = "scam_risk_level") val scamRiskLevel: String = "medium",
    @Json(name = "scam_risk_flags") val scamRiskFlags: List<String> = emptyList(),
    @Json(name = "zero_cost_compliant") val zeroCostCompliant: Boolean = true,
    @Json(name = "recommended_action") val recommendedAction: String = "verify_manually",
    val summary: String = ""
)

@JsonClass(generateAdapter = true)
data class AssessIncomeResponseDto(
    val assessment: IncomeAssessmentDto
)
