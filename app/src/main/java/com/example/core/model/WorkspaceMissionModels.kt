package com.example.core.model

enum class WorkspaceTaskStatus(val wireValue: String, val label: String) {
    Pending("pending", "Pending"),
    AwaitingApproval("awaiting_approval", "Approval Needed"),
    Running("running", "Running"),
    Paused("paused", "Paused"),
    Completed("completed", "Completed"),
    Failed("failed", "Failed"),
    Cancelled("cancelled", "Cancelled");

    companion object {
        fun fromWire(value: String): WorkspaceTaskStatus =
            entries.firstOrNull { it.wireValue.equals(value, ignoreCase = true) } ?: Pending
    }
}

data class AciTaskItem(
    val id: String,
    val title: String,
    val description: String,
    val taskType: String,
    val priority: Int,
    val status: WorkspaceTaskStatus,
    val requiresApproval: Boolean,
    val approvalReason: String?,
    val approvedBy: String?,
    val scheduleCron: String?,
    val retryCount: Int,
    val maxRetries: Int,
    val lastError: String?,
    val resultSummary: String?,
    val updatedAtMillis: Long
)

data class AciTaskEventItem(
    val id: String,
    val taskId: String,
    val eventType: String,
    val actor: String,
    val fromStatus: String?,
    val toStatus: String?,
    val detail: String?,
    val createdAtMillis: Long
)

data class IntegrationCatalogItem(
    val providerKey: String,
    val displayName: String,
    val category: String,
    val authMode: String,
    val zeroCostTier: Boolean,
    val runtimeConfigured: Boolean,
    val ownerApproved: Boolean,
    val status: String,
    val description: String,
    val notes: String?
)

data class AiProviderStatusItem(
    val id: String,
    val displayName: String,
    val configured: Boolean,
    val zeroCostCompatible: Boolean,
    val defaultModel: String?,
    val streamingSupported: Boolean,
    val structuredOutputSupported: Boolean,
    val multimodalSupported: Boolean,
    val note: String
)

data class AiRouteFallbackEntry(
    val providerId: String,
    val model: String?,
    val status: String
)

data class AiRouteDecisionInfo(
    val taskType: String,
    val selectedProvider: String?,
    val selectedModel: String?,
    val reason: String,
    val shouldQueue: Boolean,
    val queuedReason: String?,
    val fallbackChain: List<AiRouteFallbackEntry>
)

data class IncomeOpportunityItem(
    val id: String,
    val title: String,
    val platform: String,
    val category: String,
    val sourceUrl: String?,
    val upfrontCostUsd: Double,
    val estimatedPayoutUsd: Double?,
    val currency: String,
    val namibiaEligibility: String,
    val paymentMethods: List<String>,
    val feesNotes: String?,
    val scamRiskLevel: String,
    val scamRiskFlags: List<String>,
    val status: String,
    val ownerApproved: Boolean,
    val earnedAmount: Double,
    val expenseAmount: Double,
    val netAmount: Double,
    val notes: String?,
    val updatedAtMillis: Long
)

data class IncomeSummaryTotals(
    val count: Int = 0,
    val totalEarned: Double = 0.0,
    val totalExpenses: Double = 0.0,
    val netTotal: Double = 0.0
)

data class IncomeRiskAssessment(
    val scamRiskLevel: String,
    val scamRiskFlags: List<String>,
    val zeroCostCompliant: Boolean,
    val recommendedAction: String,
    val summary: String
)

data class DeviceCapabilityReport(
    val totalRamMb: Long,
    val availableRamMb: Long,
    val availableStorageMb: Long,
    val cpuCores: Int,
    val isLowRamDevice: Boolean,
    val sdkInt: Int,
    val recommendedTier: String,
    val explanation: String
)

data class DiscoveredResourceItem(
    val id: String,
    val name: String,
    val category: String,
    val zeroCostTier: Boolean,
    val pricingNote: String,
    val namibiaNotes: String,
    val requiresApproval: Boolean,
    val capabilities: List<String>,
    val limitations: String
)

data class DueTasksRunSummary(
    val recoveredStaleLeases: Int,
    val selectedCount: Int,
    val completedCount: Int,
    val failedCount: Int,
    val retryScheduledCount: Int,
    val skippedCount: Int
)
