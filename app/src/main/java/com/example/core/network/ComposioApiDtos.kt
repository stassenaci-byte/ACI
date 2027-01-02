package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class ComposioCountsDto(
    @Json(name = "toolkits_total") val toolkitsTotal: Int = 0,
    @Json(name = "tools_total") val toolsTotal: Int = 0,
    @Json(name = "connected_accounts_total") val connectedAccountsTotal: Int = 0,
    @Json(name = "active_accounts_total") val activeAccountsTotal: Int = 0
)

@JsonClass(generateAdapter = true)
data class ComposioSyncRunDto(
    val id: String = "",
    val scope: String = "full",
    val status: String = "running",
    @Json(name = "next_cursor") val nextCursor: String? = null,
    @Json(name = "toolkits_discovered") val toolkitsDiscovered: Int = 0,
    @Json(name = "toolkits_stored") val toolkitsStored: Int = 0,
    @Json(name = "toolkits_updated") val toolkitsUpdated: Int = 0,
    @Json(name = "actions_discovered") val actionsDiscovered: Int = 0,
    @Json(name = "actions_stored") val actionsStored: Int = 0,
    @Json(name = "actions_updated") val actionsUpdated: Int = 0,
    @Json(name = "actions_skipped") val actionsSkipped: Int = 0,
    @Json(name = "pages_processed") val pagesProcessed: Int = 0,
    @Json(name = "error_count") val errorCount: Int = 0,
    val errors: List<String> = emptyList(),
    @Json(name = "started_at") val startedAt: String = "",
    @Json(name = "finished_at") val finishedAt: String? = null
)

