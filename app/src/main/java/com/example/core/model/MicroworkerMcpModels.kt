package com.example.core.model

data class McpDocumentedToolItem(
    val name: String,
    val category: String,
    val description: String,
    val requiredScope: String,
    val mutates: Boolean,
    val spendsMoney: Boolean,
    val irreversible: Boolean,
    val supportsCheckOnly: Boolean,
    val requiresOwnerConfirmation: Boolean,
    val requiresSecondConfirmation: Boolean,
    val untrustedOutput: Boolean
)

data class McpDiscoveredToolItem(
    val name: String,
    val description: String? = null
)

data class McpActivityItem(
    val id: String,
    val toolName: String,
    val category: String,
    val status: String,
    val safeSummary: String,
    val errorCode: String? = null,
    val durationMs: Int? = null,
    val createdAt: Long = 0L
)

data class McpConfirmationRequest(
    val id: String,
    val toolName: String,
    val actionDigest: String,
    val previewSummary: String,
    val approvedTotalMinor: Int? = null,
    val currency: String = "USD",
    val spendsMoney: Boolean = false,
    val irreversible: Boolean = false,
    val requiresSecondConfirmation: Boolean = false,
    val requiredScope: String = "Tasks",
    val riskReasons: List<String> = emptyList(),
    val expiresAt: Long = 0L,
    val previewError: String? = null
)

data class McpAssistedDraft(
    val title: String,
    val description: String,
    val workerInstructions: List<String> = emptyList(),
    val proofRequirements: List<String> = emptyList(),
    val clarityWarnings: List<String> = emptyList(),
    val fairnessWarnings: List<String> = emptyList(),
    val estimatedWorkers: Int = 5,
    val unitRewardMinor: Int? = null,
    val estimatedTotalMinor: Int? = null,
    val currency: String = "USD",
    val employerReview: Boolean = true,
    val pricingSource: String = "unavailable",
    val pricingNote: String = "",
    val generationMode: String = "deterministic_fallback"
)

data class McpProofAssessment(
    val recommendedDecision: String,
    val confidence: String,
    val explanation: String,
    val matchedRequirements: List<String> = emptyList(),
    val missingOrUnclearItems: List<String> = emptyList(),
    val securityFlags: List<String> = emptyList(),
    val promptInjectionDetected: Boolean = false,
    val suspiciousLinks: List<String> = emptyList(),
    val visionSummary: String? = null,
    val untrustedDataNotice: String = "",
    val autoActionTaken: Boolean = false,
    val suggestedWorkerFeedback: String = "",
    val assessmentMode: String = "deterministic_fallback"
)

data class MicroworkerMcpUiState(
    val isLoading: Boolean = false,
    val isBusy: Boolean = false,
    val isConfigured: Boolean = false,
    val healthStatus: String = "unconfigured",
    val endpointUrl: String = "https://microworker.app/api/mcp",
    val docsUrl: String = "https://microworker.app/api-docs/mcp/",
    val developersUrl: String = "https://microworker.app/developers/",
    val negotiatedProtocolVersion: String? = null,
    val serverName: String? = null,
    val serverVersion: String? = null,
    val lastSyncedAt: Long? = null,
    val lastError: String? = null,
    val accountSummaryJson: String? = null,
    val documentedTools: List<McpDocumentedToolItem> = emptyList(),
    val discoveredTools: List<McpDiscoveredToolItem> = emptyList(),
    val tasksSummaryJson: String? = null,
    val proofsSummaryJson: String? = null,
    val recentActivity: List<McpActivityItem> = emptyList(),
    val statusNotice: String? = null,
    // AI Task Draft Assistant
    val goalInput: String = "",
    val workersInput: String = "5",
    val unitRewardCentsInput: String = "",
    val assistedDraft: McpAssistedDraft? = null,
    val previewResultJson: String? = null,
    // Proof Intelligence (untrusted data isolation)
    val proofTaskTitleInput: String = "",
    val proofRequirementsInput: String = "",
    val proofWorkerTextInput: String = "",
    val proofWorkerLinksInput: String = "",
    val proofAssessment: McpProofAssessment? = null,
    // Active confirmation dialog (single-use owner approval + second confirmation for payments)
    val pendingConfirmation: McpConfirmationRequest? = null,
    val actionExecutionResultJson: String? = null,
    val setupPathNote: String =
        "Cloudflare Dashboard → Workers & Pages → aci worker → Settings → Variables and Secrets → Add Secret: MICROWORKER_API_KEY"
)
