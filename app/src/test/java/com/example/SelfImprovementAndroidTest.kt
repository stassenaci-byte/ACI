package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import com.example.core.model.BackendConnectionState
import com.example.core.model.ImprovementCapabilityItem
import com.example.core.model.ImprovementMetricsSummary
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.ImprovementReadinessStatus
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.network.BackendGateway
import com.example.core.network.decideImprovementProposal
import com.example.core.network.fetchImprovementStatus
import com.example.core.network.pauseImprovementMission
import com.example.core.network.searchImprovementLearning
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.SelfImprovementUiState
import com.example.ui.screens.SelfImprovementScreen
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
class SelfImprovementAndroidTest {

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
            dataStore = createTestDataStore(scope, "si_session.preferences_pb"),
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clock }
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-tok-test-12345678",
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
    fun fetchStatus_parsesHonestSplitAndUnconfiguredGitHub() = runTest(testDispatcher) {
        var authHeaderSeen: String? = null
        val gateway = createMockGateway(this) { req ->
            authHeaderSeen = req.header("Authorization")
            200 to """
                {
                  "engine_version": "1.0.0",
                  "ai": { "provider": "gemini", "configured": true, "model": "gemini-3.5-flash-lite", "operational_verified": false, "note": "Not live verified" },
                  "github": { "configured": false, "repo": null, "base_branch": "main", "missing": ["GITHUB_TOKEN", "GITHUB_REPO"] },
                  "audit_chain_valid": true,
                  "audit_event_count": 4,
                  "active_missions": 1,
                  "total_missions": 2,
                  "capability_count": 7,
                  "metrics": {
                    "computed_at": 1700000000000,
                    "implementation_coverage_pct": 85.7,
                    "verified_operational_pct": 14.3,
                    "backlog_count": 3,
                    "test_success_rate": 100.0
                  }
                }
            """.trimIndent()
        }

        val result = gateway.fetchImprovementStatus("https://aci-test.workers.dev", 30)
        assertTrue(result.isSuccess)
        assertEquals("Bearer owner-tok-test-12345678", authHeaderSeen)
        val status = result.getOrThrow()
        assertFalse(status.githubConfigured)
        assertTrue(status.aiConfigured)
        assertFalse(status.aiOperationalVerified)
        assertEquals(85.7, status.metrics.implementationCoveragePct, 0.01)
        assertEquals(14.3, status.metrics.verifiedOperationalPct, 0.01)
    }

    @Test
    fun decidePauseAndSearchLearning_sendAuthenticatedRequests() = runTest(testDispatcher) {
        val paths = mutableListOf<String>()
        val gateway = createMockGateway(this) { req ->
            paths.add("${req.method} ${req.url.encodedPath}")
            when {
                req.url.encodedPath.endsWith("/decision") -> 200 to """
                    { "approval_id": "ap-1", "proposal": { "id": "p-1", "title": "Fix bug", "status": "approved" } }
                """.trimIndent()
                req.url.encodedPath.endsWith("/pause") -> 200 to """
                    { "mission": { "id": "m-1", "title": "Mission 1", "objective": "Obj", "status": "paused" } }
                """.trimIndent()
                else -> 200 to """
                    { "query": "auth", "records": [{ "id": "l-1", "record_type": "lesson", "title": "Always require auth", "summary": "Checked 401.", "confidence": 0.9 }] }
                """.trimIndent()
            }
        }

        assertEquals("approved", gateway.decideImprovementProposal("https://aci-test.workers.dev", 30, "p-1", "approved").getOrThrow().status)
        assertEquals("paused", gateway.pauseImprovementMission("https://aci-test.workers.dev", 30, "m-1").getOrThrow().status)
        assertEquals(1, gateway.searchImprovementLearning("https://aci-test.workers.dev", 30, "auth").getOrThrow().size)
        assertTrue(paths.contains("POST /v1/improvements/proposals/p-1/decision"))
        assertTrue(paths.contains("POST /v1/improvements/missions/m-1/pause"))
        assertTrue(paths.contains("GET /v1/improvements/learning"))
    }

    @Test
    fun selfImprovementScreen_rendersHonestMetricsTabsAndActions() {
        var scanClicked = false
        var pauseClicked = false
        val uiState = SelfImprovementUiState(
            status = ImprovementReadinessStatus(
                githubConfigured = false,
                aiConfigured = true,
                auditChainValid = true,
                metrics = ImprovementMetricsSummary(
                    implementationCoveragePct = 71.0,
                    verifiedOperationalPct = 0.0,
                    backlogCount = 2,
                    testSuccessRate = 100.0
                )
            ),
            proposals = listOf(
                ImprovementProposalItem(
                    id = "prop-1",
                    title = "Add regression test",
                    category = "testing",
                    severity = "high",
                    riskLevel = "low",
                    status = "awaiting_approval",
                    problemDescription = "Coverage gap.",
                    proposedSolution = "Add unit tests.",
                    expectedBenefits = "Higher confidence.",
                    riskAssessment = "Low risk.",
                    effortEstimate = "S",
                    acceptanceCriteria = "Tests pass.",
                    verificationMethod = "npm test",
                    priorityScore = 88,
                    impactScore = 80
                )
            ),
            missions = listOf(
                ImprovementMissionItem(
                    id = "m-1",
                    title = "Quality Mission",
                    objective = "Harden tests",
                    status = "active",
                    priority = 70,
                    concurrencyLimit = 1,
                    maxRetries = 2,
                    activeTaskCount = 0
                )
            ),
            capabilities = listOf(
                ImprovementCapabilityItem(
                    id = "c-1",
                    capabilityKey = "github_ci_integration",
                    domain = "autonomy",
                    name = "GitHub CI Integration",
                    status = "blocked",
                    notes = "GITHUB_TOKEN not configured."
                )
            )
        )

        composeRule.setContent {
            AciTheme {
                SelfImprovementScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.workers.dev",
                        latencyMs = 42L,
                        workerVersion = "0.1.0",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1_700_000_000_000L
                    ),
                    state = uiState,
                    onRefresh = {},
                    onRunAnalysis = { scanClicked = true },
                    onOpenProposal = {},
                    onDismissProposal = {},
                    onPlanProposal = {},
                    onDecideProposal = { _, _, _ -> },
                    onCreateMission = { _, _ -> },
                    onPauseMission = { pauseClicked = true },
                    onResumeMission = {},
                    onStepMission = {},
                    onLearningQueryChange = {},
                    onSearchLearning = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("GITHUB UNCONFIGURED").assertIsDisplayed()
        composeRule.onNodeWithText("AUDIT INTACT").assertIsDisplayed()
        composeRule.onNodeWithText("71%").assertIsDisplayed()
        composeRule.onNodeWithText("0%").assertIsDisplayed()
        composeRule.onNodeWithTag("si_analyze_button").performClick()
        assertTrue(scanClicked)

        composeRule.onNodeWithTag("si_list").performScrollToNode(hasTestTag("si_tab_missions"))
        composeRule.onNodeWithTag("si_tab_missions").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_list").performScrollToNode(hasTestTag("si_mission_pause_m-1"))
        composeRule.onNodeWithTag("si_mission_pause_m-1").performClick()
        assertTrue(pauseClicked)
    }
}
