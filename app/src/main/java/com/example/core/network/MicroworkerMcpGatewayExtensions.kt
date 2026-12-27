package com.example.core.network

import com.example.core.model.McpActivityItem
import com.example.core.model.McpAssistedDraft
import com.example.core.model.McpConfirmationRequest
import com.example.core.model.McpDiscoveredToolItem
import com.example.core.model.McpDocumentedToolItem
import com.example.core.model.McpProofAssessment
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody
import org.json.JSONArray
import org.json.JSONObject
import retrofit2.Response

data class McpStatusSnapshot(
    val configured: Boolean,
    val endpointUrl: String,
    val docsUrl: String,
    val developersUrl: String,
    val healthStatus: String,
    val negotiatedProtocolVersion: String?,
    val serverName: String?,
    val serverVersion: String?,
    val lastSyncedAt: Long?,
    val lastError: String?,
    val documentedTools: List<McpDocumentedToolItem>,
    val discoveredTools: List<McpDiscoveredToolItem>,
    val recentActivity: List<McpActivityItem>,
    val setupPathNote: String
)

@JsonClass(generateAdapter = true)
data class McpExecuteConfirmationRequestDto(
    @Json(name = "confirmation_id") val confirmationId: String,
    @Json(name = "action_digest") val actionDigest: String,
    @Json(name = "owner_confirmed") val ownerConfirmed: Boolean,
    @Json(name = "second_confirmed") val secondConfirmed: Boolean,
    @Json(name = "approved_total_minor") val approvedTotalMinor: Int? = null
)

private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

private suspend fun BackendGateway.execMcpJson(
    rawUrl: String,
    timeoutSeconds: Int,
    call: suspend (AciBackendApi) -> Response<ResponseBody>
): Result<JSONObject> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalArgumentException("Invalid Worker URL.")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val resp = call(createApi(validation.getOrThrow(), timeoutSeconds))
        if (resp.isSuccessful) {
            val raw = resp.body()?.string().orEmpty().ifBlank { "{}" }
            Result.success(JSONObject(raw))
        } else {
            Result.failure(handleProtectedFailure(resp))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (e: Exception) {
        Result.failure(e)
    }
}

private fun JSONArray?.toStringList(): List<String> {
    if (this == null) return emptyList()
    return buildList(length()) {
        for (i in 0 until length()) {
            val item = optString(i).trim()
            if (item.isNotEmpty()) add(item)
        }
    }
}

private fun JSONObject.optStringOrNull(key: String): String? =
    if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() }

suspend fun BackendGateway.fetchMicroworkerMcpStatus(
    rawUrl: String,
    timeoutSeconds: Int
): Result<McpStatusSnapshot> = execMcpJson(rawUrl, timeoutSeconds) { it.getMicroworkerMcpStatus() }.map { json ->
    val config = json.optJSONObject("config") ?: JSONObject()
    val conn = json.optJSONObject("connection") ?: JSONObject()
    val setup = json.optJSONObject("setup_instructions") ?: JSONObject()

    val documentedArr = json.optJSONArray("documented_tools")
    val documented = buildList {
        if (documentedArr != null) {
            for (i in 0 until documentedArr.length()) {
                val obj = documentedArr.optJSONObject(i) ?: continue
                add(
                    McpDocumentedToolItem(
                        name = obj.optString("name"),
                        category = obj.optString("category", "read"),
                        description = obj.optString("description"),
                        requiredScope = obj.optString("required_scope", "Read"),
                        mutates = obj.optBoolean("mutates", false),
                        spendsMoney = obj.optBoolean("spends_money", false),
                        irreversible = obj.optBoolean("irreversible", false),
                        supportsCheckOnly = obj.optBoolean("supports_check_only", false),
                        requiresOwnerConfirmation = obj.optBoolean("requires_owner_confirmation", false),
                        requiresSecondConfirmation = obj.optBoolean("requires_second_confirmation", false),
                        untrustedOutput = obj.optBoolean("untrusted_output", false)
                    )
                )
            }
        }
    }

    val discoveredArr = conn.optJSONArray("discovered_tools")
    val discovered = buildList {
        if (discoveredArr != null) {
            for (i in 0 until discoveredArr.length()) {
                val obj = discoveredArr.optJSONObject(i) ?: continue
                add(
                    McpDiscoveredToolItem(
                        name = obj.optString("name"),
                        description = obj.optStringOrNull("description")
                    )
                )
            }
        }
    }

    val actArr = json.optJSONArray("recent_activity")
    val activity = buildList {
        if (actArr != null) {
            for (i in 0 until actArr.length()) {
                val obj = actArr.optJSONObject(i) ?: continue
                add(
                    McpActivityItem(
                        id = obj.optString("id"),
                        toolName = obj.optString("tool_name"),
                        category = obj.optString("category", "read"),
                        status = obj.optString("status", "ok"),
                        safeSummary = obj.optString("safe_summary"),
                        errorCode = obj.optStringOrNull("error_code"),
                        durationMs = if (obj.isNull("duration_ms")) null else obj.optInt("duration_ms"),
                        createdAt = obj.optLong("created_at", 0L)
                    )
                )
            }
        }
    }

    McpStatusSnapshot(
        configured = config.optBoolean("configured", false),
        endpointUrl = config.optString("endpointUrl", "https://microworker.app/api/mcp"),
        docsUrl = config.optString("docsUrl", "https://microworker.app/api-docs/mcp/"),
        developersUrl = config.optString("developersUrl", "https://microworker.app/developers/"),
        healthStatus = conn.optString("health_status", "unconfigured"),
        negotiatedProtocolVersion = conn.optStringOrNull("negotiated_protocol_version"),
        serverName = conn.optStringOrNull("server_name"),
        serverVersion = conn.optStringOrNull("server_version"),
        lastSyncedAt = if (conn.isNull("last_synced_at")) null else conn.optLong("last_synced_at"),
        lastError = conn.optStringOrNull("last_error"),
        documentedTools = documented,
        discoveredTools = discovered,
        recentActivity = activity,
        setupPathNote = setup.optString(
            "cloudflare_dashboard_path",
            "Cloudflare Dashboard → Workers & Pages → aci worker → Settings → Variables and Secrets → Add Secret (Encrypt)"
        )
    )
}