@JsonClass(generateAdapter = true)
data class ComposioStatusResponseDto(
    val configured: Boolean = false,
    @Json(name = "api_version") val apiVersion: String = "v3",
    @Json(name = "base_url") val baseUrl: String = "",
    @Json(name = "default_sync_max_pages") val defaultSyncMaxPages: Int = 25,
    val note: String = "",
    @Json(name = "auto_connect_enabled") val autoConnectEnabled: Boolean = false,
    @Json(name = "google_drive_affected") val googleDriveAffected: Boolean = false,
    val counts: ComposioCountsDto = ComposioCountsDto(),
    @Json(name = "latest_sync_run") val latestSyncRun: ComposioSyncRunDto? = null,
    @Json(name = "recent_sync_runs") val recentSyncRuns: List<ComposioSyncRunDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ComposioSyncRequestDto(
    val scope: String = "full",
    @Json(name = "toolkit_slug") val toolkitSlug: String? = null,
    @Json(name = "include_tools") val includeTools: Boolean = true,
    @Json(name = "max_pages") val maxPages: Int? = null,
    @Json(name = "page_limit") val pageLimit: Int? = null,
    @Json(name = "start_cursor") val startCursor: String? = null
)

@JsonClass(generateAdapter = true)
data class ComposioSyncResponseDto(
    @Json(name = "sync_run_id") val syncRunId: String = "",
    val scope: String = "full",
    val status: String = "partial",
    val complete: Boolean = false,
    @Json(name = "next_cursor") val nextCursor: String? = null,
    @Json(name = "toolkits_discovered") val toolkitsDiscovered: Int = 0,
    @Json(name = "toolkits_stored") val toolkitsStored: Int = 0,
    @Json(name = "toolkits_updated") val toolkitsUpdated: Int = 0,
    @Json(name = "toolkits_skipped") val toolkitsSkipped: Int = 0,
    @Json(name = "actions_discovered") val actionsDiscovered: Int = 0,
    @Json(name = "actions_stored") val actionsStored: Int = 0,
    @Json(name = "actions_updated") val actionsUpdated: Int = 0,
    @Json(name = "actions_skipped") val actionsSkipped: Int = 0,
    @Json(name = "pages_processed") val pagesProcessed: Int = 0,
    @Json(name = "error_count") val errorCount: Int = 0,
    val errors: List<String> = emptyList(),
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioToolkitDto(
    val slug: String,
    val name: String,
    val description: String = "",
    @Json(name = "logo_url") val logoUrl: String? = null,
    val categories: List<String> = emptyList(),
    @Json(name = "auth_schemes") val authSchemes: List<String> = emptyList(),
    val version: String? = null,
    @Json(name = "is_deprecated") val isDeprecated: Boolean = false,
    @Json(name = "no_auth") val noAuth: Boolean = false,
    @Json(name = "tools_count") val toolsCount: Int = 0,
    @Json(name = "account_status") val accountStatus: String = "not_connected",
    @Json(name = "connected_account_id") val connectedAccountId: String? = null,
    @Json(name = "synced_at") val syncedAt: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioToolkitsPageResponseDto(
    val items: List<ComposioToolkitDto> = emptyList(),
    val total: Int = 0,
    val limit: Int = 30,
    val offset: Int = 0,
    @Json(name = "has_more") val hasMore: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ComposioToolDto(
    val slug: String,
    @Json(name = "toolkit_slug") val toolkitSlug: String,
    val name: String,
    val description: String = "",
    @Json(name = "required_params") val requiredParams: List<String> = emptyList(),
    @Json(name = "optional_params") val optionalParams: List<String> = emptyList(),
    @Json(name = "auth_required") val authRequired: Boolean = true,
    @Json(name = "is_deprecated") val isDeprecated: Boolean = false,
    val version: String? = null,
    val tags: List<String> = emptyList(),
    @Json(name = "risk_level") val riskLevel: String = "write"
)

@JsonClass(generateAdapter = true)
data class ComposioConnectedAccountDto(
    val id: String,
    @Json(name = "toolkit_slug") val toolkitSlug: String,
    @Json(name = "composio_account_id") val composioAccountId: String? = null,
    @Json(name = "auth_config_id") val authConfigId: String? = null,
    @Json(name = "display_label") val displayLabel: String = "",
    @Json(name = "auth_scheme") val authScheme: String? = null,
    val status: String = "not_connected",
    val scopes: List<String> = emptyList(),
    @Json(name = "last_verified_at") val lastVerifiedAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioToolkitDetailResponseDto(
    val toolkit: ComposioToolkitDto,
    val accounts: List<ComposioConnectedAccountDto> = emptyList(),
    val tools: List<ComposioToolDto> = emptyList(),
    @Json(name = "tools_total") val toolsTotal: Int = 0,
    val limit: Int = 40,
    val offset: Int = 0,
    @Json(name = "has_more") val hasMore: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ComposioDiscoverRequestDto(
    val query: String,
    val limit: Int = 10
)

@JsonClass(generateAdapter = true)
data class ComposioDiscoveredActionDto(
    val slug: String,
    @Json(name = "toolkit_slug") val toolkitSlug: String,
    val name: String,
    val description: String = "",
    @Json(name = "risk_level") val riskLevel: String = "write",
    @Json(name = "auth_required") val authRequired: Boolean = true,
    @Json(name = "account_status") val accountStatus: String = "not_connected",
    @Json(name = "connected_account_id") val connectedAccountId: String? = null,
    @Json(name = "authorization_required") val authorizationRequired: Boolean = true,
    @Json(name = "approval_required") val approvalRequired: Boolean = true,
    @Json(name = "required_params") val requiredParams: List<String> = emptyList(),
    @Json(name = "optional_params") val optionalParams: List<String> = emptyList(),
    @Json(name = "match_score") val matchScore: Int = 0
)

@JsonClass(generateAdapter = true)
data class ComposioDiscoverResponseDto(
    val query: String = "",
    val tokens: List<String> = emptyList(),
    @Json(name = "matching_toolkits") val matchingToolkits: List<ComposioToolkitDto> = emptyList(),
    @Json(name = "matching_actions") val matchingActions: List<ComposioDiscoveredActionDto> = emptyList(),
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioAccountsListResponseDto(
    val items: List<ComposioConnectedAccountDto> = emptyList(),
    val total: Int = 0
)

@JsonClass(generateAdapter = true)
data class ComposioInitiateAccountRequestDto(
    @Json(name = "toolkit_slug") val toolkitSlug: String,
    @Json(name = "auth_config_id") val authConfigId: String? = null,
    @Json(name = "display_label") val displayLabel: String? = null,
    @Json(name = "owner_confirmed") val ownerConfirmed: Boolean = true
)

@JsonClass(generateAdapter = true)
data class ComposioInitiateAccountResponseDto(
    val account: ComposioConnectedAccountDto,
    @Json(name = "redirect_url") val redirectUrl: String? = null,
    val note: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioAuditItemDto(
    val id: String,
    @Json(name = "tool_slug") val toolSlug: String,
    @Json(name = "toolkit_slug") val toolkitSlug: String,
    @Json(name = "connected_account_id") val connectedAccountId: String? = null,
    @Json(name = "risk_level") val riskLevel: String = "write",
    @Json(name = "approval_required") val approvalRequired: Boolean = false,
    @Json(name = "approval_granted") val approvalGranted: Boolean = false,
    val status: String = "ok",
    @Json(name = "error_code") val errorCode: String? = null,
    @Json(name = "error_message") val errorMessage: String? = null,
    @Json(name = "duration_ms") val durationMs: Int = 0,
    @Json(name = "created_at") val createdAt: String = ""
)

@JsonClass(generateAdapter = true)
data class ComposioAuditListResponseDto(
    val items: List<ComposioAuditItemDto> = emptyList(),
    val total: Int = 0
)


@JsonClass(generateAdapter = true)
data class ComposioFileUploadResponseDto(
    val ok: Boolean = false,
    @Json(name = "file_field") val fileField: String = "",
    @Json(name = "file_ref") val fileRef: Map<String, String> = emptyMap(),
    @Json(name = "file_id") val fileId: String? = null
)
