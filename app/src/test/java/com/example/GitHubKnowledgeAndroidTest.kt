package com.example

import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import com.example.core.data.LocalUploadPayload
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveSlotStatus
import com.example.core.model.FileSyncState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.GitHubKnowledgeItemDto
import com.example.core.network.GitHubKnowledgeReadResponse
import com.example.core.network.listGitHubKnowledge
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.GitHubKnowledgeUiState
import com.example.ui.StorageController
import com.example.ui.screens.StorageScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class GitHubKnowledgeAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun createTestDataStore(scope: TestScope, fileName: String): DataStore<Preferences> =
        PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), fileName) }
        )

    private suspend fun createSessionStore(dataStore: DataStore<Preferences>): OwnerSessionStore {
        val now = 1_700_000_000_000L
        val store = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { now }
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-valid-gh-knowledge-token",
                expiresAtMillis = now + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@aci.local", "ACI Owner")
            )
        )
        return store
    }

    private fun jsonResponse(req: Request, code: Int, json: String): Response =
        Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "Error")
            .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
            .build()

    private fun TestScope.awaitCondition(timeoutMs: Long = 3_000L, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (!predicate() && System.currentTimeMillis() < deadline) {
            testScheduler.runCurrent()
            if (!predicate()) {
                Thread.sleep(20L)
            }
        }
        testScheduler.runCurrent()
    }

    private fun fakeDeps(
        gateway: BackendGateway,
        sessionStore: OwnerSessionStore,
        dataStore: DataStore<Preferences>
    ): AciDependencies {
        val tracker = TaskTracker()
        return object : AciDependencies {
            override val settingsRepository: SettingsRepository = SettingsRepository(dataStore)
            override val stagedFilesFlow: Flow<List<StagedFile>> = MutableStateFlow(emptyList())
            override val networkStatusFlow: Flow<DeviceNetworkStatus> =
                MutableStateFlow(DeviceNetworkStatus.Online("Wi-Fi"))
            override val ownerSessionStore: OwnerSessionStore = sessionStore
            override val backendGateway: BackendGateway = gateway
            override val taskTracker: TaskTracker = tracker
            override suspend fun stageUris(uris: List<android.net.Uri>): Result<List<StagedFile>> =
                Result.success(emptyList())
            override suspend fun removeStagedFile(id: String) = Unit
            override suspend fun clearAllStagedFiles() = Unit
        }
    }

    @Test
    fun `GITHUB_UNAUTHORIZED 401 does not clear owner session and surfaces actionable message`() =
        runTest(testDispatcher) {
            val ds = createTestDataStore(this, "gh_401.preferences_pb")
            val sessionStore = createSessionStore(ds)
            val signedOutCalled = AtomicBoolean(false)
            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        jsonResponse(
                            chain.request(),
                            401,
                            """{"code":"GITHUB_UNAUTHORIZED","message":"GitHub rejected ACI_GH_TOKEN"}"""
                        )
                    }
                }
            )
            val result = gateway.listGitHubKnowledge("https://aci.stassenaci.workers.dev", 20)
            assertTrue(result.isFailure)
            val ex = result.exceptionOrNull() as BackendApiException
            assertEquals("GITHUB_UNAUTHORIZED", ex.code)
            assertNotNull("Owner session must remain intact on GitHub 401", sessionStore.hydrateCacheIfNeeded())

            val controller = StorageController(
                container = fakeDeps(gateway, sessionStore, ds),
                scope = this,
                sessionStore = sessionStore,
                taskTracker = TaskTracker(),
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev") },
                onNotice = {},
                onRequireSignedOutState = { signedOutCalled.set(true) },
                backupRetryDelayMs = 0L
            )
            controller.refreshGitHubKnowledge()
            awaitCondition { controller.githubKnowledgeState.value.errorMessage != null }
            assertEquals(false, signedOutCalled.get())
            assertTrue(
                "Expected ACI_GH_TOKEN message, got: ${controller.githubKnowledgeState.value.errorMessage}",
                controller.githubKnowledgeState.value.errorMessage?.contains("ACI_GH_TOKEN") == true
            )
        }

    @Test
    fun `saveGitHubKnowledge sends exact expectedSha without silently overwriting stale remote versions`() =
        runTest(testDispatcher) {
            val ds = createTestDataStore(this, "gh_sha.preferences_pb")
            val sessionStore = createSessionStore(ds)
            val putBodyRef = AtomicReference<String?>(null)
            val readCalled = AtomicBoolean(false)
            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when {
                            req.url.encodedPath == "/v1/knowledge/read" -> {
                                readCalled.set(true)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"path":"notes/plan.md","content":"Remote newer","sha":"newersha123456","size_bytes":12,"branch":"aci-knowledge","repository":"stassenaci-byte/ACI"}"""
                                )
                            }
                            req.url.encodedPath == "/v1/knowledge" && req.method == "PUT" -> {
                                val buf = Buffer()
                                req.body?.writeTo(buf)
                                val body = buf.readUtf8()
                                putBodyRef.set(body)
                                jsonResponse(
                                    req,
                                    409,
                                    """{"code":"STALE_DOCUMENT_VERSION","message":"Document changed since last read."}"""
                                )
                            }
                            else -> jsonResponse(req, 200, """{"provider":"github","repository":"stassenaci-byte/ACI","branch":"aci-knowledge","items":[],"truncated":false}""")
                        }
                    }
                }
            )

            val controller = StorageController(
                container = fakeDeps(gateway, sessionStore, ds),
                scope = this,
                sessionStore = sessionStore,
                taskTracker = TaskTracker(),
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev") },
                onNotice = {},
                onRequireSignedOutState = {},
                backupRetryDelayMs = 0L
            )

            controller.saveGitHubKnowledge("notes/plan.md", "My stale edit", expectedSha = "oldsha1234567")
            awaitCondition { controller.githubKnowledgeState.value.errorMessage != null }

            assertEquals("Save must NOT silently re-read to overwrite latest SHA", false, readCalled.get())
            assertTrue(
                "Expected oldsha1234567 in PUT body, got: ${putBodyRef.get()}",
                putBodyRef.get()?.contains("oldsha1234567") == true
            )
            assertTrue(
                "Expected Document changed message, got: ${controller.githubKnowledgeState.value.errorMessage}",
                controller.githubKnowledgeState.value.errorMessage?.contains("Document changed") == true
            )
        }

    @Test
    fun `backupConversationToGitHub retries transient 503 and preserves honest error on 409 conflict`() =
        runTest(testDispatcher) {
            val ds = createTestDataStore(this, "gh_backup.preferences_pb")
            val sessionStore = createSessionStore(ds)
            val writeAttempts = AtomicInteger(0)
            val forceConflict = AtomicBoolean(false)
            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when {
                            req.url.encodedPath == "/v1/knowledge/read" ->
                                jsonResponse(req, 404, """{"code":"GITHUB_NOT_FOUND","message":"Not found"}""")
                            req.url.encodedPath == "/v1/knowledge" && req.method == "PUT" -> {
                                val attempt = writeAttempts.incrementAndGet()
                                when {
                                    forceConflict.get() -> jsonResponse(
                                        req,
                                        409,
                                        """{"code":"STALE_DOCUMENT_VERSION","message":"Newer remote backup exists."}"""
                                    )
                                    attempt == 1 -> jsonResponse(
                                        req,
                                        503,
                                        """{"code":"GITHUB_UPSTREAM_ERROR","message":"Temporary outage"}"""
                                    )
                                    else -> jsonResponse(
                                        req,
                                        200,
                                        """{"saved":true,"provider":"github","path":"conversations/conv_1.md","sha":"sha_backup_v1","size_bytes":80,"branch":"aci-knowledge","repository":"stassenaci-byte/ACI"}"""
                                    )
                                }
                            }
                            else -> jsonResponse(req, 200, """{"items":[]}""")
                        }
                    }
                }
            )

            val controller = StorageController(
                container = fakeDeps(gateway, sessionStore, ds),
                scope = this,
                sessionStore = sessionStore,
                taskTracker = TaskTracker(),
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev") },
                onNotice = {},
                onRequireSignedOutState = {},
                backupRetryDelayMs = 0L
            )

            val turns = listOf(
                ConversationTurn(id = "t1", role = TurnRole.User, content = "Hello", timestampMillis = 1L),
                ConversationTurn(id = "t2", role = TurnRole.Assistant, content = "Hi!", timestampMillis = 2L)
            )
            controller.backupConversationToGitHub("conv_1", turns)
            awaitCondition { controller.githubKnowledgeState.value.lastBackedUpPath != null }
            assertEquals(2, writeAttempts.get())
            assertEquals("conversations/conv_1.md", controller.githubKnowledgeState.value.lastBackedUpPath)
            assertNull(controller.githubKnowledgeState.value.backupErrorMessage)

            // Now force 409 conflict on another conversation; must NOT overwrite or retry blindly
            writeAttempts.set(0)
            forceConflict.set(true)
            controller.backupConversationToGitHub("conv_2", turns)
            awaitCondition { controller.githubKnowledgeState.value.backupErrorMessage != null }
            assertEquals(1, writeAttempts.get())
            assertTrue(
                "Expected newer remote version message, got: ${controller.githubKnowledgeState.value.backupErrorMessage}",
                controller.githubKnowledgeState.value.backupErrorMessage?.contains("newer remote version") == true
            )
            assertNull("Manual errorMessage must not be clobbered by auto-backup failure", controller.githubKnowledgeState.value.errorMessage)
        }

    @Test
    fun `StorageScreen displays GitHub docs opens reader dialog and enters SHA-checked edit mode`() {
        var openedPath: String? = null
        var savedTriple: Triple<String, String, String?>? = null
        val state = GitHubKnowledgeUiState(
            repository = "stassenaci-byte/ACI",
            branch = "aci-knowledge",
            hasLoadedOnce = true,
            items = listOf(
                GitHubKnowledgeItemDto(path = "notes/alpha.md", sizeBytes = 42L, sha = "abc1234567890")
            ),
            openedDocument = GitHubKnowledgeReadResponse(
                path = "notes/alpha.md",
                content = "# Alpha Note\n\nBody text",
                sha = "abc1234567890",
                sizeBytes = 25L,
                branch = "aci-knowledge",
                repository = "stassenaci-byte/ACI"
            )
        )

        composeRule.setContent {
            var uiState by androidx.compose.runtime.remember { mutableStateOf(state) }
            AciTheme {
                StorageScreen(
                    driveSlots = (1..5).map { idx ->
                        DriveAccountSlot(
                            slotIndex = idx,
                            slotCode = "0$idx",
                            linkedEmail = null,
                            displayLabel = null,
                            status = DriveSlotStatus.Unlinked,
                            statusNote = "Unlinked"
                        )
                    },
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci.stassenaci.workers.dev",
                        latencyMs = 20L,
                        workerVersion = "1.0.0",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 0L
                    ),
                    onInitiateSlotLink = {},
                    onNavigateToSettings = {},
                    githubKnowledgeState = uiState,
                    onReadGitHubKnowledge = { openedPath = it },
                    onDismissOpenedGitHubDocument = { uiState = uiState.copy(openedDocument = null) },
                    onSaveGitHubKnowledge = { p, c, s -> savedTriple = Triple(p, c, s) },
                    isOwnerAuthenticated = true
                )
            }
        }

        composeRule.onNodeWithTag("github_knowledge_refresh_button").assertHeightIsAtLeast(48.dp)
        composeRule.onNodeWithTag("github_knowledge_reader_dialog").assertIsDisplayed()
        composeRule.onNodeWithTag("github_knowledge_reader_content").assertIsDisplayed()
        composeRule.onNodeWithTag("github_knowledge_edit_button").performClick()
        composeRule.waitForIdle()

        composeRule.onNodeWithText("Updating notes/alpha.md (expected SHA abc1234)")
            .performScrollTo()
            .assertIsDisplayed()
        composeRule.onNodeWithTag("github_knowledge_content_input")
            .performScrollTo()
            .performTextClearance()
        composeRule.onNodeWithTag("github_knowledge_content_input")
            .performScrollTo()
            .performTextInput("Updated note body")
        composeRule.onNodeWithTag("github_knowledge_save_button")
            .performScrollTo()
            .assertIsEnabled()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()

        assertEquals(Triple("notes/alpha.md", "Updated note body", "abc1234567890"), savedTriple)
        assertNull(openedPath)
    }
}
