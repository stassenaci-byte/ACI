package com.example

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import com.example.core.model.ImprovementApprovalItem
import com.example.core.model.ImprovementLearningItem
import com.example.core.model.ImprovementMissionItem
import com.example.core.model.ImprovementMissionTaskItem
import com.example.core.model.ImprovementProposalDetail
import com.example.core.model.ImprovementProposalItem
import com.example.core.model.ImprovementReadinessStatus
import com.example.ui.SelfImprovementUiState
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
class SelfImprovementCompleteAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val connectedState = BackendConnectionState.Connected(
        endpointUrl = "https://aci-test.workers.dev",
        latencyMs = 35L,
        workerVersion = "1.1.0",
        d1Ready = true,
        r2Ready = false,
        checkedAtMillis = 1_700_000_000_000L
    )

    @Test
    fun selfImprovementScreen_displaysAutoCycleButtonMissionTasksAndProposalPlanDetails() {
        var cycleClicked = false
        var startedMissionProposalId: String? = null

        val proposal = ImprovementProposalItem(
            id = "p-101",
            title = "Preserve base SHA on CI repair",
            category = "bug",
            severity = "high",
            riskLevel = "low",
            status = "awaiting_approval",
            problemDescription = "Repair overwrote base_commit_sha with branch head.",
            proposedSolution = "Look up original base_commit_sha before saving repair patches.",
            expectedBenefits = "Prevents false stale-base conflicts.",
            riskAssessment = "Low risk isolated fix.",
            effortEstimate = "XS",
            acceptanceCriteria = "Unit test verifies base SHA preserved.",
            verificationMethod = "npm --prefix backend test",
            priorityScore = 88,
            impactScore = 90,
            targetFiles = listOf("backend/src/ai/improvement-repair.ts"),
            dependencies = listOf("migration-0006"),
            planApproach = "Query earliest base_commit_sha from improvement_code_patches.",
            planSteps = listOf("Add DB lookup helper", "Use lookup in repair commit"),
            planTestPlan = listOf("Run self_improvement_complete.test.ts"),
            planRollback = "Close isolated PR without merging."
        )

        val uiState = SelfImprovementUiState(
            status = ImprovementReadinessStatus(engineVersion = "1.1.0", aiConfigured = true, githubConfigured = false),
            proposals = listOf(proposal),
            selectedDetail = ImprovementProposalDetail(
                proposal = proposal,
                approvals = listOf(
                    ImprovementApprovalItem(id = "ap-1", decision = "approved", ownerNote = "Looks safe")
                ),
                learningRecords = listOf(
                    ImprovementLearningItem(
                        id = "lr-1",
                        proposalId = "p-101",
                        recordType = "lesson",
                        title = "Keep original base SHA",
                        summary = "Never replace base_commit_sha with repair commit head.",
                        confidence = 0.92
                    )
                )
            ),
            missions = listOf(
                ImprovementMissionItem(
                    id = "m-101",
                    title = "Auto-plan: Preserve base SHA",
                    objective = "Fix stale-base conflict bug",
                    status = "active",
                    priority = 88,
                    concurrencyLimit = 1,
                    maxRetries = 2,
                    activeTaskCount = 1,
                    summary = "Queued planning stage",
                    taskCount = 1,
                    tasks = listOf(
                        ImprovementMissionTaskItem(
                            id = "t-1",
                            taskType = "plan",
                            status = "running",
                            attemptCount = 1,
                            maxAttempts = 3,
                            branchName = "aci-improve/base-sha"
                        )
                    )
                )
            )
        )

        val initialDetail = uiState.selectedDetail

        composeRule.setContent {
            var currentDetail by remember { mutableStateOf(initialDetail) }
            AciTheme {
                SelfImprovementScreen(
                    connectionState = connectedState,
                    state = uiState.copy(selectedDetail = currentDetail),
                    onRefresh = {},
                    onRunAnalysis = {},
                    onRunCycle = { cycleClicked = true },
                    onOpenProposal = {},
                    onDismissProposal = { currentDetail = null },
                    onPlanProposal = {},
                    onDecideProposal = { _, _, _ -> },
                    onCreateMission = { _, _, _ -> },
                    onCreateMissionForProposal = { _, _, pid, _ -> startedMissionProposalId = pid },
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

        // Verify proposal detail dialog renders plan, dependencies, approvals, and lessons
        composeRule.onNodeWithText("Dependencies: migration-0006").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Implementation Plan").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Owner Decisions (1)").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Lessons Learned (1)").performScrollTo().assertIsDisplayed()

        composeRule.onNodeWithTag("si_start_mission_from_proposal_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertEquals("p-101", startedMissionProposalId)
        composeRule.waitForIdle()

        // Verify Auto Cycle button works and meets 48dp touch target
        composeRule.onNodeWithTag("si_cycle_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(cycleClicked)

        // Verify Mission tab renders real task list
        composeRule.onNodeWithTag("si_list").performScrollToNode(hasTestTag("si_tab_missions"))
        composeRule.onNodeWithTag("si_tab_missions").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_list").performScrollToNode(hasTestTag("si_mission_pause_m-101"))
        composeRule.onNodeWithText("Tasks (1)").assertIsDisplayed()
    }

    @Test
    fun createMissionDialog_allowsLinkingExistingProposal() {
        var linkedProposalId: String? = null
        var createdTitle = ""

        val proposal = ImprovementProposalItem(
            id = "p-202",
            title = "Add missing unit tests",
            category = "testing",
            severity = "medium",
            riskLevel = "low",
            status = "discovered",
            problemDescription = "Helper lacks edge-case test.",
            proposedSolution = "Add edge-case assertions.",
            expectedBenefits = "Higher reliability.",
            riskAssessment = "Low risk.",
            effortEstimate = "S",
            acceptanceCriteria = "Tests pass.",
            verificationMethod = "npm test",
            priorityScore = 75,
            impactScore = 80
        )

        composeRule.setContent {
            AciTheme {
                SelfImprovementScreen(
                    connectionState = connectedState,
                    state = SelfImprovementUiState(proposals = listOf(proposal)),
                    onRefresh = {},
                    onRunAnalysis = {},
                    onOpenProposal = {},
                    onDismissProposal = {},
                    onPlanProposal = {},
                    onDecideProposal = { _, _, _ -> },
                    onCreateMission = { _, _, _ -> },
                    onCreateMissionForProposal = { title, _, pid, _ ->
                        createdTitle = title
                        linkedProposalId = pid
                    },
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

        composeRule.onNodeWithTag("si_list").performScrollToNode(hasTestTag("si_tab_missions"))
        composeRule.onNodeWithTag("si_tab_missions").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_new_mission_button").performScrollTo().performClick()
        composeRule.waitForIdle()

        composeRule.onNodeWithTag("si_mission_proposal_p-202")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("si_mission_create_confirm")
            .assertHeightIsAtLeast(48.dp)
            .performClick()

        assertEquals("p-202", linkedProposalId)
        assertTrue(createdTitle.contains("Add missing unit tests"))
    }
}
