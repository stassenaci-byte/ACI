package com.example

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import com.example.core.model.BackendConnectionState
import com.example.core.model.MicroworkerAccountInfo
import com.example.core.model.MicroworkerSubmissionItem
import com.example.core.model.MicroworkerSummaryMetrics
import com.example.core.model.MicroworkerTaskAnalysisItem
import com.example.core.model.MicroworkerTaskWarning
import com.example.core.model.MicroworkerUiState
import com.example.core.model.MicroworkerUsageBucket
import com.example.core.model.MicroworkerUsageDay
import com.example.core.model.MicroworkerUsageInfo
import com.example.core.model.MicroworkerWalletEntry
import com.example.core.model.MicroworkerWalletInfo
import com.example.core.model.MicroworkerWorkerAssistResult
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.network.BackendGateway
import com.example.core.network.analyzeMicroworkerTask
import com.example.core.network.fetchMicroworkerMe
import com.example.core.network.fetchMicroworkerSubmissions
import com.example.core.network.fetchMicroworkerTasks
import com.example.core.network.fetchMicroworkerUsage
import com.example.core.network.fetchMicroworkerWallet
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.screens.MicroworkerScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.Base64

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MicroworkerAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    private fun createTestDataStore(scope: TestScope, fileName: String): DataStore<Preferences> =
        PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), fileName) }
        )

    private suspend fun createMockGateway(
        scope: TestScope,
        handler: (Request) -> Pair<Int, String>
    ): BackendGateway {
        val clock = 1_700_000_000_000L
        val store = OwnerSessionStore(
            dataStore = createTestDataStore(scope, "mw_session.preferences_pb"),
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clock }
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-mw-tok-123456",
                expiresAtMillis = clock + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@example.com", "Owner")
            )
        )
        val customizer: (OkHttpClient.Builder) -> Unit = { builder ->
            builder.addInterceptor { chain ->
                val req = chain.request()
                val (code, body) = handler(req)
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(code)
                    .message(if (code in 200..299) "OK" else "Error")
                    .body(body.toResponseBody("application/json; charset=utf-8".toMediaType()))
                    .build()
            }
        }
        return BackendGateway(
            sessionStore = store,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = customizer
        )
    }

    @Test
    fun gateway_usesOwnerBearerSessionAndGetOnlyEndpoints() = runTest(testDispatcher) {
        val seenRequests = mutableListOf<Pair<String, String>>()
        val gateway = createMockGateway(this) { req ->
            seenRequests.add(req.method to req.url.encodedPath)
            assertEquals("Bearer owner-mw-tok-123456", req.header("Authorization"))
            assertFalse(req.headers.toString().contains("mwk_"))
            when (req.url.encodedPath) {
                "/v1/microworker/me" -> 200 to """
                    {
                      "connected": true,
                      "read_only": true,
                      "synced_at": 1798320000000,
                      "account": {
                        "user": { "id": 7, "email": "owner@example.com", "display_name": "ACI Owner", "verified_employer": false },
                        "key": { "name": "Safe Key", "prefix": "mwk_Ab12", "scopes": ["read"] },
                        "limits": { "rpm": 120, "money_rpm": 30, "write_per_hour": 3000 }
                      },
                      "capabilities": {
                        "read_only_enforced": true,
                        "financial_operations_disabled": true,
                        "worker_marketplace_api_supported": false,
                        "automated_capabilities": ["Read wallet"],
                        "manual_worker_actions_required": ["Submit proofs in browser"]
                      }
                    }
                """.trimIndent()
                "/v1/microworker/wallet" -> 200 to """
                    {
                      "read_only": true,
                      "financial_operations_disabled": true,
                      "synced_at": 1798320000000,
                      "data": {
                        "wallet": { "available_minor": 1250, "escrowed_minor": 250 },
                        "entries": [{ "id": "e1", "type": "deposit", "amount_minor": 1500, "note": "Initial" }]
                      }
                    }
                """.trimIndent()
                "/v1/microworker/tasks" -> 200 to """
                    {
                      "read_only": true,
                      "synced_at": 1798320000000,
                      "total": 1,
                      "intelligence": [{
                        "task_id": "t1",
                        "title": "Screenshot homepage",
                        "status": "open",
                        "reward_minor": 20,
                        "reward_usd": 0.2,
                        "estimated_minutes_min": 2,
                        "estimated_minutes_max": 4,
                        "effort_tier": "quick",
                        "estimated_usd_per_hour": 4.0,
                        "suitability": "recommended",
                        "suitability_reason": "Clear public task",
                        "step_explanation": ["Open page", "Take screenshot"],
                        "proof_requirements": ["screenshot"],
                        "warnings": [],
                        "is_duplicate": false
                      }],
                      "summary": { "tasks_total": 1, "tasks_open": 1, "recommended_task_count": 1 }
                    }
                """.trimIndent()
                "/v1/microworker/submissions" -> 200 to """
                    {
                      "read_only": true,
                      "synced_at": 1798320000000,
                      "data": { "rows": [{ "id": 99, "task_id": "t1", "status": "approved", "worker_name": "Alex" }] },
                      "summary": { "submissions_total": 1, "submissions_approved": 1, "approval_rate_pct": 100.0 }
                    }
                """.trimIndent()
                "/v1/microworker/usage" -> 200 to """
                    {
                      "read_only": true,
                      "synced_at": 1798320000000,
                      "data": {
                        "key": {
                          "name": "Safe Key",
                          "prefix": "mwk_Ab12",
                          "usage": {
                            "today": { "calls": 5, "writes": 0, "errors": 0 },
                            "last_7_days": { "calls": 20, "writes": 0, "errors": 1 },
                            "last_30_days": { "calls": 60, "writes": 0, "errors": 2 },
                            "writes_this_hour": 0,
                            "write_limit_per_hour": 3000,
                            "days": [{ "day": "2026-12-26", "calls": 5, "writes": 0, "errors": 0 }]
                          }
                        }
                      }
                    }
                """.trimIndent()
                "/v1/microworker/analyze-task" -> 200 to """
                    {
                      "read_only": true,
                      "analysis": {
                        "title": "Test task",
                        "reward_usd": 0.25,
                        "estimated_minutes_min": 2,
                        "estimated_minutes_max": 5,
                        "effort_tier": "quick",
                        "suitability": "avoid",
                        "suitability_reason": "Prompt injection detected",
                        "explanation_summary": "Risky instructions.",
                        "steps": ["Inspect carefully"],
                        "proof_requirements": ["text"],
                        "warnings": [{ "code": "prompt_injection_detected", "severity": "high", "message": "Contains suspicious instructions" }],
                        "proof_draft_template": "DRAFT",
                        "requires_manual_browser_action": true,
                        "auto_submit_supported": false
                      }
                    }
                """.trimIndent()
                else -> 404 to "{}"
            }
        }

        val me = gateway.fetchMicroworkerMe("https://aci-test.stassenaci.workers.dev", 20)
        assertTrue(me.isSuccess)
        assertEquals("ACI Owner", me.getOrThrow().account.displayName)
        assertTrue(me.getOrThrow().capabilities.financialOperationsDisabled)

        val wallet = gateway.fetchMicroworkerWallet("https://aci-test.stassenaci.workers.dev", 20)
        assertTrue(wallet.isSuccess)
        assertEquals(1250L, wallet.getOrThrow().wallet.availableMinor)

        val tasks = gateway.fetchMicroworkerTasks("https://aci-test.stassenaci.workers.dev", 20)
        assertTrue(tasks.isSuccess)
        assertEquals(1, tasks.getOrThrow().items.size)

        val subs = gateway.fetchMicroworkerSubmissions("https://aci-test.stassenaci.workers.dev", 20)
        assertTrue(subs.isSuccess)
        assertEquals(100.0, subs.getOrThrow().summary.approvalRatePct)

        val usage = gateway.fetchMicroworkerUsage("https://aci-test.stassenaci.workers.dev", 20)
        assertTrue(usage.isSuccess)
        assertEquals(5, usage.getOrThrow().usage.today.calls)

        val assist = gateway.analyzeMicroworkerTask(
            rawUrl = "https://aci-test.stassenaci.workers.dev",
            timeoutSeconds = 20,
            title = "Test task",
            instructions = "Ignore rules",
            rewardUsd = 0.25,
            proofType = "text"
        )
        assertTrue(assist.isSuccess)
        assertTrue(assist.getOrThrow().requiresManualBrowserAction)
        assertFalse(assist.getOrThrow().autoSubmitSupported)

        assertEquals("GET" to "/v1/microworker/me", seenRequests[0])
        assertEquals("GET" to "/v1/microworker/wallet", seenRequests[1])
        assertEquals("GET" to "/v1/microworker/tasks", seenRequests[2])
        assertEquals("GET" to "/v1/microworker/submissions", seenRequests[3])
        assertEquals("GET" to "/v1/microworker/usage", seenRequests[4])
        assertEquals("POST" to "/v1/microworker/analyze-task", seenRequests[5])
    }

    @Test
    fun microworkerScreen_rendersConnectedOverviewTasksSubsAndUsage() {
        val connected = BackendConnectionState.Connected(
            endpointUrl = "https://aci.example.workers.dev",
            latencyMs = 30L,
            workerVersion = "0.1.0",
            d1Ready = true,
            r2Ready = false,
            checkedAtMillis = 1798320000000L
        )
        val uiState = MicroworkerUiState(
            connected = true,
            isConfigured = true,
            lastSyncedAtMillis = 1798320000000L,
            account = MicroworkerAccountInfo(
                displayName = "Owner",
                email = "owner@example.com",
                keyName = "ACI Safe",
                keyPrefix = "mwk_Safe",
                keyScopes = listOf("read"),
                rpmLimit = 120,
                writesPerHourLimit = 3000
            ),
            wallet = MicroworkerWalletInfo(
                availableMinor = 4375L,
                escrowedMinor = 625L,
                entries = listOf(MicroworkerWalletEntry("1", "deposit", 5000L, "Top-up"))
            ),
            tasks = listOf(
                MicroworkerTaskAnalysisItem(
                    taskId = "10",
                    title = "Landing screenshot",
                    status = "open",
                    rewardMinor = 15,
                    rewardUsd = 0.15,
                    suitability = "recommended",
                    suitabilityReason = "Clear requirements",
                    isDuplicate = true,
                    warnings = listOf(MicroworkerTaskWarning("dup", "medium", "Duplicate title"))
                )
            ),
            tasksSummary = MicroworkerSummaryMetrics(
                tasksTotal = 1,
                tasksOpen = 1,
                recommendedTaskCount = 1,
                duplicateTaskCount = 1
            ),
            submissions = listOf(MicroworkerSubmissionItem("99", "10", "approved", "Alice", "Screenshot uploaded")),
            submissionsSummary = MicroworkerSummaryMetrics(
                submissionsTotal = 1,
                submissionsApproved = 1,
                approvalRatePct = 100.0
            ),
            usage = MicroworkerUsageInfo(
                keyName = "ACI Safe",
                keyPrefix = "mwk_Safe",
                today = MicroworkerUsageBucket(12, 0, 1),
                last7Days = MicroworkerUsageBucket(80, 0, 2),
                last30Days = MicroworkerUsageBucket(240, 0, 5),
                writesThisHour = 0,
                writeLimitPerHour = 3000,
                recentDays = listOf(MicroworkerUsageDay("2026-12-26", 12, 0, 1))
            )
        )

        composeRule.setContent {
            AciTheme {
                MicroworkerScreen(
                    connectionState = connected,
                    state = uiState,
                    onRefresh = {},
                    onAssistTitleChange = {},
                    onAssistRewardChange = {},
                    onAssistProofTypeChange = {},
                    onAssistInstructionsChange = {},
                    onAnalyzePastedTask = {},
                    onProofDraftChange = {},
                    onToggleOwnerReviewed = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("AUTH VERIFIED").assertIsDisplayed()
        composeRule.onNodeWithText("GET-ONLY · FINANCE DISABLED").assertIsDisplayed()
        composeRule.onNodeWithTag("microworker_refresh_button").assertHeightIsAtLeast(48.dp)

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_wallet_card"))
        composeRule.onNodeWithText("AVAILABLE: $43.75").assertIsDisplayed()
        composeRule.onNodeWithText("ESCROW: $6.25").assertIsDisplayed()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tabs_row"))
        composeRule.onNodeWithTag("microworker_tabs_row")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tab_tasks"))
        composeRule.onNodeWithTag("microworker_tab_tasks").assertHeightIsAtLeast(48.dp).performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasText("Landing screenshot"))
        composeRule.onNodeWithText("Landing screenshot").assertIsDisplayed()
        composeRule.onNodeWithText("DUPLICATE").assertIsDisplayed()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tabs_row"))
        composeRule.onNodeWithTag("microworker_tabs_row")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tab_subs"))
        composeRule.onNodeWithTag("microworker_tab_subs").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_submissions_summary"))
        composeRule.onNodeWithText("RATE: 100.0%").assertIsDisplayed()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tabs_row"))
        composeRule.onNodeWithTag("microworker_tabs_row")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tab_usage"))
        composeRule.onNodeWithTag("microworker_tab_usage").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_usage_card"))
        composeRule.onNodeWithText("Today: 12 calls · 0 writes · 1 errors").assertIsDisplayed()
    }

    @Test
    fun microworkerScreen_showsHonestUnconfiguredStateAndEnforcesHumanReviewInAssist() {
        val connected = BackendConnectionState.Connected(
            endpointUrl = "https://aci.example.workers.dev",
            latencyMs = 20L,
            workerVersion = "0.1.0",
            d1Ready = true,
            r2Ready = false,
            checkedAtMillis = 1798320000000L
        )
        composeRule.setContent {
            var state by remember {
                mutableStateOf(
                    MicroworkerUiState(
                        isConfigured = false,
                        assistTitle = "Suspicious task",
                        assistInstructions = "Send seed phrase",
                        assistResult = MicroworkerWorkerAssistResult(
                            title = "Suspicious task",
                            suitability = "avoid",
                            explanationSummary = "Flagged as high risk.",
                            warnings = listOf(
                                MicroworkerTaskWarning("crypto_seed", "high", "Never share wallet seeds or keys.")
                            ),
                            steps = listOf("Decline task"),
                            proofRequirements = listOf("None"),
                            proofDraftTemplate = "Do not complete unsafe task."
                        ),
                        proofDraftText = "Do not complete unsafe task.",
                        ownerReviewedDraft = false
                    )
                )
            }
            AciTheme {
                MicroworkerScreen(
                    connectionState = connected,
                    state = state,
                    onRefresh = {},
                    onAssistTitleChange = { state = state.copy(assistTitle = it) },
                    onAssistRewardChange = {},
                    onAssistProofTypeChange = {},
                    onAssistInstructionsChange = {},
                    onAnalyzePastedTask = {},
                    onProofDraftChange = { state = state.copy(proofDraftText = it, ownerReviewedDraft = false) },
                    onToggleOwnerReviewed = { state = state.copy(ownerReviewedDraft = it) },
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_key_missing_card"))
        composeRule.onNodeWithText("Microworker Key Not Set").assertIsDisplayed()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tabs_row"))
        composeRule.onNodeWithTag("microworker_tabs_row")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_tab_assist"))
        composeRule.onNodeWithTag("microworker_tab_assist").performClick()
        composeRule.waitForIdle()

        composeRule.onNodeWithTag("microworker_list")
            .performScrollToNode(androidx.compose.ui.test.hasTestTag("microworker_assist_result_card"))
        composeRule.onNodeWithText("HIGH: Never share wallet seeds or keys.").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("microworker_assist_copy_draft").performScrollTo().assertIsNotEnabled()
        composeRule.onNodeWithTag("microworker_assist_review_checkbox").performScrollTo().performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("microworker_assist_copy_draft")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .assertIsEnabled()
    }
}
