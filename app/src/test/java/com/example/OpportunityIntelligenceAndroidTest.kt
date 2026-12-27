package com.example

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import com.example.core.model.BackendConnectionState
import com.example.core.model.DiscoveredOpportunity
import com.example.core.model.EarningsDashboardData
import com.example.core.model.OpportunityAlertItem
import com.example.core.model.OpportunityMonitorRun
import com.example.core.model.OpportunityMonitorSettings
import com.example.core.model.OpportunityPlatformItem
import com.example.core.model.OpportunityUiState
import com.example.core.notifications.OpportunityNotifier
import com.example.ui.screens.OpportunityDashboardScreen
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class OpportunityIntelligenceAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun opportunityNotifier_suppressesDuplicateDedupeKeys() {
        val seen = setOf("new_high_paying:abc123")
        assertFalse(OpportunityNotifier.shouldNotify("new_high_paying:abc123", seen))
        assertFalse(OpportunityNotifier.shouldNotify("", seen))
        assertTrue(OpportunityNotifier.shouldNotify("new_high_paying:xyz789", seen))
    }

    @Test
    fun opportunityDashboard_displaysConfirmedVsPendingVsEstimatedSeparatelyAndHonestPlatforms() {
        val sampleOpp = DiscoveredOpportunity(
            id = "opp-1",
            platformKey = "microworker",
            title = "Label 10 retail websites",
            description = "Check each site and classify category.",
            category = "categorization",
            difficulty = "easy",
            rewardUsd = 2.50,
            rewardRawText = "$2.50",
            estMinutesMin = 5,
            estMinutesMax = 10,
            estHourlyUsd = 20.0,
            isRewardEstimated = false,
            isTimeEstimated = true,
            regionScope = "worldwide",
            countries = listOf("Worldwide"),
            namibiaEligibility = "eligible",
            positionsAvailable = 8,
            availabilityStatus = "available",
            sourceUrl = "https://microworker.app/task/1",
            proofType = "screenshot",
            evidenceRequirements = listOf("Genuine screenshot"),
            rejectionRisk = "low",
            riskFlags = emptyList(),
            rankScore = 82.0,
            rankReasons = listOf("+22 Namibia explicitly eligible"),
            isDuplicate = false,
            workflowState = "saved",
            timeSpentMinutes = 10,
            confirmedEarningUsd = 0.0,
            pendingRewardUsd = 0.0,
            ownerNotes = null,
            firstSeenAt = 1_700_000_000_000L,
            lastSeenAt = 1_700_000_000_000L,
            expiresAt = null
        )

        val state = OpportunityUiState(
            dashboard = EarningsDashboardData(
                totalAvailable = 4,
                newLast24h = 2,
                highestPayingUsd = 5.0,
                internationalCount = 3,
                namibiaEligibleCount = 2,
                savedCount = 1,
                confirmedEarningsUsd = 12.50,
                pendingRewardsUsd = 3.50,
                estimatedPipelineRewardsUsd = 2.50,
                totalTimeSpentMinutes = 45,
                realizedUsdPerHour = 16.67,
                unreadAlertsCount = 1
            ),
            monitorSettings = OpportunityMonitorSettings(
                enabled = true,
                intervalMinutes = 60,
                lastSourcesChecked = 2,
                lastDiscoveredCount = 12
            ),
            recentRuns = listOf(
                OpportunityMonitorRun(
                    id = "run-1",
                    triggerSource = "cron",
                    status = "ok",
                    sourcesChecked = 2,
                    fetchedCount = 12,
                    newCount = 2,
                    updatedCount = 1,
                    expiredCount = 0,
                    alertsCreated = 1,
                    errorSummary = null,
                    startedAt = 1_700_000_000_000L,
                    finishedAt = 1_700_000_005_000L
                )
            ),
            opportunities = listOf(sampleOpp),
            platforms = listOf(
                OpportunityPlatformItem(
                    platformKey = "microworker",
                    displayName = "Microworker.app",
                    websiteUrl = "https://microworker.app",
                    accessMode = "employer_api_only",
                    apiAvailable = true,
                    workerListingApiSupported = false,
                    enabled = true,
                    zeroCostCompliant = true,
                    namibiaAccessNote = "Verify directly inside browser.",
                    minWithdrawalNote = "Check wallet page.",
                    automationRestrictions = "Employer read-only API."
                )
            ),
            alerts = listOf(
                OpportunityAlertItem(
                    id = "a-1",
                    opportunityId = "opp-1",
                    dedupeKey = "new_high_paying:1",
                    alertType = "new_high_paying",
                    title = "New $2.50 listing",
                    body = "Label 10 retail websites",
                    severity = "important",
                    isRead = false,
                    createdAt = 1_700_000_000_000L
                )
            )
        )

        var openedDetailId = ""
        var monitorClicked = false

        composeRule.setContent {
            AciTheme {
                OpportunityDashboardScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 40L,
                        workerVersion = "0.1.0",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1_700_000_000_000L
                    ),
                    state = state,
                    onRefresh = {},
                    onFilterChipChange = {},
                    onSearchQueryChange = {},
                    onSearchSubmit = {},
                    onRunMonitorNow = { monitorClicked = true },
                    onSaveMonitorSettings = { _, _, _, _, _ -> },
                    onTogglePlatformEnabled = { _, _ -> },
                    onOpenDetail = { openedDetailId = it },
                    onCloseDetail = {},
                    onImportListing = { _, _, _, _, _, _, _ -> },
                    onUpdateWorkflow = { _, _, _, _, _ -> },
                    onAddEvidence = { _, _, _, _ -> },
                    onMarkAllAlertsRead = {},
                    onCheckImagesForTask = { _, _ -> },
                    onNavigateToSettings = {}
                )
            }
        }

        // Strict Confirmed vs Pending vs Estimated separation visible
        composeRule.onNodeWithText("CONFIRMED: $12.50").assertIsDisplayed()
        composeRule.onNodeWithText("PENDING: $3.50").assertIsDisplayed()
        composeRule.onNodeWithText("EST. PIPELINE: $2.50").assertIsDisplayed()

        // Touch target >= 48.dp on primary actions
        composeRule.onNodeWithTag("opp_import_button").assertHeightIsAtLeast(48.dp)
        composeRule.onNodeWithTag("opp_run_monitor_button").assertHeightIsAtLeast(48.dp).performClick()
        assertTrue(monitorClicked)

        // Open opportunity card detail (scroll LazyColumn into view first)
        composeRule.onNodeWithTag("opp_dashboard_list")
            .performScrollToNode(hasTestTag("opp_card_opp-1"))
        composeRule.onNodeWithTag("opp_card_opp-1").performClick()
        assertTrue(openedDetailId == "opp-1")

        // Switch to Platforms tab and confirm honest employer-only label
        composeRule.onNodeWithTag("opp_dashboard_list")
            .performScrollToNode(hasTestTag("opp_tab_platforms"))
        composeRule.onNodeWithTag("opp_tab_platforms").performClick()
        composeRule.onNodeWithText("Microworker.app").assertIsDisplayed()
        composeRule.onNodeWithText("EMPLOYER API ONLY").assertIsDisplayed()

        // Switch to Alerts tab
        composeRule.onNodeWithTag("opp_tab_alerts").performClick()
        composeRule.onNodeWithTag("opp_dashboard_list")
            .performScrollToNode(androidx.compose.ui.test.hasText("New $2.50 listing"))
        composeRule.onNodeWithText("New $2.50 listing").assertIsDisplayed()
    }
}
