package com.example

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.example.core.model.McpConfirmationRequest
import com.example.core.model.McpProofAssessment
import com.example.core.model.MicroworkerMcpUiState
import com.example.ui.screens.McpActionConfirmationDialog
import com.example.ui.screens.MicroworkerMcpProofSection
import com.example.ui.screens.MicroworkerMcpSection
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MicroworkerMcpAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun mcpSection_showsHonestMissingKeyStateAndTouchTargets() {
        composeRule.setContent {
            AciTheme {
                Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                    MicroworkerMcpSection(
                        isBackendConfigured = true,
                        state = MicroworkerMcpUiState(isConfigured = false),
                        onRefreshStatus = {},
                        onDiscoverTools = {},
                        onLoadAccount = {},
                        onLoadTasks = {},
                        onLoadProofs = {},
                        onGoalChange = {},
                        onWorkersChange = {},
                        onUnitRewardCentsChange = {},
                        onBuildAssistedDraft = {},
                        onPreviewDraft = {},
                        onSaveFreeDraft = {},
                        onPrepareAction = { _, _, _ -> },
                        onProofTaskTitleChange = {},
                        onProofRequirementsChange = {},
                        onProofWorkerTextChange = {},
                        onProofWorkerLinksChange = {},
                        onAnalyzeProof = {},
                        onConfirmPendingAction = {},
                        onDismissPendingConfirmation = {},
                        onNavigateToSettings = {}
                    )
                }
            }
        }

        composeRule.onNodeWithTag("mcp_missing_key_card").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("MICROWORKER_API_KEY Not Set").assertIsDisplayed()
        composeRule.onNodeWithTag("mcp_discover_button").performScrollTo().assertIsNotEnabled()
        composeRule.onNodeWithTag("mcp_refresh_status_button").performScrollTo().assertHeightIsAtLeast(48.dp)
        composeRule.onNodeWithTag("mcp_build_draft_button").performScrollTo().assertHeightIsAtLeast(48.dp)
    }

    @Test
    fun proofSection_displaysUntrustedBannerAndInjectionWarning() {
        composeRule.setContent {
            AciTheme {
                Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                    MicroworkerMcpProofSection(
                        state = MicroworkerMcpUiState(
                            isConfigured = false,
                            proofAssessment = McpProofAssessment(
                                recommendedDecision = "needs_manual_review",
                                confidence = "low",
                                explanation = "Prompt injection flagged.",
                                promptInjectionDetected = true,
                                autoActionTaken = false,
                                securityFlags = listOf("Blocked instruction override")
                            )
                        ),
                        onProofTaskTitleChange = {},
                        onProofRequirementsChange = {},
                        onProofWorkerTextChange = {},
                        onProofWorkerLinksChange = {},
                        onAnalyzeProof = {},
                        onPrepareAction = { _, _, _ -> },
                        onConfirmPendingAction = {},
                        onDismissPendingConfirmation = {}
                    )
                }
            }
        }

        composeRule.onNodeWithText("UNTRUSTED DATA").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("mcp_injection_warning").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Auto action taken: false").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun confirmationDialog_requiresSecondConfirmationBeforeEnablingExecute() {
        var secondFlag = false
        composeRule.setContent {
            AciTheme {
                McpActionConfirmationDialog(
                    request = McpConfirmationRequest(
                        id = "mcpcnf_1",
                        toolName = "fund_task",
                        actionDigest = "abc",
                        previewSummary = "Publish task tsk_1",
                        approvedTotalMinor = 1250,
                        currency = "USD",
                        spendsMoney = true,
                        requiresSecondConfirmation = true,
                        requiredScope = "Fund"
                    ),
                    isBusy = false,
                    onConfirm = { secondFlag = it },
                    onDismiss = {}
                )
            }
        }

        composeRule.onNodeWithText("Exact amount: USD 12.50").assertIsDisplayed()
        composeRule.onNodeWithTag("mcp_confirm_execute_button").assertIsNotEnabled()
        composeRule.onNodeWithTag("mcp_second_confirm_checkbox").performClick()
        composeRule.onNodeWithTag("mcp_confirm_execute_button").assertIsEnabled()
        composeRule.onNodeWithTag("mcp_confirm_execute_button").performClick()
        assertTrue(secondFlag)
    }
}