suspend fun BackendGateway.discoverMicroworkerMcp(
    rawUrl: String,
    timeoutSeconds: Int
): Result<JSONObject> = execMcpJson(rawUrl, timeoutSeconds) { it.discoverMicroworkerMcp() }

suspend fun BackendGateway.fetchMicroworkerMcpAccount(
    rawUrl: String,
    timeoutSeconds: Int
): Result<String> = execMcpJson(rawUrl, timeoutSeconds) { it.getMicroworkerMcpAccount() }
    .map { it.opt("account")?.toString() ?: it.toString(2) }

suspend fun BackendGateway.fetchMicroworkerMcpTasks(
    rawUrl: String,
    timeoutSeconds: Int
): Result<String> = execMcpJson(rawUrl, timeoutSeconds) { it.listMicroworkerMcpTasks() }
    .map { it.opt("tasks")?.toString() ?: it.toString(2) }

suspend fun BackendGateway.fetchMicroworkerMcpProofs(
    rawUrl: String,
    timeoutSeconds: Int,
    taskId: String? = null
): Result<String> = execMcpJson(rawUrl, timeoutSeconds) { it.listMicroworkerMcpProofs(taskId = taskId) }
    .map { it.opt("proofs")?.toString() ?: it.toString(2) }

suspend fun BackendGateway.assistMicroworkerMcpDraft(
    rawUrl: String,
    timeoutSeconds: Int,
    goalText: String,
    workersCount: Int,
    unitRewardMinor: Int?
): Result<McpAssistedDraft> {
    val payload = JSONObject().apply {
        put("goal_text", goalText)
        put("workers_count", workersCount)
        if (unitRewardMinor != null) put("unit_reward_minor", unitRewardMinor)
    }
    return execMcpJson(rawUrl, timeoutSeconds) {
        it.assistMicroworkerMcpDraft(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    }.map { json ->
        val d = json.optJSONObject("draft") ?: JSONObject()
        McpAssistedDraft(
            title = d.optString("title"),
            description = d.optString("description"),
            workerInstructions = d.optJSONArray("worker_instructions").toStringList(),
            proofRequirements = d.optJSONArray("proof_requirements").toStringList(),
            clarityWarnings = d.optJSONArray("clarity_warnings").toStringList(),
            fairnessWarnings = d.optJSONArray("fairness_warnings").toStringList(),
            estimatedWorkers = d.optInt("estimated_workers", workersCount),
            unitRewardMinor = if (d.isNull("unit_reward_minor")) null else d.optInt("unit_reward_minor"),
            estimatedTotalMinor = if (d.isNull("estimated_total_minor")) null else d.optInt("estimated_total_minor"),
            currency = d.optString("currency", "USD"),
            employerReview = d.optBoolean("employer_review", true),
            pricingSource = d.optString("pricing_source", "unavailable"),
            pricingNote = d.optString("pricing_note"),
            generationMode = d.optString("generation_mode", "deterministic_fallback")
        )
    }
}

suspend fun BackendGateway.previewMicroworkerMcpTask(
    rawUrl: String,
    timeoutSeconds: Int,
    draft: McpAssistedDraft
): Result<String> {
    val payload = JSONObject().apply {
        put("title", draft.title)
        put("description", draft.description)
        put("worker_instructions", JSONArray(draft.workerInstructions))
        put("proof_requirements", JSONArray(draft.proofRequirements))
        put("workers", draft.estimatedWorkers)
        if (draft.unitRewardMinor != null) put("reward_cents", draft.unitRewardMinor)
        put("employer_review", draft.employerReview)
        put("check_only", true)
        put("pay_now", false)
    }
    return execMcpJson(rawUrl, timeoutSeconds) {
        it.previewMicroworkerMcpTask(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    }.map { it.toString(2) }
}

suspend fun BackendGateway.createFreeMicroworkerMcpDraft(
    rawUrl: String,
    timeoutSeconds: Int,
    draft: McpAssistedDraft
): Result<String> {
    val taskArgs = JSONObject().apply {
        put("title", draft.title)
        put("description", draft.description)
        put("worker_instructions", JSONArray(draft.workerInstructions))
        put("proof_requirements", JSONArray(draft.proofRequirements))
        put("workers", draft.estimatedWorkers)
        if (draft.unitRewardMinor != null) put("reward_cents", draft.unitRewardMinor)
        put("employer_review", draft.employerReview)
        put("pay_now", false)
    }
    val payload = JSONObject().apply {
        put("confirm_draft", true)
        put("task_args", taskArgs)
    }
    return execMcpJson(rawUrl, timeoutSeconds) {
        it.createMicroworkerMcpDraft(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    }.map { it.toString(2) }
}

suspend fun BackendGateway.analyzeMicroworkerMcpProof(
    rawUrl: String,
    timeoutSeconds: Int,
    taskTitle: String,
    proofRequirements: List<String>,
    workerText: String,
    workerLinks: List<String>
): Result<McpProofAssessment> {
    val payload = JSONObject().apply {
        put("task_title", taskTitle)
        put("proof_requirements", JSONArray(proofRequirements))
        put("worker_text", workerText)
        put("worker_links", JSONArray(workerLinks))
    }
    return execMcpJson(rawUrl, timeoutSeconds) {
        it.analyzeMicroworkerMcpProof(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    }.map { json ->
        val a = json.optJSONObject("assessment") ?: JSONObject()
        McpProofAssessment(
            recommendedDecision = a.optString("recommended_decision", "needs_manual_review"),
            confidence = a.optString("confidence", "low"),
            explanation = a.optString("explanation"),
            matchedRequirements = a.optJSONArray("matched_requirements").toStringList(),
            missingOrUnclearItems = a.optJSONArray("missing_or_unclear_items").toStringList(),
            securityFlags = a.optJSONArray("security_flags").toStringList(),
            promptInjectionDetected = a.optBoolean("prompt_injection_detected", false),
            suspiciousLinks = a.optJSONArray("suspicious_links").toStringList(),
            visionSummary = a.optStringOrNull("vision_summary"),
            untrustedDataNotice = a.optString("untrusted_data_notice"),
            autoActionTaken = a.optBoolean("auto_action_taken", false),
            suggestedWorkerFeedback = a.optString("suggested_worker_feedback"),
            assessmentMode = a.optString("assessment_mode", "deterministic_fallback")
        )
    }
}

suspend fun BackendGateway.prepareMicroworkerMcpAction(
    rawUrl: String,
    timeoutSeconds: Int,
    toolName: String,
    argumentsJson: JSONObject,
    approvedTotalMinor: Int? = null,
    currency: String = "USD"
): Result<McpConfirmationRequest> {
    val payload = JSONObject().apply {
        put("tool_name", toolName)
        put("arguments", argumentsJson)
        if (approvedTotalMinor != null) put("approved_total_minor", approvedTotalMinor)
        put("currency", currency)
        put("run_preview", true)
    }
    return execMcpJson(rawUrl, timeoutSeconds) {
        it.prepareMicroworkerMcpAction(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    }.map { json ->
        val c = json.optJSONObject("confirmation") ?: JSONObject()
        McpConfirmationRequest(
            id = c.optString("id"),
            toolName = c.optString("tool_name", toolName),
            actionDigest = c.optString("action_digest"),
            previewSummary = c.optString("preview_summary"),
            approvedTotalMinor = if (c.isNull("approved_total_minor")) null else c.optInt("approved_total_minor"),
            currency = c.optString("currency", currency),
            spendsMoney = c.optBoolean("spends_money", false),
            irreversible = c.optBoolean("irreversible", false),
            requiresSecondConfirmation = c.optBoolean("requires_second_confirmation", false),
            requiredScope = c.optString("required_scope", "Tasks"),
            riskReasons = c.optJSONArray("risk_reasons").toStringList(),
            expiresAt = c.optLong("expires_at", 0L),
            previewError = json.optStringOrNull("preview_error")
        )
    }
}

suspend fun BackendGateway.executeMicroworkerMcpAction(
    rawUrl: String,
    timeoutSeconds: Int,
    confirmation: McpConfirmationRequest,
    secondConfirmed: Boolean
): Result<String> = execMcpJson(rawUrl, timeoutSeconds) {
    it.executeMicroworkerMcpAction(
        McpExecuteConfirmationRequestDto(
            confirmationId = confirmation.id,
            actionDigest = confirmation.actionDigest,
            ownerConfirmed = true,
            secondConfirmed = secondConfirmed,
            approvedTotalMinor = confirmation.approvedTotalMinor
        )
    )
}.map { it.toString(2) }

suspend fun BackendGateway.cancelMicroworkerMcpAction(
    rawUrl: String,
    timeoutSeconds: Int,
    confirmationId: String
): Result<Boolean> = execMcpJson(rawUrl, timeoutSeconds) {
    it.cancelMicroworkerMcpAction(confirmationId)
}.map { it.optBoolean("cancelled", false) }
