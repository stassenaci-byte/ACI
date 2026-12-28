package com.example

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.model.ImprovementDependencyGraphSummary
import com.example.core.model.ImprovementEpistemicMemorySummary
import com.example.core.model.ImprovementImpactSummary
import com.example.core.model.ImprovementIntelligenceSummary
import com.example.core.model.ImprovementPipelineReport
import com.example.core.model.ImprovementPipelineStageItem
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.ImprovementReadinessStatus
import com.example.core.network.ImprovementIntelligenceResponse
import com.example.core.network.ImprovementPipelineResponse
import com.example.ui.SelfImprovementUiState
import com.example.ui.screens.SelfImprovementScreen
import com.example.ui.theme.AciTheme
import com.squareup.moshi.Moshi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SelfImprovement250AndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val connectedState = BackendConnectionState.Connected(
        endpointUrl = "https://aci-test.workers.dev",
        latencyMs = 28L,
        workerVersion = "2.0.0",
        d1Ready = true,
        r2Ready = true,
        checkedAtMillis = 1_700_000_000_000L
    )

    @Test
    fun selfImprovementScreen_displaysIntelligenceCardAndTenStagePipelineAudit() {
        var pipelineClickedForId: String? = null

        val proposal = ImprovementProposalItem(
            id = "p-250",
            title = "Cross-layer contract check",
            category = "reliability",
            severity = "high",
            riskLevel = "medium",
            status = "awaiting_approval",
            problemDescription = "Route contract drift possible.",
            proposedSolution = "Add cross-layer dependency audit.",
            expectedBenefits = "Prevents API breaks.",
            riskAssessment = "Medium risk.",
            effortEstimate = "S",
            acceptanceCriteria = "10-stage pipeline passes.",
            verificationMethod = "npm --prefix backend test",
            priorityScore = 85,
            impactScore = 88,
            targetFiles = listOf("backend/src/routes/improvements.ts")
        )

        val intel = ImprovementIntelligenceSummary(
            engineVersion = "2.0.0",
            worthwhilePriorityThreshold = 45,
            dependencyGraph = ImprovementDependencyGraphSummary(
                totalFiles = 42,
                edgeCount = 67,
                backendRoutes = 18,
                androidConsumers = 15,
                crossLayerLinks = 12,
                securitySensitiveFiles = 5,
                untestedSourceFiles = 4
            ),
            epistemicMemory = ImprovementEpistemicMemorySummary(
                total = 14,
                verifiedFacts = 6,
                hypotheses = 3,
                historical = 2,
                failedAssumptions = 2,
                ownerDecisions = 1,
                staleCount = 1
            ),
            safetyPrecisionPct = 100.0,
            safetyRecallPct = 100.0,
            safetyF1Pct = 100.0,
            safetyTotalCases = 12,
            googleDriveRequired = false
        )

        val pipeline = ImprovementPipelineReport(
            proposalId = "p-250",
            executionMode = "deterministic_static",
            overallStatus = "blocked",
            stages = listOf(
                ImprovementPipelineStageItem("researcher", 1, "passed", "Graph scanned"),
                ImprovementPipelineStageItem("architect", 2, "passed", "Impact calculated"),
                ImprovementPipelineStageItem("acceptance_verifier", 9, "blocked", "Non-code failure detected")
            ),
            impact = ImprovementImpactSummary(
                blastRadiusScore = 62,
                riskTier = "high",
                crossLayerApiCount = 3,
                overlappingMissionCount = 1
            ),
            failureCategory = "permissions",
            codeFixable = false,
            selectedStrategy = null
        )

        composeRule.setContent {
            var currentDetail by androidx.compose.runtime.remember {
                androidx.compose.runtime.mutableStateOf<ImprovementProposalDetail?>(ImprovementProposalDetail(proposal = proposal))
            }
            AciTheme {
                SelfImprovementScreen(
                    connectionState = connectedState,
                    state = SelfImprovementUiState(
                        status = ImprovementReadinessStatus(
                            engineVersion = "2.0.0",
                            aiConfigured = false,
                            githubConfigured = false
                        ),
                        intelligence = intel,
                        proposals = listOf(proposal),
                        selectedDetail = currentDetail,
                        selectedPipeline = pipeline
                    ),
                    onRefresh = {},
                    onRunAnalysis = {},
                    onOpenProposal = {},
                    onDismissProposal = { currentDetail = null },
                    onPlanProposal = {},
                    onRunPipeline = { pipelineClickedForId = it },
                    onDecideProposal = { _, _, _ -> },
                    onCreateMission = { _, _, _ -> },
                    onPauseMission = {},
                    onResumeMission = {},
                    onStepMission = {},
                    onLearningQueryChange = {},
                    onSearchLearning = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.waitForIdle()

        // Verify 10-Stage Audit button meets >= 48dp touch target and dispatches proposal ID
        composeRule.onNodeWithTag("si_run_pipeline_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertEquals("p-250", pipelineClickedForId)

        // Verify 10-stage report section displays honest execution mode, blast radius, and failure class
        composeRule.onNodeWithTag("si_pipeline_report_section").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Mode: deterministic_static · Blast radius: 62/100 (HIGH)").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Failure class: permissions (non-code)").performScrollTo().assertIsDisplayed()

        // Close dialog and verify Intelligence card renders real metrics and NO DRIVE REQUIRED pill
        composeRule.onNodeWithText("Close").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_list").performScrollToNode(androidx.compose.ui.test.hasTestTag("si_intelligence_card"))
        composeRule.onNodeWithTag("si_intelligence_card").assertIsDisplayed()
        composeRule.onNodeWithText("Engineering Intelligence v2.0.0").assertIsDisplayed()
        composeRule.onNodeWithText("NO DRIVE REQUIRED").assertIsDisplayed()
        composeRule.onNodeWithText("Graph: 42 files · 67 edges · 12 API links · 4 untested").assertIsDisplayed()
    }

    @Test
    fun moshiDtos_deserializeIntelligenceAndPipelineResponses() {
        val moshi = Moshi.Builder().build()

        val intelJson = """
            {
              "engine_version": "2.0.0",
              "worthwhile_priority_threshold": 45,
              "dependency_graph": {
                "total_files": 20,
                "edge_count": 30,
                "backend_routes": 8,
                "android_consumers": 7,
                "cross_layer_links": 5,
                "security_sensitive_files": 2,
                "untested_source_files": 3
              },
              "epistemic_memory": {
                "total": 9,
                "verified_facts": 4,
                "hypotheses": 2,
                "historical": 1,
                "failed_assumptions": 1,
                "owner_decisions": 1,
                "stale_count": 1
              },
              "safety_benchmark": {
                "total_cases": 10,
                "precision_pct": 100.0,
                "recall_pct": 90.0,
                "f1_pct": 94.7
              },
              "active_missions": 1,
              "open_proposals": 2,
              "google_drive_required": false
            }
        """.trimIndent()

        val intel = moshi.adapter(ImprovementIntelligenceResponse::class.java).fromJson(intelJson)
        assertNotNull(intel)
        assertEquals("2.0.0", intel!!.engineVersion)
        assertEquals(5, intel.dependencyGraph.crossLayerLinks)
        assertEquals(1, intel.epistemicMemory.ownerDecisions)
        assertFalse(intel.googleDriveRequired)

        val pipeJson = """
            {
              "pipeline": {
                "proposalId": "p-9",
                "executionMode": "deterministic_static",
                "overallStatus": "ready_for_approval",
                "stages": [
                  { "stage": "researcher", "order": 1, "status": "passed", "summary": "ok", "findings": [] }
                ],
                "impact": {
                  "blastRadiusScore": 35,
                  "riskTier": "medium",
                  "dependentModules": ["a.ts"],
                  "uncoveredFiles": [],
                  "databaseCompatibilityRisks": [],
                  "securityImplications": [],
                  "crossLayerApiImpacts": [],
                  "overlappingMissions": [],
                  "summary": "Blast radius 35/100"
                },
                "failureDiagnosis": null,
                "selectedRepairHypothesis": null
              }
            }
        """.trimIndent()

        val pipe = moshi.adapter(ImprovementPipelineResponse::class.java).fromJson(pipeJson)
        assertNotNull(pipe)
        assertEquals("deterministic_static", pipe!!.pipeline.executionMode)
        assertEquals(35, pipe.pipeline.impact.blastRadiusScore)
        assertTrue(pipe.pipeline.stages.size == 1)
    }
}
