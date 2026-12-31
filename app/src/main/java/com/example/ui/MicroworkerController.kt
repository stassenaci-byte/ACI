package com.example.ui

import com.example.core.model.AciSettings
import com.example.core.model.MicroworkerRestAuthStatus
import com.example.core.model.MicroworkerUiState
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.analyzeMicroworkerTask
import com.example.core.network.fetchMicroworkerMe
import com.example.core.network.fetchMicroworkerSubmissions
import com.example.core.network.fetchMicroworkerTasks
import com.example.core.network.fetchMicroworkerUsage
import com.example.core.network.fetchMicroworkerWallet
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope

class MicroworkerController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val onNotice: (String) -> Unit,
    private val onRequireSignedOutState: () -> Unit
) {
    private val _state = MutableStateFlow(MicroworkerUiState())
    val state: StateFlow<MicroworkerUiState> = _state.asStateFlow()

    fun resetOnUrlClearedOrSignOut() {
        _state.value = MicroworkerUiState()
    }

    private suspend fun requireConfiguredAndSignedIn(actionLabel: String): AciSettings? {
        val s = effectiveSettings()
        if (s.workerBaseUrl.isBlank()) {
            val msg = "Configure your Worker URL in Settings before $actionLabel."
            _state.update {
                it.copy(
                    isLoading = false,
                    connected = false,
                    restAuthStatus = MicroworkerRestAuthStatus.Unlinked,
                    restRecoveryHint = "Open Settings, enter your Cloudflare Worker HTTPS URL, and test the connection.",
                    statusError = msg
                )
            }
            onNotice(msg)
            return null
        }
        if (sessionStore.hydrateCacheIfNeeded() == null) {
            onRequireSignedOutState()
            val msg = "Owner sign-in required before $actionLabel."
            _state.update {
                it.copy(
                    isLoading = false,
                    connected = false,
                    restAuthStatus = MicroworkerRestAuthStatus.AuthRejected,
                    restRecoveryHint = "Sign in with your ACI owner account in Settings.",
                    statusError = msg
                )
            }
            onNotice(msg)
            return null
        }
        return s
    }

    fun refreshAll() {
        scope.launch {
            val s = requireConfiguredAndSignedIn("syncing Microworker") ?: return@launch
            _state.update {
                it.copy(
                    isLoading = true,
                    statusError = null,
                    walletError = null,
                    tasksError = null,
                    submissionsError = null,
                    usageError = null
                )
            }

            try {
                supervisorScope {
                    val meDeferred = async { gateway.fetchMicroworkerMe(s.workerBaseUrl, s.timeoutSeconds) }
                    val walletDeferred = async { gateway.fetchMicroworkerWallet(s.workerBaseUrl, s.timeoutSeconds) }
                    val tasksDeferred = async { gateway.fetchMicroworkerTasks(s.workerBaseUrl, s.timeoutSeconds) }
                    val subsDeferred = async { gateway.fetchMicroworkerSubmissions(s.workerBaseUrl, s.timeoutSeconds) }
                    val usageDeferred = async { gateway.fetchMicroworkerUsage(s.workerBaseUrl, s.timeoutSeconds) }

                    val meRes = meDeferred.await()
                    val walletRes = walletDeferred.await()
                    val tasksRes = tasksDeferred.await()
                    val subsRes = subsDeferred.await()
                    val usageRes = usageDeferred.await()

                    val errors = listOfNotNull(
                        meRes.exceptionOrNull(),
                        walletRes.exceptionOrNull(),
                        tasksRes.exceptionOrNull(),
                        subsRes.exceptionOrNull(),
                        usageRes.exceptionOrNull()
                    )
                    // Only treat ACI owner-session 401 as sign-out; upstream Microworker 401 must keep owner signed in.
                    if (errors.any { isOwnerSessionUnauthorized(it) }) {
                        onRequireSignedOutState()
                    }
                    val notConfigured = errors.any {
                        val apiEx = it as? BackendApiException
                        apiEx?.code == "MICROWORKER_NOT_CONFIGURED"
                    }
                    val meError = meRes.exceptionOrNull()
                    val (restAuthStatus, restRecoveryHint) = classifyRestAuthStatus(
                        notConfigured = notConfigured,
                        meConnected = meRes.getOrNull()?.connected == true,
                        meError = meError
                    )

                    val syncTimestamps = listOfNotNull(
                        meRes.getOrNull()?.syncedAt,
                        walletRes.getOrNull()?.syncedAt,
                        tasksRes.getOrNull()?.syncedAt,
                        subsRes.getOrNull()?.syncedAt,
                        usageRes.getOrNull()?.syncedAt
                    ).filter { it > 0L }

                    val anySuccess = meRes.isSuccess || walletRes.isSuccess ||
                        tasksRes.isSuccess || subsRes.isSuccess || usageRes.isSuccess

                    val updatedSyncMillis = syncTimestamps.maxOrNull()
                        ?: if (anySuccess) System.currentTimeMillis() else _state.value.lastSyncedAtMillis

                    _state.update { current ->
                        val me = meRes.getOrNull()
                        val wallet = walletRes.getOrNull()
                        val tasks = tasksRes.getOrNull()
                        val subs = subsRes.getOrNull()
                        val usage = usageRes.getOrNull()

                        val meErr = meError?.let { formatError(it, "Account status unavailable.") }
                        val walletErr = walletRes.exceptionOrNull()?.let { formatError(it, "Wallet unavailable.") }
                        val tasksErr = tasksRes.exceptionOrNull()?.let { formatError(it, "Tasks unavailable.") }
                        val subsErr = subsRes.exceptionOrNull()?.let { formatError(it, "Submissions unavailable.") }
                        val usageErr = usageRes.exceptionOrNull()?.let { formatError(it, "API usage unavailable.") }

                        current.copy(
                            isLoading = false,
                            connected = me?.connected == true,
                            isConfigured = !notConfigured,
                            restAuthStatus = restAuthStatus,
                            restRecoveryHint = restRecoveryHint,
                            readOnlyEnforced = me?.capabilities?.readOnlyEnforced ?: true,
                            financialOperationsDisabled = me?.capabilities?.financialOperationsDisabled ?: true,
                            workerMarketplaceApiSupported = me?.capabilities?.workerMarketplaceApiSupported ?: false,
                            lastSyncedAtMillis = updatedSyncMillis,
                            statusError = if (notConfigured) {
                                "MICROWORKER_API_KEY is not configured on the Cloudflare Worker."
                            } else {
                                meErr
                            },
                            account = me?.account ?: if (notConfigured) null else current.account,
                            automatedCapabilities = me?.capabilities?.automatedCapabilities ?: current.automatedCapabilities,
                            manualWorkerActions = me?.capabilities?.manualWorkerActionsRequired ?: current.manualWorkerActions,
                            wallet = wallet?.wallet ?: if (notConfigured) null else current.wallet,
                            walletError = if (notConfigured) null else walletErr,
                            tasksTotal = tasks?.total ?: if (notConfigured) 0 else current.tasksTotal,
                            tasks = tasks?.items ?: if (notConfigured) emptyList() else current.tasks,
                            tasksSummary = tasks?.summary ?: if (notConfigured) current.tasksSummary else current.tasksSummary,
                            tasksError = if (notConfigured) null else tasksErr,
                            submissions = subs?.items ?: if (notConfigured) emptyList() else current.submissions,
                            submissionsSummary = subs?.summary ?: current.submissionsSummary,
                            submissionsError = if (notConfigured) null else subsErr,
                            usage = usage?.usage ?: if (notConfigured) null else current.usage,
                            usageError = if (notConfigured) null else usageErr
                        )
                    }

                    if (notConfigured) {
                        onNotice("Microworker key is not configured on the Worker yet.")
                    } else if (meRes.isSuccess) {
                        onNotice("Microworker synced (read-only).")
                    }
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (ex: Exception) {
                val msg = formatError(ex, "Microworker sync failed.")
                _state.update { it.copy(isLoading = false, statusError = msg) }
                onNotice(msg)
            }
        }
    }

    fun updateAssistTitle(value: String) {
        _state.update { it.copy(assistTitle = value, assistError = null) }
    }

    fun updateAssistSourceUrl(value: String) {
        _state.update { it.copy(assistSourceUrl = value, assistError = null) }
    }

    fun updateAssistRewardText(value: String) {
        _state.update { it.copy(assistRewardText = value, assistError = null) }
    }

    fun updateAssistProofType(value: String) {
        _state.update { it.copy(assistProofType = value, assistError = null) }
    }

    fun updateAssistInstructions(value: String) {
        _state.update { it.copy(assistInstructions = value, assistError = null) }
    }

    fun updateProofDraft(value: String) {
        _state.update { it.copy(proofDraftText = value, ownerReviewedDraft = false) }
    }

    fun toggleOwnerReviewedDraft(checked: Boolean) {
        _state.update { it.copy(ownerReviewedDraft = checked) }
    }

    fun analyzePastedTask() {
        scope.launch {
            val snapshot = _state.value
            val title = snapshot.assistTitle.trim()
            val instructions = snapshot.assistInstructions.trim()
            if (title.isEmpty() && instructions.isEmpty()) {
                val msg = "Paste a task title or instructions from microworker.app first."
                _state.update { it.copy(assistError = msg) }
                onNotice(msg)
                return@launch
            }
            val parsedReward = snapshot.assistRewardText.trim()
                .removePrefix("$")
                .takeIf { it.isNotEmpty() }
                ?.toDoubleOrNull()
                ?.takeIf { it >= 0.0 && it.isFinite() }

            if (snapshot.assistRewardText.trim().isNotEmpty() && parsedReward == null) {
                val msg = "Enter a valid non-negative reward amount in USD (or leave blank)."
                _state.update { it.copy(assistError = msg) }
                onNotice(msg)
                return@launch
            }

            val s = requireConfiguredAndSignedIn("analyzing a pasted Microworker task") ?: return@launch
            _state.update { it.copy(isAnalyzingTask = true, assistError = null) }
            gateway.analyzeMicroworkerTask(
                rawUrl = s.workerBaseUrl,
                timeoutSeconds = s.timeoutSeconds,
                title = title.ifEmpty { "Pasted Microworker task" },
                instructions = instructions,
                rewardUsd = parsedReward,
                proofType = snapshot.assistProofType,
                existingTitles = snapshot.tasks.map { it.title }
            ).onSuccess { result ->
                _state.update {
                    it.copy(
                        isAnalyzingTask = false,
                        assistError = null,
                        assistResult = result,
                        proofDraftText = result.proofDraftTemplate,
                        ownerReviewedDraft = false
                    )
                }
                onNotice("Task analyzed locally. Review risks and complete manually in browser.")
            }.onFailure { err ->
                if (isOwnerSessionUnauthorized(err)) onRequireSignedOutState()
                val msg = formatError(err, "Could not analyze task.")
                _state.update { it.copy(isAnalyzingTask = false, assistError = msg) }
                onNotice(msg)
            }
        }
    }

    private fun isOwnerSessionUnauthorized(err: Throwable): Boolean {
        val apiEx = err as? BackendApiException ?: return false
        return apiEx.httpCode == 401 &&
            apiEx.code != "MICROWORKER_UNAUTHORIZED" &&
            apiEx.code != "MCP_UNAUTHORIZED"
    }

    private fun classifyRestAuthStatus(
        notConfigured: Boolean,
        meConnected: Boolean,
        meError: Throwable?
    ): Pair<MicroworkerRestAuthStatus, String?> {
        if (notConfigured) {
            return MicroworkerRestAuthStatus.KeyNotSet to
                "Add MICROWORKER_API_KEY in Cloudflare Workers → Settings → Variables and Secrets, then tap Refresh."
        }
        if (meConnected && meError == null) {
            return MicroworkerRestAuthStatus.AuthVerified to null
        }
        if (meError == null) {
            return MicroworkerRestAuthStatus.NotTested to "Tap Refresh to verify live Microworker REST authentication."
        }
        val apiEx = meError as? BackendApiException
        return when {
            apiEx?.code == "MICROWORKER_UNAUTHORIZED" || apiEx?.code == "MICROWORKER_FORBIDDEN" ->
                MicroworkerRestAuthStatus.AuthRejected to
                    "Check that MICROWORKER_API_KEY on the Worker is valid, active, and has Read scope at microworker.app/developers/."
            apiEx?.httpCode == 401 ->
                MicroworkerRestAuthStatus.AuthRejected to
                    "Your ACI owner session expired. Sign in again in Settings."
            apiEx?.httpCode in listOf(502, 503, 504) ||
                apiEx?.code == "MICROWORKER_TIMEOUT" ||
                apiEx?.code == "MICROWORKER_UPSTREAM_ERROR" ||
                meError is java.io.IOException ->
                MicroworkerRestAuthStatus.UpstreamUnavailable to
                    "Microworker upstream or network is unreachable right now. Wait a moment and tap Refresh."
            else ->
                MicroworkerRestAuthStatus.Error to
                    "Inspect the error above and confirm the deployed Worker includes /v1/microworker/* routes."
        }
    }

    private fun formatError(err: Throwable, fallback: String): String {
        val apiEx = err as? BackendApiException
        val retryHint = apiEx?.retryAfterSeconds?.takeIf { it > 0 }?.let { " Retry after ${it}s." }.orEmpty()
        return (apiEx?.message ?: err.localizedMessage ?: fallback) + retryHint
    }
}
