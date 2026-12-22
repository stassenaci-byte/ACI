package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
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
import com.example.core.network.checkImprovementCi
import com.example.core.network.checkImprovementGitHub
import com.example.core.network.createImprovementMission
import com.example.core.network.decideImprovementProposal
import com.example.core.network.fetchImprovementMetrics
import com.example.core.network.fetchImprovementProposalDetail
import com.example.core.network.fetchImprovementStatus
import com.example.core.network.generateImprovementCode
import com.example.core.network.pauseImprovementMission
import com.example.core.network.repairImprovementProposal
import com.example.core.network.searchImprovementLearning
import com.example.core.network.submitImprovementPr
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.SelfImprovementUiState
import com.example.ui.screens.DevelopmentPartnerScreen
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
@Config(sdk = [35])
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
                    onCreateMission = { _, _, _ -> },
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

    @Test
    fun operationalEndpointsAndPatchMapping_sendAuthenticatedRequestsAndParseResponses() = runTest(testDispatcher) {
        val requests = mutableListOf<String>()
        val gateway = createMockGateway(this) { req ->
            requests.add("${req.method} ${req.url.encodedPath}")
            when {
                req.url.encodedPath.endsWith("/github/check") -> 200 to """
                    { "connected": true, "repo": "stassenaci-byte/ACI", "defaultBranch": "main", "permissions": { "pull": true, "push": true, "admin": false } }
                """.trimIndent()
                req.url.encodedPath.endsWith("/metrics") -> 200 to """
                    { "current": { "computed_at": 1700000000000, "implementation_coverage_pct": 88.0, "verified_operational_pct": 12.0, "backlog_count": 4, "test_success_rate": 95.0, "pr_merge_rate": 0.0, "defect_escape_rate": 0.0 }, "history": [] }
                """.trimIndent()
                req.url.encodedPath.endsWith("/generate") -> 200 to """
                    { "codeChangeId": "cc-1", "branchName": "aci-improve/fix-1", "safetyStatus": "passed", "aiUsed": true, "findings": [] }
                """.trimIndent()
                req.url.encodedPath.endsWith("/submit-pr") -> 201 to """
                    { "branchName": "aci-improve/fix-1", "commitSha": "abc123def456", "prNumber": 42, "prUrl": "https://github.com/stassenaci-byte/ACI/pull/42" }
                """.trimIndent()
                req.url.encodedPath.endsWith("/check-ci") -> 200 to """
                    { "branchName": "aci-improve/fix-1", "prNumber": 42, "prUrl": "https://github.com/stassenaci-byte/ACI/pull/42", "headSha": "abc123", "overallStatus": "failed", "failingStepSummary": "Unit tests failed", "failedJobs": [{ "runId": 10, "jobId": 20, "jobName": "backend-tests", "failedSteps": ["npm test"], "logExcerpt": "AssertionError" }] }
                """.trimIndent()
                req.url.encodedPath.endsWith("/repair") -> 200 to """
                    { "outcome": "repaired", "attemptNumber": 1, "maxRetries": 2, "diagnosis": "Fixed null check", "branchName": "aci-improve/fix-1", "commitSha": "def789", "prNumber": 42, "prUrl": "https://github.com/stassenaci-byte/ACI/pull/42" }
                """.trimIndent()
                req.url.encodedPath.endsWith("/missions") && req.method == "POST" -> 201 to """
                    { "mission": { "id": "m-learn", "title": "Learn", "objective": "Capture outcome", "status": "active", "priority": 70, "concurrency_limit": 1, "max_retries": 2 } }
                """.trimIndent()
                else -> 200 to """
                    {
                      "proposal": { "id": "p-99", "title": "Guard timeout", "status": "pr_open" },
                      "code_patches": [{ "id": "pt-1", "code_change_id": "cc-1", "file_path": "backend/src/helper.ts", "action": "update", "content_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "byte_size": 42, "content_preview": "export const t = 0;" }],
                      "code_changes": [],
                      "test_runs": [],
                      "repair_attempts": [],
                      "approvals": []
                    }
                """.trimIndent()
            }
        }

        val gh = gateway.checkImprovementGitHub("https://aci-test.workers.dev", 30).getOrThrow()
        assertTrue(gh.connected)
        assertTrue(gh.canPush)
        assertEquals("stassenaci-byte/ACI", gh.repo)

        val metrics = gateway.fetchImprovementMetrics("https://aci-test.workers.dev", 30).getOrThrow()
        assertEquals(88.0, metrics.implementationCoveragePct, 0.01)

        val gen = gateway.generateImprovementCode("https://aci-test.workers.dev", 30, "p-99").getOrThrow()
        assertEquals("passed", gen.safetyStatus)

        val pr = gateway.submitImprovementPr("https://aci-test.workers.dev", 30, "p-99").getOrThrow()
        assertEquals(42, pr.prNumber)

        val ci = gateway.checkImprovementCi("https://aci-test.workers.dev", 30, "p-99").getOrThrow()
        assertEquals("failed", ci.overallStatus)
        assertEquals("Unit tests failed", ci.failingStepSummary)

        val repair = gateway.repairImprovementProposal("https://aci-test.workers.dev", 30, "p-99").getOrThrow()
        assertEquals("repaired", repair.outcome)

        val detail = gateway.fetchImprovementProposalDetail("https://aci-test.workers.dev", 30, "p-99").getOrThrow()
        assertEquals(1, detail.codePatches.size)
        assertEquals("backend/src/helper.ts", detail.codePatches[0].filePath)

        val mission = gateway.createImprovementMission("https://aci-test.workers.dev", 30, "Learn", "Capture outcome", "p-99", "learn").getOrThrow()
        assertEquals("m-learn", mission.id)

        assertTrue(requests.contains("POST /v1/improvements/github/check"))
        assertTrue(requests.contains("GET /v1/improvements/metrics"))
        assertTrue(requests.contains("POST /v1/improvements/proposals/p-99/generate"))
        assertTrue(requests.contains("POST /v1/improvements/proposals/p-99/submit-pr"))
        assertTrue(requests.contains("POST /v1/improvements/proposals/p-99/check-ci"))
        assertTrue(requests.contains("POST /v1/improvements/proposals/p-99/repair"))
        assertTrue(requests.contains("GET /v1/improvements/proposals/p-99"))
        assertTrue(requests.contains("POST /v1/improvements/missions"))
    }

    @Test
    fun failClosedCiAndHardeningPatchFields_parseHonestly() = runTest(testDispatcher) {
        val gateway = createMockGateway(this) { req ->
            when {
                req.url.encodedPath.endsWith("/check-ci") -> 200 to """
                    {
                      "branchName": "aci-improve/fix-ci",
                      "prNumber": 88,
                      "headSha": "deadbeef",
                      "overallStatus": "indeterminate",
                      "failingStepSummary": "CI result pagination was incomplete; cannot mark passing.",
                      "failedJobs": [],
                      "requiredChecks": { "status": "configured", "contexts": ["unit", "security"], "missing": ["security"] },
                      "incomplete": true,
                      "apiErrors": ["Workflow API timeout"],
                      "workflowJobsChecked": 2
                    }
                """.trimIndent()
                else -> 200 to """
                    {
                      "proposal": { "id": "p-hard", "title": "Harden CI", "status": "awaiting_approval" },
                      "code_patches": [{
                        "id": "pt-h1",
                        "code_change_id": "cc-h1",
                        "file_path": "backend/src/ci.ts",
                        "action": "update",
                        "base_commit_sha": "base1234567",
                        "expected_branch_head_sha": "head9876543",
                        "content_sha256": "abc123",
                        "byte_size": 128,
                        "content_preview": "export const strict = true;"
                      }],
                      "code_changes": [],
                      "test_runs": [],
                      "repair_attempts": [],
                      "approvals": []
                    }
                """.trimIndent()
            }
        }

        val ci = gateway.checkImprovementCi("https://aci-test.workers.dev", 30, "p-hard").getOrThrow()
        assertEquals("indeterminate", ci.overallStatus)
        assertTrue(ci.incomplete)
        assertEquals("configured", ci.requiredChecksStatus)
        assertEquals(listOf("security"), ci.missingRequiredChecks)
        assertEquals(listOf("Workflow API timeout"), ci.apiErrors)
        assertEquals(2, ci.workflowJobsChecked)

        val detail = gateway.fetchImprovementProposalDetail("https://aci-test.workers.dev", 30, "p-hard").getOrThrow()
        assertEquals("base1234567", detail.codePatches[0].baseCommitSha)
        assertEquals("head9876543", detail.codePatches[0].expectedBranchHeadSha)
    }

    @Test
    fun unauthorizedResponse_surfacesHonestErrorWithoutFakeSuccess() = runTest(testDispatcher) {
        val gateway = createMockGateway(this) { _ ->
            401 to """{ "error": { "code": "UNAUTHORIZED", "message": "Session expired." } }"""
        }
        val res = gateway.fetchImprovementStatus("https://aci-test.workers.dev", 30)
        assertTrue(res.isFailure)
        assertTrue((res.exceptionOrNull()?.message ?: "").contains("expired", ignoreCase = true))
    }
    @Test
    fun developmentPartnerScreen_canCheckAndInspectConfiguredGitHubRepository() {
        var checkClicked = false
        var scanClicked = false
        var openEngineClicked = false

        composeRule.setContent {
            AciTheme {
                DevelopmentPartnerScreen(
                    onStartPartnership = {},
                    onOpenSelfImprovement = { openEngineClicked = true },
                    githubConfigured = true,
                    githubRepo = "stassenaci-byte/ACI",
                    onCheckGitHub = { checkClicked = true },
                    onScanRepository = { scanClicked = true }
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("Repository access is configured for stassenaci-byte/ACI. Check the live connection before scanning.")
            .assertIsDisplayed()
        composeRule.onNodeWithTag("development_partner_check_github").performClick()
        composeRule.onNodeWithTag("development_partner_scan_repository").performClick()
        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("open_partnership_engine"))
        composeRule.onNodeWithTag("open_partnership_engine").performClick()

        assertTrue(checkClicked)
        assertTrue(scanClicked)
        assertTrue(openEngineClicked)
    }

    @Test
    fun developmentPartnerScreen_blocksRepositoryScanUntilGitHubIsConfigured() {
        var scanClicked = false
        composeRule.setContent {
            AciTheme {
                DevelopmentPartnerScreen(
                    onStartPartnership = {},
                    onOpenSelfImprovement = {},
                    githubConfigured = false,
                    githubMissing = listOf("GITHUB_TOKEN", "GITHUB_REPO"),
                    onScanRepository = { scanClicked = true }
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText(
            "GitHub access is not configured yet. The ACI Worker is missing: GITHUB_TOKEN, GITHUB_REPO. Store the token only as a Cloudflare Worker Secret; never paste it into this app or chat."
        ).assertIsDisplayed()
        composeRule.onNodeWithTag("development_partner_scan_repository").assertIsNotEnabled()
        assertFalse(scanClicked)
    }

}
