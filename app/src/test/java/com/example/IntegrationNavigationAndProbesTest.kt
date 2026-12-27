package com.example

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DiscoveredOpportunity
import com.example.core.model.McpDiscoveredToolItem
import com.example.core.model.MicroworkerMcpUiState
import com.example.core.model.MicroworkerRestAuthStatus
import com.example.core.model.OpportunityMonitorSettings
import com.example.core.model.OpportunityPlatformItem
import com.example.core.model.OpportunityUiState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.core.network.BackendGateway
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.MicroworkerController
import com.example.ui.MicroworkerMcpController
import com.example.ui.WorkspaceUiState
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.IntegrationsScreen
import com.example.ui.screens.MicroworkerMcpSection
import com.example.ui.screens.OpportunityDashboardScreen
import com.example.ui.theme.AciTheme
import java.io.File
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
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

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class IntegrationNavigationAndProbesTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    private suspend fun createSeededStore(scope: TestScope, dispatcher: kotlinx.coroutines.CoroutineDispatcher): OwnerSessionStore {
        val dataStore = PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), "owner_session.preferences_pb") }
        )
        val key = AesGcmSessionCipher.generateAes256Key()
        val store = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
            clock = { System.currentTimeMillis() },
            ioDispatcher = dispatcher
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-session-token-valid",
                expiresAtMillis = System.currentTimeMillis() + 3_600_000L,
                owner = OwnerProfile(id = "own_1", email = "owner@aci.local", displayName = "Owner")
            )
        )
        return store
    }

    private fun fakeGateway(
        store: OwnerSessionStore,
        dispatcher: kotlinx.coroutines.CoroutineDispatcher,
        handler: (okhttp3.Request) -> Response
    ): BackendGateway = BackendGateway(
        sessionStore = store,
        ioDispatcher = dispatcher,
        clientBuilderCustomizer = { builder ->
            builder.addInterceptor(Interceptor { chain -> handler(chain.request()) })
        }
    )

    private fun jsonResponse(request: okhttp3.Request, code: Int, body: String): Response =
        Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "ERR")
            .body(body.toResponseBody("application/json".toMediaType()))
            .build()

    @Test
    fun settingsDefaultsAutoProbeOnLaunchToTrue() {
        assertTrue(AciSettings().autoProbeOnLaunch)
    }

    @Test
    fun probeHealthDistinguishesConnectedAuthServerTimeoutAndNetworkFailure() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = createSeededStore(this, dispatcher)

        val okGw = fakeGateway(store, dispatcher) { req ->
            jsonResponse(req, 200, """{"status":"ok","service":"aci-worker","version":"1.0.0"}""")
        }
        assertTrue(okGw.probeHealth("https://aci.example.workers.dev", 5) is BackendConnectionState.Connected)

        val authGw = fakeGateway(store, dispatcher) { req -> jsonResponse(req, 401, """{"error":"auth"}""") }
        val authErr = authGw.probeHealth("https://aci.example.workers.dev", 5) as BackendConnectionState.Error
        assertEquals("Authentication required", authErr.summary)

        val serverGw = fakeGateway(store, dispatcher) { req -> jsonResponse(req, 502, """{"error":"down"}""") }
        val serverErr = serverGw.probeHealth("https://aci.example.workers.dev", 5) as BackendConnectionState.Error
        assertEquals("Server failure (HTTP 502)", serverErr.summary)

        val timeoutGw = fakeGateway(store, dispatcher) { throw SocketTimeoutException("read timed out") }
        val timeoutErr = timeoutGw.probeHealth("https://aci.example.workers.dev", 5) as BackendConnectionState.Error
        assertEquals("Connection timed out", timeoutErr.summary)

        val netGw = fakeGateway(store, dispatcher) { throw IOException("no route to host") }
        val netErr = netGw.probeHealth("https://aci.example.workers.dev", 5) as BackendConnectionState.Error
        assertEquals("Network failure", netErr.summary)
    }

    @Test
    fun microworkerRest401DoesNotSignOutOwnerAndClassifiesAuthRejected() = runBlocking {
        val testScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val dataStore = PreferenceDataStoreFactory.create(
                scope = testScope,
                produceFile = { File(tempFolder.newFolder(), "mw_owner_session.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = dataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() },
                ioDispatcher = Dispatchers.IO
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "owner-session-token-valid",
                    expiresAtMillis = System.currentTimeMillis() + 3_600_000L,
                    owner = OwnerProfile(id = "own_1", email = "owner@aci.local", displayName = "Owner")
                )
            )
            var signedOutCalled = false
            val gw = fakeGateway(store, Dispatchers.IO) { req ->
                jsonResponse(
                    req,
                    401,
                    """{"error":"MICROWORKER_UNAUTHORIZED","code":"MICROWORKER_UNAUTHORIZED","message":"Microworker rejected API key"}"""
                )
            }
            val controller = MicroworkerController(
                gateway = gw,
                scope = testScope,
                sessionStore = store,
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.example.workers.dev") },
                onNotice = {},
                onRequireSignedOutState = { signedOutCalled = true }
            )

            controller.refreshAll()
            val settled = withTimeout(5_000) {
                controller.state.first { !it.isLoading && it.restAuthStatus != MicroworkerRestAuthStatus.NotTested }
            }

            assertFalse("Upstream 401 must NOT sign out ACI owner", signedOutCalled)
            assertEquals(MicroworkerRestAuthStatus.AuthRejected, settled.restAuthStatus)
            assertTrue(!settled.restRecoveryHint.isNullOrBlank())
        } finally {
            testScope.coroutineContext[Job]?.cancelAndJoin()
        }
    }

    @Test
    fun microworkerMcp401DoesNotSignOutOwnerAndRefreshKeepsServerVersionAndTools() = runBlocking {
        val testScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val dataStore = PreferenceDataStoreFactory.create(
                scope = testScope,
                produceFile = { File(tempFolder.newFolder(), "mcp_owner_session.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = dataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() },
                ioDispatcher = Dispatchers.IO
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "owner-session-token-valid",
                    expiresAtMillis = System.currentTimeMillis() + 3_600_000L,
                    owner = OwnerProfile(id = "own_1", email = "owner@aci.local", displayName = "Owner")
                )
            )
            var signedOutCalled = false
            var returnUnauthorized = true
            val gw = fakeGateway(store, Dispatchers.IO) { req ->
                if (returnUnauthorized) {
                    jsonResponse(
                        req,
                        401,
                        """{"error":"MCP_UNAUTHORIZED","code":"MCP_UNAUTHORIZED","message":"Bad Microworker key"}"""
                    )
                } else {
                    jsonResponse(
                        req,
                        200,
                        """{
                          "config":{"configured":true,"endpointUrl":"https://microworker.app/api/mcp"},
                          "connection":{
                            "health_status":"connected",
                            "negotiated_protocol_version":"2025-03-26",
                            "server_name":"microworker-mcp",
                            "server_version":"2.4.1",
                            "discovered_tools":[{"name":"get_account"},{"name":"list_tasks"}],
                            "last_synced_at":1735000000000
                          },
                          "documented_tools":[],
                          "recent_activity":[]
                        }"""
                    )
                }
            }
            val controller = MicroworkerMcpController(
                gateway = gw,
                scope = testScope,
                sessionStore = store,
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.example.workers.dev") },
                onNotice = {},
                onRequireSignedOutState = { signedOutCalled = true }
            )

            controller.discoverTools()
            val after401 = withTimeout(5_000) {
                controller.state.first { !it.isBusy && it.lastError != null }
            }
            assertFalse("MCP_UNAUTHORIZED must NOT sign out ACI owner", signedOutCalled)
            assertTrue("Expected 'Bad Microworker key' in lastError, got: ${after401.lastError}", after401.lastError?.contains("Bad Microworker key") == true)

            returnUnauthorized = false
            controller.refreshStatus()
            val afterOk = withTimeout(5_000) {
                controller.state.first { !it.isLoading && it.serverName != null }
            }
            assertEquals("microworker-mcp", afterOk.serverName)
            assertEquals("2.4.1", afterOk.serverVersion)
            assertEquals(listOf("get_account", "list_tasks"), afterOk.discoveredTools.map { it.name })
        } finally {
            testScope.coroutineContext[Job]?.cancelAndJoin()
        }
    }

    @Test
    fun homeQuickAccessChipsRemainVisibleDuringActiveChatAndTriggerNavigation() {
        var openedIntegrations = false
        var openedMicroworker = false
        var openedOpportunities = false
        composeRule.setContent {
            AciTheme {
                HomeScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci.example.workers.dev",
                        latencyMs = 42,
                        workerVersion = "1.0.0",
                        d1Ready = true,
                        r2Ready = true,
                        checkedAtMillis = 1L
                    ),
                    networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                    turns = listOf(
                        ConversationTurn(
                            id = "t1",
                            role = TurnRole.User,
                            content = "Hello ACI",
                            timestampMillis = 1000L,
                            status = TurnStatus.Delivered
                        )
                    ),
                    promptDraft = "",
                    stagedFiles = emptyList(),
                    attachedFileIds = emptySet(),
                    isSendingTurn = false,
                    onPromptChange = {},
                    onSendPrompt = {},
                    onStageUris = {},
                    onToggleAttachFile = {},
                    onClearConversation = {},
                    onNavigateToSettings = {},
                    onNavigateToFiles = {},
                    onNavigateToIntegrations = { openedIntegrations = true },
                    onNavigateToMicroworker = { openedMicroworker = true },
                    onNavigateToOpportunities = { openedOpportunities = true }
                )
            }
        }

        composeRule.onNodeWithTag("home_chip_integrations").performClick()
        composeRule.onNodeWithTag("home_chip_microworker").performClick()
        composeRule.onNodeWithTag("home_chip_opportunities").performClick()
        assertTrue(openedIntegrations)
        assertTrue(openedMicroworker)
        assertTrue(openedOpportunities)
    }

    @Test
    fun integrationsConnectedHubsAlwaysVisibleWhenUnconfigured() {
        var openedMw = false
        var openedOpp = false
        composeRule.setContent {
            AciTheme {
                IntegrationsScreen(
                    connectionState = BackendConnectionState.NotConfigured,
                    state = WorkspaceUiState(),
                    onRefresh = {},
                    onToggleApproval = { _, _ -> },
                    onTestRoute = { _, _ -> },
                    onNavigateToSettings = {},
                    onNavigateToMicroworker = { openedMw = true },
                    onNavigateToOpportunities = { openedOpp = true }
                )
            }
        }

        composeRule.onNodeWithTag("integrations_connected_hubs_card").assertIsDisplayed()
        composeRule.onNodeWithTag("integrations_hub_microworker").performClick()
        composeRule.onNodeWithTag("integrations_hub_opportunities").performClick()
        assertTrue(openedMw)
        assertTrue(openedOpp)
    }

    @Test
    fun mcpSectionDisplaysServerVersionDiscoveredToolNamesAndRecoveryHint() {
        composeRule.setContent {
            AciTheme {
                Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                    MicroworkerMcpSection(
                        isBackendConfigured = true,
                        state = MicroworkerMcpUiState(
                            isConfigured = true,
                            healthStatus = "connected",
                            serverName = "microworker-mcp",
                            serverVersion = "2.4.1",
                            negotiatedProtocolVersion = "2025-03-26",
                            lastSyncedAt = 1735000000000L,
                            discoveredTools = listOf(
                                McpDiscoveredToolItem("get_account"),
                                McpDiscoveredToolItem("list_tasks")
                            ),
                            lastError = "401 unauthorized on previous check"
                        ),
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

        composeRule.onNodeWithText("Server: microworker-mcp v2.4.1 • Protocol: 2025-03-26").assertIsDisplayed()
        composeRule.onNodeWithText("get_account").assertIsDisplayed()
        composeRule.onNodeWithText("list_tasks").assertIsDisplayed()
        composeRule.onNodeWithTag("mcp_recovery_hint_text").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun opportunityDashboardShowsMonitoringSummaryHonestZeroAndSourceLinkWhenPopulated() {
        val sampleOpp = DiscoveredOpportunity(
            id = "opp_1",
            platformKey = "arbeitnow",
            title = "Remote QA Specialist",
            description = "Testing",
            category = "qa",
            difficulty = "easy",
            rewardUsd = 25.0,
            rewardRawText = "$25 USD fixed",
            estMinutesMin = 30,
            estMinutesMax = 60,
            estHourlyUsd = 25.0,
            isRewardEstimated = false,
            isTimeEstimated = true,
            regionScope = "worldwide",
            countries = emptyList(),
            namibiaEligibility = "eligible",
            positionsAvailable = 1,
            availabilityStatus = "available",
            sourceUrl = "https://www.arbeitnow.com/jobs/remote-qa",
            proofType = "link",
            evidenceRequirements = emptyList(),
            rejectionRisk = "low",
            riskFlags = emptyList(),
            rankScore = 82.0,
            rankReasons = emptyList(),
            isDuplicate = false,
            workflowState = "discovered",
            timeSpentMinutes = 0,
            confirmedEarningUsd = 0.0,
            pendingRewardUsd = 0.0,
            ownerNotes = null,
            firstSeenAt = 1L,
            lastSeenAt = 1L,
            expiresAt = null
        )
        composeRule.setContent {
            AciTheme {
                OpportunityDashboardScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci.example.workers.dev",
                        latencyMs = 50,
                        workerVersion = "1.0",
                        d1Ready = true,
                        r2Ready = true,
                        checkedAtMillis = 1L
                    ),
                    state = OpportunityUiState(
                        monitorSettings = OpportunityMonitorSettings(lastDiscoveredCount = 1),
                        platforms = listOf(
                            OpportunityPlatformItem(
                                platformKey = "arbeitnow",
                                displayName = "Arbeitnow",
                                websiteUrl = "https://www.arbeitnow.com",
                                accessMode = "public_api",
                                apiAvailable = true,
                                workerListingApiSupported = true,
                                enabled = true,
                                zeroCostCompliant = true,
                                namibiaAccessNote = "Worldwide listings allowed"
                            )
                        ),
                        opportunities = listOf(sampleOpp)
                    ),
                    onRefresh = {},
                    onFilterChipChange = {},
                    onSearchQueryChange = {},
                    onSearchSubmit = {},
                    onRunMonitorNow = {},
                    onSaveMonitorSettings = { _, _, _, _, _ -> },
                    onTogglePlatformEnabled = { _, _ -> },
                    onOpenDetail = {},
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

        composeRule.onNodeWithTag("opp_monitoring_summary_card").assertIsDisplayed()
        composeRule.onNodeWithText("1 LIVE SOURCE(S) ENABLED").assertIsDisplayed()
        composeRule.onNodeWithTag("opp_dashboard_list")
            .performScrollToNode(hasTestTag("opp_source_link_opp_1"))
        composeRule.onNodeWithTag("opp_source_link_opp_1").assertIsDisplayed()
        composeRule.onNodeWithText("NAMIBIA ELIGIBLE").assertIsDisplayed()
    }
}
