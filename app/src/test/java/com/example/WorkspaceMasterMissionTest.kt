package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.example.core.device.DeviceCapabilityInspector
import com.example.core.model.AciTaskItem
import com.example.core.model.AiProviderStatusItem
import com.example.core.model.BackendConnectionState
import com.example.core.model.IncomeOpportunityItem
import com.example.core.model.IncomeSummaryTotals
import com.example.core.model.IntegrationCatalogItem
import com.example.core.model.WorkspaceTaskStatus
import com.example.core.network.AiConfigResponse
import com.example.core.network.AiRouteResponseDto
import com.example.core.network.AssessIncomeResponseDto
import com.example.core.network.IncomeListResponseDto
import com.example.core.network.IntegrationsListResponseDto
import com.example.core.network.TasksListResponseDto
import com.example.ui.WorkspaceUiState
import com.example.ui.screens.IncomeScreen
import com.example.ui.screens.IntegrationsScreen
import com.example.ui.screens.TasksScreen
import com.example.ui.theme.AciTheme
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspaceMasterMissionTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()

    @Test
    fun deviceCapabilityClassifier_isHonestAcrossTiers() {
        val low = DeviceCapabilityInspector.classify(
            totalRamMb = 2048,
            availableRamMb = 700,
            availableStorageMb = 1000,
            cpuCores = 4,
            isLowRamDevice = true,
            sdkInt = 34
        )
        assertEquals("cloud_preferred", low.recommendedTier)
        assertTrue(low.explanation.contains("no local LLM", ignoreCase = true))

        val mid = DeviceCapabilityInspector.classify(
            totalRamMb = 6000,
            availableRamMb = 2200,
            availableStorageMb = 3000,
            cpuCores = 6,
            isLowRamDevice = false,
            sdkInt = 35
        )
        assertEquals("tiny_quantized_possible", mid.recommendedTier)

        val high = DeviceCapabilityInspector.classify(
            totalRamMb = 12000,
            availableRamMb = 6500,
            availableStorageMb = 25000,
            cpuCores = 8,
            isLowRamDevice = false,
            sdkInt = 36
        )
        assertEquals("small_local_possible", high.recommendedTier)
        assertTrue(high.explanation.contains("no local weights bundled", ignoreCase = true))
    }

    @Test
    fun workspaceDtos_deserializeBackendContractsAccurately() {
        val aiCfgJson = """
            {
              "provider":"gemini",
              "configured":true,
              "default_model":"gemini-3.5-flash-lite",
              "allowed_models":["gemini-3.5-flash-lite"],
              "providers":[
                {"id":"gemini","display_name":"Google Gemini","configured":true,"zero_cost_compatible":true,"default_model":"gemini-3.5-flash-lite","streaming_supported":true,"structured_output_supported":true,"multimodal_supported":true,"note":"OK"},
                {"id":"openai_compatible","display_name":"OpenAI-Compatible","configured":false,"zero_cost_compatible":true,"default_model":null,"note":"Not set"}
              ]
            }
        """.trimIndent()
        val aiCfg = moshi.adapter(AiConfigResponse::class.java).fromJson(aiCfgJson)!!
        assertEquals(2, aiCfg.providers.size)
        assertTrue(aiCfg.providers[0].configured)
        assertFalse(aiCfg.providers[1].configured)

        val routeJson = """
            {"decision":{"task_type":"coding","selected_provider":"openai_compatible","selected_model":"oss-coder","reason":"Failover","fallback_chain":[{"provider_id":"gemini","model":"gemini-3.5-flash-lite","status":"cooldown_30s"}],"should_queue":false}}
        """.trimIndent()
        val route = moshi.adapter(AiRouteResponseDto::class.java).fromJson(routeJson)!!
        assertEquals("coding", route.decision.taskType)
        assertEquals("openai_compatible", route.decision.selectedProvider)
        assertEquals("cooldown_30s", route.decision.fallbackChain[0].status)

        val tasksJson = """
            {"tasks":[{"id":"t1","title":"Review doc","description":"Check","task_type":"research","priority":60,"status":"awaiting_approval","requires_approval":true,"approval_reason":"Owner review","retry_count":0,"max_retries":3,"updated_at":123}]}
        """.trimIndent()
        val tasks = moshi.adapter(TasksListResponseDto::class.java).fromJson(tasksJson)!!
        assertEquals(WorkspaceTaskStatus.AwaitingApproval, WorkspaceTaskStatus.fromWire(tasks.tasks[0].status))

        val integrationsJson = """
            {"integrations":[{"provider_key":"github","display_name":"GitHub","category":"code_repo","auth_mode":"api_key_secret","zero_cost_tier":true,"runtime_configured":false,"owner_approved":true,"status":"available","description":"PRs"}]}
        """.trimIndent()
        val integrations = moshi.adapter(IntegrationsListResponseDto::class.java).fromJson(integrationsJson)!!
        assertEquals("github", integrations.integrations[0].providerKey)
        assertTrue(integrations.integrations[0].ownerApproved)

        val incomeJson = """
            {"opportunities":[{"id":"o1","title":"Kotlin Fix","platform":"Direct","upfront_cost_usd":0,"namibia_eligibility":"verified","payment_methods":["bank"],"scam_risk_level":"low","scam_risk_flags":[],"status":"researching","owner_approved":false,"earned_amount":100,"expense_amount":10,"net_amount":90,"updated_at":1}],"summary":{"count":1,"total_earned":100,"total_expenses":10,"net_total":90}}
        """.trimIndent()
        val income = moshi.adapter(IncomeListResponseDto::class.java).fromJson(incomeJson)!!
        assertEquals(90.0, income.summary.netTotal, 0.001)

        val assessJson = """
            {"assessment":{"scam_risk_level":"critical","scam_risk_flags":["upfront_fee_requested"],"zero_cost_compliant":false,"recommended_action":"reject","summary":"Do not pay."}}
        """.trimIndent()
        val assess = moshi.adapter(AssessIncomeResponseDto::class.java).fromJson(assessJson)!!
        assertFalse(assess.assessment.zeroCostCompliant)
        assertEquals("reject", assess.assessment.recommendedAction)
    }

    @Test
    fun tasksScreen_displaysApprovalGateAndTriggersApproveCallback() {
        var approvedId: String? = null
        val sampleTask = AciTaskItem(
            id = "task-gate-1",
            title = "Publish study brief",
            description = "Await owner review before action",
            taskType = "creation",
            priority = 70,
            status = WorkspaceTaskStatus.AwaitingApproval,
            requiresApproval = true,
            approvalReason = "Owner confirmation required",
            approvedBy = null,
            scheduleCron = null,
            retryCount = 0,
            maxRetries = 3,
            lastError = null,
            resultSummary = null,
            updatedAtMillis = 1000L
        )
        composeRule.setContent {
            AciTheme {
                TasksScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 120L,
                        workerVersion = "0.1",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1000L
                    ),
                    state = WorkspaceUiState(tasks = listOf(sampleTask)),
                    onRefresh = {},
                    onCreateTask = { _, _, _, _, _ -> },
                    onApproveTask = { approvedId = it },
                    onCancelTask = {},
                    onRetryTask = {},
                    onOpenHistory = {},
                    onDismissHistory = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.onNodeWithText("Publish study brief").assertIsDisplayed()
        composeRule.onNodeWithText("APPROVAL NEEDED").assertIsDisplayed()
        composeRule.onNodeWithTag("approve_task_task-gate-1").performClick()
        assertEquals("task-gate-1", approvedId)
    }

    @Test
    fun integrationsAndIncomeScreens_renderSecretFreeAndRiskFlags() {
        var toggled: Pair<String, Boolean>? = null
        composeRule.setContent {
            AciTheme {
                IntegrationsScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 100L,
                        workerVersion = "0.1",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1000L
                    ),
                    state = WorkspaceUiState(
                        aiProviders = listOf(
                            AiProviderStatusItem("gemini", "Google Gemini", true, true, "gemini-3.5-flash-lite", true, true, true, "Ready")
                        ),
                        integrations = listOf(
                            IntegrationCatalogItem("gemini", "Google Gemini API", "ai_provider", "api_key_secret", true, true, false, "configured", "Server secret only", null)
                        )
                    ),
                    onRefresh = {},
                    onToggleApproval = { key, approved -> toggled = key to approved },
                    onTestRoute = { _, _ -> },
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.onNodeWithText("On-Device Hardware Capability").assertIsDisplayed()
        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("integration_approval_gemini"))
        composeRule.onNodeWithTag("integration_approval_gemini").performClick()
        assertEquals("gemini" to true, toggled)
    }

    @Test
    fun incomeScreen_hidesApproveButtonForCriticalRiskOpportunity() {
        val riskyItem = IncomeOpportunityItem(
            id = "risk-1",
            title = "Pay registration fee task",
            platform = "Telegram",
            category = "freelance",
            sourceUrl = null,
            upfrontCostUsd = 25.0,
            estimatedPayoutUsd = null,
            currency = "USD",
            namibiaEligibility = "unverified",
            paymentMethods = emptyList(),
            feesNotes = null,
            scamRiskLevel = "critical",
            scamRiskFlags = listOf("nonzero_upfront_cost"),
            status = "researching",
            ownerApproved = false,
            earnedAmount = 0.0,
            expenseAmount = 0.0,
            netAmount = 0.0,
            notes = null,
            updatedAtMillis = 1L
        )
        composeRule.setContent {
            AciTheme {
                IncomeScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 90L,
                        workerVersion = "0.1",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1000L
                    ),
                    state = WorkspaceUiState(
                        opportunities = listOf(riskyItem),
                        incomeSummary = IncomeSummaryTotals(count = 1, totalEarned = 0.0, totalExpenses = 0.0, netTotal = 0.0)
                    ),
                    onRefresh = {},
                    onCreateOpportunity = { _, _, _, _, _, _ -> },
                    onAssessRisk = { _, _, _, _, _ -> },
                    onClearRiskAssessment = {},
                    onApproveStatus = { _, _ -> },
                    onDeleteOpportunity = {},
                    onNavigateToSettings = {}
                )
            }
        }
        composeRule.onNodeWithText("RISK: CRITICAL").assertIsDisplayed()
        composeRule.onNodeWithTag("approve_income_risk-1").assertDoesNotExist()
    }
}
