package com.example

import android.net.Uri
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccessMode
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveSlotStatus
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.deleteDriveFile
import com.example.core.network.fetchAiConfig
import com.example.core.network.listDriveFiles
import com.example.core.network.startDriveOAuthWithAccessMode
import com.example.core.network.syncDriveSlot
import com.example.core.network.uploadDriveFile
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.AciViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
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
import java.io.File
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger

@OptIn(ExperimentalCoroutinesApi::class)
class GoogleConnectorTest {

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

    private suspend fun createAuthenticatedSession(
        scope: TestScope,
        clockMillis: Long = 1_700_000_000_000L
    ): Pair<OwnerSessionStore, DataStore<Preferences>> {
        val sessionStore = OwnerSessionStore(
            dataStore = createTestDataStore(scope, "connector_session.preferences_pb"),
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clockMillis },
            ioDispatcher = testDispatcher
        )
        sessionStore.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-valid-session-token-123456",
                expiresAtMillis = clockMillis + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@aci.local", "ACI Owner")
            )
        )
        val settingsDs = createTestDataStore(scope, "connector_settings.preferences_pb")
        SettingsRepository(settingsDs).updateWorkerBaseUrl("https://aci-test.workers.dev")
        return sessionStore to settingsDs
    }

    private fun customizeMock(handler: (Request) -> Response): (OkHttpClient.Builder) -> Unit = { builder ->
        builder.addInterceptor { chain -> handler(chain.request()) }
    }

    private fun jsonResponse(request: Request, code: Int, json: String): Response =
        Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "Error")
            .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
            .build()

    @Test
    fun `401 DRIVE_AUTH_EXPIRED does not clear owner session whereas 401 UNAUTHORIZED does`() =
        runTest(testDispatcher) {
            val (store, _) = createAuthenticatedSession(this)
            val gateway = BackendGateway(
                sessionStore = store,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = customizeMock { req ->
                    if (req.url.encodedPath.contains("/drive/slots/1/files")) {
                        jsonResponse(
                            req,
                            401,
                            """{"code":"DRIVE_AUTH_EXPIRED","message":"Google OAuth token for slot 1 was revoked."}"""
                        )
                    } else {
                        jsonResponse(
                            req,
                            401,
                            """{"code":"UNAUTHORIZED","message":"Owner session expired."}"""
                        )
                    }
                }
            )

            val driveErr = gateway.listDriveFiles("https://aci-test.workers.dev", 15, slotIndex = 1)
            assertTrue(driveErr.isFailure)
            val apiEx = driveErr.exceptionOrNull() as? BackendApiException
            assertEquals("DRIVE_AUTH_EXPIRED", apiEx?.code)
            assertNotNull("Owner session must remain valid after DRIVE_AUTH_EXPIRED", store.getValidToken())

            val ownerErr = gateway.fetchAiConfig("https://aci-test.workers.dev", 15)
            assertTrue(ownerErr.isFailure)
            assertNull("Owner session must clear on owner 401 UNAUTHORIZED", store.getValidToken())
        }

    @Test
    fun `drive gateway handles oauth mode, small multipart upload, large chunked resumable upload, delete confirm, and sync`() =
        runTest(testDispatcher) {
            val (store, _) = createAuthenticatedSession(this)
            val capturedRanges = mutableListOf<String>()

            val gateway = BackendGateway(
                sessionStore = store,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = customizeMock { req ->
                    val path = req.url.encodedPath
                    when {
                        path.endsWith("/oauth/start") -> {
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            assertTrue(buf.readUtf8().contains("readwrite"))
                            jsonResponse(
                                req,
                                200,
                                """{"authorization_url":"https://accounts.google.com/o/oauth2/v2/auth?state=abc","slot_index":2,"access_mode":"readwrite","requested_scopes":["https://www.googleapis.com/auth/drive"],"expires_at":1700000600000}"""
                            )
                        }
                        path.endsWith("/files/upload") -> {
                            jsonResponse(
                                req,
                                201,
                                """{"slot_index":2,"file":{"id":"small-1","name":"note.txt","mimeType":"text/plain","sizeBytes":5,"isFolder":false,"canEdit":true,"canDelete":true,"canRename":true}}"""
                            )
                        }
                        path.endsWith("/files/upload/resumable/start") -> {
                            jsonResponse(
                                req,
                                201,
                                """{"slot_index":2,"upload_session_id":"rsess-1","total_size_bytes":4718592,"expires_at":1700003600000}"""
                            )
                        }
                        path.endsWith("/files/upload/resumable/rsess-1") -> {
                            val range = req.header("Content-Range") ?: ""
                            capturedRanges.add(range)
                            if (capturedRanges.size < 3) {
                                jsonResponse(
                                    req,
                                    200,
                                    """{"slot_index":2,"completed":false,"bytes_uploaded":${capturedRanges.size * 2_097_152}}"""
                                )
                            } else {
                                jsonResponse(
                                    req,
                                    200,
                                    """{"slot_index":2,"completed":true,"bytes_uploaded":4718592,"file":{"id":"large-1","name":"big.bin","mimeType":"application/octet-stream","sizeBytes":4718592,"isFolder":false,"canEdit":true,"canDelete":true,"canRename":true}}"""
                                )
                            }
                        }
                        path.endsWith("/files/large-1") && req.method == "DELETE" -> {
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            val bodyText = buf.readUtf8()
                            assertTrue(bodyText.contains(""""confirm":true"""))
                            assertTrue(bodyText.contains(""""confirm_file_id":"large-1""""))
                            jsonResponse(
                                req,
                                200,
                                """{"slot_index":2,"file_id":"large-1","deleted":true,"mode":"trashed"}"""
                            )
                        }
                        path.endsWith("/sync") && req.method == "POST" -> {
                            jsonResponse(
                                req,
                                200,
                                """{"slot_index":2,"mode":"incremental","files_indexed_or_updated":4,"files_removed":1,"total_active_indexed":12,"synced_at":1700000050000}"""
                            )
                        }
                        else -> jsonResponse(req, 404, """{"code":"NOT_FOUND","message":"unmatched"}""")
                    }
                }
            )

            // 1. Read-write OAuth start returns HTTPS URL
            val authUrl = gateway.startDriveOAuthWithAccessMode(
                "https://aci-test.workers.dev",
                15,
                slotIndex = 2,
                accessMode = DriveAccessMode.ReadWrite
            ).getOrThrow()
            assertTrue(authUrl.startsWith("https://accounts.google.com/"))

            // 2. Small multipart upload (5 bytes <= 4MB)
            val smallFile = gateway.uploadDriveFile(
                rawUrl = "https://aci-test.workers.dev",
                timeoutSeconds = 15,
                slotIndex = 2,
                fileName = "note.txt",
                mimeType = "text/plain",
                bytes = "hello".encodeToByteArray()
            ).getOrThrow()
            assertEquals("small-1", smallFile.id)

            // 3. Large resumable upload (4.5 MiB -> 3 chunks of 2MiB, 2MiB, 0.5MiB)
            val largeBytes = ByteArray(4_718_592) { 0x41 }
            val largeFile = gateway.uploadDriveFile(
                rawUrl = "https://aci-test.workers.dev",
                timeoutSeconds = 30,
                slotIndex = 2,
                fileName = "big.bin",
                mimeType = "application/octet-stream",
                bytes = largeBytes
            ).getOrThrow()
            assertEquals("large-1", largeFile.id)
            assertEquals(3, capturedRanges.size)
            assertEquals("bytes 0-2097151/4718592", capturedRanges[0])
            assertEquals("bytes 2097152-4194303/4718592", capturedRanges[1])
            assertEquals("bytes 4194304-4718591/4718592", capturedRanges[2])

            // 4. Confirmed delete & Sync
            val delRes = gateway.deleteDriveFile(
                "https://aci-test.workers.dev",
                15,
                slotIndex = 2,
                fileId = "large-1",
                permanent = false
            ).getOrThrow()
            assertTrue(delRes.deleted)

            val syncReport = gateway.syncDriveSlot("https://aci-test.workers.dev", 15, slotIndex = 2).getOrThrow()
            assertEquals("incremental", syncReport.mode)
            assertEquals(12, syncReport.totalActiveIndexed)
        }

    @Test
    fun `AciViewModel loads AI config, attaches Drive file, submits grounded prompt, and updates citations`() =
        kotlinx.coroutines.runBlocking {
            Dispatchers.setMain(kotlinx.coroutines.test.UnconfinedTestDispatcher())
            val dsJob = kotlinx.coroutines.SupervisorJob()
            val dsScope = kotlinx.coroutines.CoroutineScope(dsJob + Dispatchers.IO)
            val now = 1_700_000_000_000L
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_connector_session.preferences_pb") }
            )
            val settingsDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_connector_settings.preferences_pb") }
            )
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(
                    keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                    base64 = jvmBase64
                ),
                clock = { now }
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "owner-valid-session-token-123456",
                    expiresAtMillis = now + 86_400_000L,
                    owner = OwnerProfile("owner-1", "owner@aci.local", "ACI Owner")
                )
            )
            SettingsRepository(settingsDs).updateWorkerBaseUrl("https://aci-test.workers.dev")
            val chatTurnCount = AtomicInteger(0)

            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = customizeMock { req ->
                    val path = req.url.encodedPath
                    when {
                        path == "/v1/health" -> jsonResponse(
                            req,
                            200,
                            """{"status":"ok","d1_ready":true,"r2_ready":false,"r2_optional":true}"""
                        )
                        path == "/v1/owner/session" -> jsonResponse(
                            req,
                            200,
                            """{"session_id":"sess-1","owner":{"id":"owner-1","email":"owner@aci.local","display_name":"ACI Owner"}}"""
                        )
                        path == "/v1/ai/config" -> jsonResponse(
                            req,
                            200,
                            """{"provider":"gemini","configured":true,"default_model":"gemini-3.5-flash-lite","allowed_models":["gemini-3.5-flash-lite"],"streaming_supported":true,"structured_output_supported":true}"""
                        )
                        path == "/v1/drive/slots" -> jsonResponse(
                            req,
                            200,
                            """{"slots":[{"slot_index":1,"slot_code":"DRV-01","linked_email":"work@gmail.com","display_label":"Work","status":"linked","status_note":"Linked","access_mode":"readwrite","can_write":true,"linked":true,"last_synced_at":1700000010000,"indexed_file_count":8}]}"""
                        )
                        path == "/v1/chat/turns" -> {
                            chatTurnCount.incrementAndGet()
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            val reqJson = buf.readUtf8()
                            assertTrue(reqJson.contains("doc-spec-1"))
                            assertTrue(reqJson.contains("gemini-3.5-flash-lite"))
                            jsonResponse(
                                req,
                                200,
                                """{
                                  "turn_id":"turn-101",
                                  "conversation_id":"conv-88",
                                  "provider":"gemini",
                                  "model":"gemini-3.5-flash-lite",
                                  "reply":"Grounded summary from architecture.md",
                                  "usage":{"prompt_tokens":120,"candidates_tokens":45,"total_tokens":165},
                                  "latency_ms":420,
                                  "sources":[{"source_type":"drive_file","drive_slot_index":1,"drive_file_id":"doc-spec-1","file_name":"architecture.md","mime_type":"text/markdown","grounding_mode":"extracted_text","excerpt_preview":"# Architecture"}],
                                  "warnings":["firmware.bin is opaque binary"],
                                  "saved_drive_file":{"slot_index":1,"file_id":"saved-99","name":"summary.md"}
                                }"""
                            )
                        }
                        path == "/v1/creations" -> jsonResponse(req, 200, """{"items":[]}""")
                        else -> jsonResponse(req, 200, """{"status":"ok"}""")
                    }
                }
            )

            val deps = object : AciDependencies {
                override val settingsRepository = SettingsRepository(settingsDs)
                override val stagedFilesFlow: Flow<List<StagedFile>> = MutableStateFlow(emptyList())
                override val networkStatusFlow: Flow<DeviceNetworkStatus> =
                    MutableStateFlow(DeviceNetworkStatus.Online("Wi-Fi"))
                override val ownerSessionStore = store
                override val backendGateway = gateway
                override val taskTracker = TaskTracker()
                override suspend fun stageUris(uris: List<Uri>) = Result.success(emptyList<StagedFile>())
                override suspend fun removeStagedFile(id: String) = Unit
                override suspend fun clearAllStagedFiles() = Unit
            }

            val viewModelStore = androidx.lifecycle.ViewModelStore()
            try {
                val viewModel = AciViewModel(deps)
                viewModelStore.put("vm", viewModel)
                kotlinx.coroutines.withTimeout(5_000) {
                    while (!viewModel.aiConfig.value.configured ||
                        viewModel.driveSlots.value.first().status != DriveSlotStatus.Linked
                    ) {
                        kotlinx.coroutines.delay(20)
                    }
                }

                assertEquals("gemini-3.5-flash-lite", viewModel.aiConfig.value.defaultModel)
                assertTrue(viewModel.aiConfig.value.configured)
                assertEquals(DriveSlotStatus.Linked, viewModel.driveSlots.value.first().status)
                assertEquals(DriveAccessMode.ReadWrite, viewModel.driveSlots.value.first().accessMode)

                viewModel.selectGeminiModel("gemini-2.5-flash")
                assertEquals("gemini-3.5-flash-lite", viewModel.selectedGeminiModel.value)
                viewModel.toggleAttachDriveFile(
                    slotIndex = 1,
                    file = DriveFileItem(
                        id = "doc-spec-1",
                        name = "architecture.md",
                        mimeType = "text/markdown",
                        sizeBytes = 1024L
                    )
                )
                viewModel.configureSaveReplyToDrive(slotIndex = 1, fileName = "summary.md")
                viewModel.updatePromptDraft("Summarize architecture")
                viewModel.submitPrompt()

                kotlinx.coroutines.withTimeout(5_000) {
                    while (viewModel.conversationTurns.value.none { it.role == TurnRole.Assistant }) {
                        kotlinx.coroutines.delay(20)
                    }
                }

                assertEquals(1, chatTurnCount.get())
                assertEquals("conv-88", viewModel.activeConversationId.value)
                val assistantTurn = viewModel.conversationTurns.value.last { it.role == TurnRole.Assistant }
                assertEquals("Grounded summary from architecture.md", assistantTurn.content)
                assertEquals("gemini-3.5-flash-lite", assistantTurn.model)
                assertEquals(165, assistantTurn.usage?.totalTokens)
                assertEquals(1, assistantTurn.sources.size)
                assertEquals("architecture.md", assistantTurn.sources.first().fileName)
                assertEquals("summary.md", assistantTurn.savedToDriveFileName)
                assertTrue(assistantTurn.warnings.any { it.contains("firmware.bin") })
            } finally {
                viewModelStore.clear()
                dsJob.cancel()
            }
        }
}
