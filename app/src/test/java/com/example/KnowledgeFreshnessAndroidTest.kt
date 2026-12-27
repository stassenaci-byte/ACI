package com.example

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.model.FreshnessCounts
import com.example.core.model.ImprovementCodeChangeItem
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.KnowledgeFreshnessState
import com.example.core.model.KnowledgeFreshnessStatus
import com.example.core.model.KnowledgeFreshnessUiState
import com.example.core.model.KnowledgeRetrievalLogItem
import com.example.core.model.KnowledgeVersionItem
import com.example.core.model.LiveRetrievalOutcome
import com.example.core.model.LiveRetrievedKnowledgeItem
import com.example.core.model.MemoryVerificationState
import com.example.core.model.PersistentMemoryItem
import com.example.core.model.PersistentMemoryType
import com.example.ui.MemoryTelemetryState
import com.example.ui.PersistentMemoryUiState
import com.example.ui.SelfImprovementUiState
import com.example.ui.screens.KnowledgeScreen
import com.example.ui.screens.SelfImprovementScreen
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class KnowledgeFreshnessAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun knowledgeScreen_rendersFreshnessCardClockCountsLiveResultsAndWarnings() {
        var retrievedClicked = false
        var refreshOutdatedClicked = false
        val freshnessState = KnowledgeFreshnessUiState(
            liveQuery = "EUR USD rate",
            status = KnowledgeFreshnessStatus(
                currentUtcTime = "2026-12-24T15:00:00Z",
                currentDateUtc = "2026-12-24",
                currentEpochMs = 1798124400000L,
                counts = FreshnessCounts(
                    currentVerified = 4,
                    validOlder = 2,
                    potentiallyOutdated = 1,
                    unverified = 3,
                    contradicted = 1,
                    total = 11
                ),
                recentLogs = listOf(
                    KnowledgeRetrievalLogItem(
                        id = "log-1",
                        query = "latest release",
                        sourceId = "github_releases",
                        status = "failed",
                        errorMessage = "HTTP 503 upstream",
                        retrievedAtMillis = 1798124300000L
                    )
                )
            ),
            lastRetrieval = LiveRetrievalOutcome(
                query = "EUR USD rate",
                currentUtcTime = "2026-12-24T15:00:00Z",
                isTimeSensitive = true,
                disclosure = "1 free source responded.",
                quarantinedCount = 1,
                succeededCount = 1,
                failedCount = 0,
                items = listOf(
                    LiveRetrievedKnowledgeItem(
                        sourceId = "frankfurter_fx",
                        sourceName = "Frankfurter FX",
                        sourceTier = "official_registry",
                        reliabilityScore = 90,
                        title = "EUR to USD Reference Rate",
                        summary = "1 EUR = 1.095 USD",
                        sourceUrl = "https://api.frankfurter.app/latest?from=EUR&to=USD",
                        retrievedAtMillis = 1798124400000L,
                        confidence = 90,
                        freshnessStatus = KnowledgeFreshnessState.CurrentVerified
                    )
                )
            )
        )

        val connected = BackendConnectionState.Connected(
            endpointUrl = "https://aci.example.workers.dev",
            latencyMs = 42L,
            workerVersion = "0.1.0",
            d1Ready = true,
            r2Ready = false,
            checkedAtMillis = 1798124400000L
        )
        composeRule.setContent {
            AciTheme {
                KnowledgeScreen(
                    connectionState = connected,
                    memoryState = MemoryTelemetryState(),
                    stagedFileCount = 0,
                    sessionTurnCount = 2,
                    onRefreshMemory = {},
                    onNavigateToSettings = {},
                    knowledgeFreshnessState = freshnessState,
                    onRunLiveRetrieval = { retrievedClicked = true },
                    onRefreshOutdatedKnowledge = { refreshOutdatedClicked = true }
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithTag("knowledge_utc_clock").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("UTC 2026-12-24T15:00:00Z", substring = true).assertIsDisplayed()
        composeRule.onNodeWithText("CURRENT", substring = true).assertIsDisplayed()
        composeRule.onNodeWithText("OUTDATED", substring = true).assertIsDisplayed()
        composeRule.onNodeWithText("CONFLICT", substring = true).assertIsDisplayed()
        composeRule.onNodeWithTag("knowledge_live_retrieve_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.onNodeWithTag("knowledge_refresh_outdated_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.onNodeWithText("1 EUR = 1.095 USD").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Recent Retrieval Warnings (1)").performScrollTo().assertIsDisplayed()
        composeRule.waitForIdle()

        assertTrue(retrievedClicked)
        assertTrue(refreshOutdatedClicked)
    }

    @Test
    fun knowledgeScreen_opensRevisionHistoryDialogWithPriorVersions() {
        var openedItemId: String? = null
        val item = PersistentMemoryItem(
            id = "mem-42",
            memoryType = PersistentMemoryType.ProjectKnowledge,
            title = "TypeScript latest release",
            content = "TypeScript 5.8.2",
            sourceUrl = "https://registry.npmjs.org/typescript/latest",
            confidence = 94,
            verificationStatus = MemoryVerificationState.Verified,
            freshnessStatus = KnowledgeFreshnessState.CurrentVerified,
            revisionNumber = 2,
            updatedAtMillis = 1798124400000L
        )
        val versions = listOf(
            KnowledgeVersionItem(
                id = "v1",
                memoryItemId = "mem-42",
                revisionNumber = 1,
                title = "TypeScript latest release",
                content = "TypeScript 5.8.0",
                sourceType = "live_source",
                sourceUrl = "https://registry.npmjs.org/typescript/latest",
                confidence = 92,
                verificationStatus = "verified",
                freshnessStatus = KnowledgeFreshnessState.ValidOlder,
                changeReason = "Updated by official npm registry",
                createdAtMillis = 1798038000000L
            )
        )

        val connected = BackendConnectionState.Connected(
            endpointUrl = "https://aci.example.workers.dev",
            latencyMs = 42L,
            workerVersion = "0.1.0",
            d1Ready = true,
            r2Ready = false,
            checkedAtMillis = 1798124400000L
        )
        composeRule.setContent {
            var activeVersionTitle by remember { mutableStateOf<String?>(item.title) }
            AciTheme {
                KnowledgeScreen(
                    connectionState = connected,
                    memoryState = MemoryTelemetryState(),
                    stagedFileCount = 0,
                    sessionTurnCount = 0,
                    onRefreshMemory = {},
                    onNavigateToSettings = {},
                    persistentMemoryState = PersistentMemoryUiState(items = listOf(item)),
                    knowledgeFreshnessState = KnowledgeFreshnessUiState(
                        activeVersionTitle = activeVersionTitle,
                        activeVersions = versions
                    ),
                    onOpenMemoryVersions = { openedItemId = it.id },
                    onDismissMemoryVersions = { activeVersionTitle = null }
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("Revision History: TypeScript latest release").assertIsDisplayed()
        composeRule.onNodeWithText("TypeScript 5.8.0").assertIsDisplayed()
        composeRule.onNodeWithText("Close").performClick()
        composeRule.waitForIdle()

        composeRule.onNode(
            hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)
        ).performScrollToNode(hasTestTag("memory_history_button_mem-42"))
        composeRule.onNodeWithTag("memory_history_button_mem-42")
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertEquals("mem-42", openedItemId)
    }

    @Test
    fun selfImprovementScreen_requestRevisionAndCancelMissionInvokeCallbacks() {
        var recordedDecision: Triple<String, String, String?>? = null
        var cancelledMissionId: String? = null

        val connected = BackendConnectionState.Connected(
            endpointUrl = "https://aci.example.workers.dev",
            latencyMs = 42L,
            workerVersion = "0.1.0",
            d1Ready = true,
            r2Ready = false,
            checkedAtMillis = 1798124400000L
        )
        val proposal = ImprovementProposalItem(
            id = "prop-99",
            title = "Remove hardcoded cutoff date",
            category = "reliability",
            severity = "high",
            riskLevel = "low",
            status = "awaiting_approval",
            problemDescription = "Static cutoff text found.",
            proposedSolution = "Inject dynamic UTC clock.",
            expectedBenefits = "Always uses current system UTC date.",
            riskAssessment = "Low risk additive fix.",
            effortEstimate = "XS",
            acceptanceCriteria = "No static cutoff remains.",
            verificationMethod = "Unit tests",
            priorityScore = 90,
            impactScore = 88
        )
        val detail = ImprovementProposalDetail(
            proposal = proposal,
            codeChanges = listOf(
                ImprovementCodeChangeItem(
                    id = "cc-1",
                    branchName = "aci-improve/dynamic-clock",
                    baseBranch = "main",
                    prNumber = 12,
                    prUrl = "https://github.com/stassenaci-byte/ACI/pull/12",
                    diffSummary = "Injected dynamic UTC clock into system prompt.",
                    safetyCheckStatus = "passed",
                    generatedByProvider = "gemini"
                )
            )
        )
        val mission = ImprovementMissionItem(
            id = "mission-7",
            title = "Continuous freshness check",
            objective = "Monitor live retrieval health",
            status = "active",
            priority = 80,
            concurrencyLimit = 1,
            maxRetries = 2,
            activeTaskCount = 1,
            updatedAtMillis = 1798124400000L
        )

        composeRule.setContent {
            var activeDetail by remember { mutableStateOf<ImprovementProposalDetail?>(detail) }
            AciTheme {
                SelfImprovementScreen(
                    connectionState = connected,
                    state = SelfImprovementUiState(
                        selectedDetail = activeDetail,
                        missions = listOf(mission)
                    ),
                    onRefresh = {},
                    onRunAnalysis = {},
                    onOpenProposal = {},
                    onDismissProposal = { activeDetail = null },
                    onPlanProposal = {},
                    onDecideProposal = { id, decision, note ->
                        recordedDecision = Triple(id, decision, note)
                    },
                    onCreateMission = { _, _, _ -> },
                    onPauseMission = {},
                    onResumeMission = {},
                    onStepMission = {},
                    onCancelMission = { cancelledMissionId = it },
                    onLearningQueryChange = {},
                    onSearchLearning = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("https://github.com/stassenaci-byte/ACI/pull/12")
            .performScrollTo()
            .assertIsDisplayed()
        composeRule.onNodeWithTag("si_request_changes_button").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_revision_note_input")
            .performScrollTo()
            .performTextInput("Add edge-case test for empty API response")
        composeRule.onNodeWithTag("si_submit_revision_button")
            .performScrollTo()
            .performClick()
        composeRule.waitForIdle()

        assertEquals("prop-99", recordedDecision?.first)
        assertEquals("request_changes", recordedDecision?.second)
        assertEquals("Add edge-case test for empty API response", recordedDecision?.third)

        // Dismiss dialog via state callback to verify Mission cancel button
        composeRule.onNodeWithText("Close").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_tab_missions").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_mission_cancel_mission-7")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()
        assertEquals("mission-7", cancelledMissionId)
    }
}
