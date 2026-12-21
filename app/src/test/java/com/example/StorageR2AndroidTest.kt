package com.example

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import com.example.core.data.LocalUploadPayload
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.BackendConnectionState
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveSlotStatus
import com.example.core.model.FileSyncState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.RemoteFileItem
import com.example.core.model.StagedFile
import com.example.core.model.StorageBucketHealthSummary
import com.example.core.model.StorageHealthSummary
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.deleteRemoteFile
import com.example.core.network.downloadCreationArtifact
import com.example.core.network.downloadRemoteFile
import com.example.core.network.fetchRemoteFiles
import com.example.core.network.fetchStorageAudit
import com.example.core.network.fetchStorageStatus
import com.example.core.network.runStorageMaintenance
import com.example.core.network.uploadFileToR2
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.AciViewModel
import com.example.ui.AutonomousStorageUiState
import com.example.ui.RemoteFilesUiState
import com.example.ui.screens.AutonomousStorageSection
import com.example.ui.screens.FilesScreen
import com.example.ui.screens.StorageScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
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
import org.junit.Assert.assertTrue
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

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class StorageR2AndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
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

    private suspend fun createSessionStore(
        dataStore: DataStore<Preferences>,
        clockMillis: Long = 1_700_000_000_000L
    ): OwnerSessionStore {
        val store = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clockMillis }
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-valid-r2-token-123456",
                expiresAtMillis = clockMillis + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@aci.local", "ACI Owner")
            )
        )
        return store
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
    fun `Drive linking does not start OAuth when Worker URL is not configured`() {
        val oauthCalls = AtomicInteger(0)
        val settingsCalls = AtomicInteger(0)
        composeRule.setContent {
            AciTheme {
                StorageScreen(
                    driveSlots = listOf(
                        DriveAccountSlot(
                            slotIndex = 1,
                            slotCode = "DRV-01",
                            linkedEmail = null,
                            displayLabel = null,
                            status = DriveSlotStatus.Unlinked,
                            statusNote = "Not linked"
                        )
                    ),
                    connectionState = BackendConnectionState.NotConfigured,
                    onInitiateSlotLink = { oauthCalls.incrementAndGet() },
                    onNavigateToSettings = { settingsCalls.incrementAndGet() }
                )
            }
        }

        composeRule.onNodeWithTag("storage_list")
            .performScrollToNode(hasTestTag("drive_slot_link_1"))
        composeRule.onNodeWithTag("drive_slot_link_1").performClick()
        composeRule.onNodeWithTag("dialog_go_settings").assertIsDisplayed()
        assertEquals(0, oauthCalls.get())

        composeRule.onNodeWithTag("dialog_go_settings").performClick()
        assertEquals(1, settingsCalls.get())
        assertEquals(0, oauthCalls.get())
    }

    @Test
    fun `Drive linking is blocked when backend reports missing Google OAuth configuration`() {
        val oauthCalls = AtomicInteger(0)
        composeRule.setContent {
            AciTheme {
                StorageScreen(
                    driveSlots = listOf(
                        DriveAccountSlot(
                            slotIndex = 1,
                            slotCode = "DRV-01",
                            linkedEmail = null,
                            displayLabel = null,
                            status = DriveSlotStatus.Unlinked,
                            statusNote = "Not linked"
                        )
                    ),
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 12,
                        workerVersion = "test",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1_700_000_000_000L,
                        googleOAuthReady = false,
                        tokenEncryptionReady = true
                    ),
                    onInitiateSlotLink = { oauthCalls.incrementAndGet() },
                    onNavigateToSettings = {}
                )
            }
        }

        composeRule.onNodeWithTag("drive_slot_link_1").performClick()
        composeRule.onNodeWithTag("dialog_go_settings").assertIsDisplayed()
        assertEquals(0, oauthCalls.get())
    }

    @Test
    fun `R2 presign PUT upload list download and confirmed delete roundtrip cleanly`() =
        runTest(testDispatcher) {
            val clock = 1_700_000_000_000L
            val sessionStore = createSessionStore(createTestDataStore(this, "r2_session.preferences_pb"), clock)
            val presigned = AtomicBoolean(false)
            val uploadedBytes = AtomicBoolean(false)
            val deletedConfirmed = AtomicBoolean(false)

            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = customizeMock { req ->
                    val path = req.url.encodedPath
                    when {
                        path == "/v1/files/presign" && req.method == "POST" -> {
                            presigned.set(true)
                            jsonResponse(
                                req,
                                201,
                                """{
                                  "file_id":"file-r2-1",
                                  "r2_bucket":"ORIGINAL_FILES",
                                  "r2_key":"owners/owner-1/uploads/file-r2-1/notes.md",
                                  "upload_url":"https://aci-test.stassenaci.workers.dev/v1/files/file-r2-1/upload?token=signed-abc",
                                  "method":"PUT",
                                  "expires_at":1700000900000
                                }"""
                            )
                        }
                        path == "/v1/files/file-r2-1/upload" && req.method == "PUT" -> {
                            assertEquals("signed-abc", req.url.queryParameter("token"))
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            assertEquals("# Notes from Android", buf.readUtf8())
                            uploadedBytes.set(true)
                            jsonResponse(
                                req,
                                200,
                                """{
                                  "file":{
                                    "id":"file-r2-1",
                                    "source_type":"android_upload",
                                    "r2_bucket":"ORIGINAL_FILES",
                                    "r2_key":"owners/owner-1/uploads/file-r2-1/notes.md",
                                    "original_filename":"notes.md",
                                    "mime_type":"text/markdown",
                                    "size_bytes":20,
                                    "sha256_hex":"abcdef1234",
                                    "processing_status":"ingested",
                                    "created_at":1700000000000,
                                    "updated_at":1700000001000
                                  }
                                }"""
                            )
                        }
                        path == "/v1/files" && req.method == "GET" -> jsonResponse(
                            req,
                            200,
                            """{"items":[{"id":"file-r2-1","source_type":"android_upload","r2_bucket":"ORIGINAL_FILES","r2_key":"owners/owner-1/uploads/file-r2-1/notes.md","original_filename":"notes.md","mime_type":"text/markdown","size_bytes":20,"sha256_hex":"abcdef1234","processing_status":"ingested","created_at":1700000000000,"updated_at":1700000001000}]}"""
                        )
                        path == "/v1/files/file-r2-1/download" && req.method == "GET" -> Response.Builder()
                            .request(req)
                            .protocol(Protocol.HTTP_1_1)
                            .code(200)
                            .message("OK")
                            .header("Content-Disposition", """attachment; filename="notes.md"""")
                            .header("X-ACI-SHA256", "abcdef1234")
                            .body("# Notes from Android".toResponseBody("text/markdown".toMediaType()))
                            .build()
                        path == "/v1/files/file-r2-1" && req.method == "DELETE" -> {
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            val reqBody = buf.readUtf8()
                            assertTrue(reqBody.contains(""""confirm":true"""))
                            assertTrue(reqBody.contains(""""confirm_file_id":"file-r2-1""""))
                            deletedConfirmed.set(true)
                            jsonResponse(
                                req,
                                200,
                                """{"deleted":true,"file_id":"file-r2-1","r2_bucket":"ORIGINAL_FILES","r2_key":"owners/owner-1/uploads/file-r2-1/notes.md"}"""
                            )
                        }
                        else -> jsonResponse(req, 404, """{"error":"NOT_FOUND"}""")
                    }
                }
            )

            val uploaded = gateway.uploadFileToR2(
                rawUrl = "https://aci-test.stassenaci.workers.dev",
                timeoutSeconds = 15,
                fileName = "notes.md",
                mimeType = "text/markdown",
                bytes = "# Notes from Android".toByteArray()
            ).getOrThrow()

            assertTrue(presigned.get())
            assertTrue(uploadedBytes.get())
            assertEquals("file-r2-1", uploaded.id)
            assertEquals("ORIGINAL_FILES", uploaded.r2Bucket)

            val listed = gateway.fetchRemoteFiles("https://aci-test.stassenaci.workers.dev", 15).getOrThrow()
            assertEquals(1, listed.size)
            assertEquals("notes.md", listed.first().originalFilename)

            val downloaded = gateway.downloadRemoteFile(
                "https://aci-test.stassenaci.workers.dev",
                15,
                "file-r2-1",
                "fallback.bin"
            ).getOrThrow()
            assertEquals("notes.md", downloaded.fileName)
            assertEquals("# Notes from Android", downloaded.bytes.decodeToString())
            assertEquals("abcdef1234", downloaded.sha256Hex)

            val deleted = gateway.deleteRemoteFile("https://aci-test.stassenaci.workers.dev", 15, "file-r2-1").getOrThrow()
            assertTrue(deleted.deleted)
            assertTrue(deletedConfirmed.get())
        }

    @Test
    fun `R2 503 outage preserves local staged file with Error syncState and supports Autonomous Storage Manager in AciViewModel`() =
        runBlocking {
            Dispatchers.setMain(UnconfinedTestDispatcher())
            val dsJob = SupervisorJob()
            val dsScope = CoroutineScope(dsJob + Dispatchers.IO)
            val now = 1_700_000_000_000L
            val sessionDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_r2_session.preferences_pb") }
            )
            val settingsDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_r2_settings.preferences_pb") }
            )
            val store = createSessionStore(sessionDs, now)
            SettingsRepository(settingsDs).updateWorkerBaseUrl("https://aci-test.stassenaci.workers.dev")

            val stagedList = MutableStateFlow(
                listOf(
                    StagedFile(
                        id = "local-1",
                        uriString = "content://docs/important.pdf",
                        displayName = "important.pdf",
                        mimeType = "application/pdf",
                        sizeBytes = 42,
                        addedAtMillis = now,
                        syncState = FileSyncState.StagedLocally
                    )
                )
            )
            val downloadedStages = mutableListOf<String>()
            val failPresign = AtomicBoolean(true)
            val maintCalls = AtomicInteger(0)

            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = customizeMock { req ->
                    val path = req.url.encodedPath
                    when {
                        path == "/v1/health" -> jsonResponse(
                            req,
                            200,
                            """{"status":"ok","d1_ready":true,"r2_ready":true,"r2_optional":true}"""
                        )
                        path == "/v1/owner/session" -> jsonResponse(
                            req,
                            200,
                            """{"session_id":"sess-r2","owner":{"id":"owner-1","email":"owner@aci.local","display_name":"ACI Owner"}}"""
                        )
                        path == "/v1/ai/config" -> jsonResponse(
                            req,
                            200,
                            """{"provider":"gemini","configured":true,"default_model":"gemini-3.5-flash-lite","allowed_models":["gemini-3.5-flash-lite"],"streaming_supported":true,"structured_output_supported":true}"""
                        )
                        path == "/v1/drive/slots" -> jsonResponse(req, 200, """{"slots":[]}""")
                        path == "/v1/files/presign" && failPresign.get() -> jsonResponse(
                            req,
                            503,
                            """{"code":"R2_NOT_CONFIGURED","message":"R2 bucket binding ORIGINAL_FILES unavailable."}"""
                        )
                        path == "/v1/creations/crt-1/download" -> Response.Builder()
                            .request(req)
                            .protocol(Protocol.HTTP_1_1)
                            .code(200)
                            .message("OK")
                            .header("Content-Disposition", """attachment; filename="brief-v1.md"""")
                            .body("# Creation Output".toResponseBody("text/markdown".toMediaType()))
                            .build()
                        path == "/v1/storage/status" -> jsonResponse(
                            req,
                            200,
                            """{
                              "checked_at":1700000050000,
                              "health_status":"attention_required",
                              "buckets":{
                                "ORIGINAL_FILES":{"bound":true,"reachable":true,"object_count":4,"total_bytes":4096,"error":null},
                                "DERIVED_FILES":{"bound":true,"reachable":true,"object_count":2,"total_bytes":1024,"error":null},
                                "CREATIONS_BUCKET":{"bound":true,"reachable":true,"object_count":1,"total_bytes":512,"error":null}
                              },
                              "d1_summary":{"total_files":4,"ingested_or_indexed":3,"pending_count":0,"stale_pending_count":0,"failed_count":1,"quarantined_count":1,"total_creations":1,"missing_creation_artifacts":0},
                              "anomalies":{"missing_r2_file_ids":[],"orphaned_r2_keys":[],"expired_temp_keys":["owners/owner-1/temp/t1/old.tmp"],"duplicate_groups":[],"stale_drive_sync_slots":[],"expired_drive_upload_session_ids":[],"stale_locked_job_ids":[]},
                              "warnings":["1 expired temp object ready for cleanup"]
                            }"""
                        )
                        path == "/v1/storage/maintain" -> {
                            maintCalls.incrementAndGet()
                            jsonResponse(
                                req,
                                200,
                                """{
                                  "job_id":"job-m1",
                                  "execution_id":"exec-m1",
                                  "ran_at":1700000060000,
                                  "actions":{
                                    "cleaned_expired_temp_count":1,
                                    "cleaned_d1_temp_rows":1,
                                    "recovered_file_ids":[],
                                    "stale_pending_marked_failed_ids":[],
                                    "quarantined_file_ids":[],
                                    "rebuilt_derived_file_ids":["derived-1"],
                                    "expired_drive_upload_sessions_closed":0,
                                    "stale_drive_sync_slots_reset":0,
                                    "reclaimed_stale_job_ids":[],
                                    "orphaned_r2_preserved_count":1,
                                    "duplicate_groups_detected":0
                                  },
                                  "warnings":[],
                                  "episodic_record_id":"kn-ep-1",
                                  "procedural_policies_updated":["Storage Policy: Temp Cleanup"],
                                  "post_check_health":{
                                    "checked_at":1700000060500,
                                    "health_status":"healthy",
                                    "buckets":{
                                      "ORIGINAL_FILES":{"bound":true,"reachable":true,"object_count":4,"total_bytes":4096,"error":null},
                                      "DERIVED_FILES":{"bound":true,"reachable":true,"object_count":2,"total_bytes":1024,"error":null},
                                      "CREATIONS_BUCKET":{"bound":true,"reachable":true,"object_count":1,"total_bytes":512,"error":null}
                                    },
                                    "d1_summary":{"total_files":4,"ingested_or_indexed":4,"pending_count":0,"stale_pending_count":0,"failed_count":0,"quarantined_count":0,"total_creations":1,"missing_creation_artifacts":0},
                                    "anomalies":{"missing_r2_file_ids":[],"orphaned_r2_keys":[],"expired_temp_keys":[],"duplicate_groups":[],"stale_drive_sync_slots":[],"expired_drive_upload_session_ids":[],"stale_locked_job_ids":[]},
                                    "warnings":[]
                                  }
                                }"""
                            )
                        }
                        path == "/v1/storage/audit" -> jsonResponse(
                            req,
                            200,
                            """{
                              "episodic_events":[{"id":"ep-1","layer":"episodic","title":"Storage Maintenance Complete","content_summary":"Cleaned 1 temp file.","created_at":1700000060000}],
                              "procedural_policies":[{"id":"pr-1","layer":"procedural","title":"Storage Policy: Temp Cleanup","content_summary":"Preserve orphans; remove expired temp.","created_at":1700000060000}],
                              "recent_maintenance_jobs":[{"id":"job-m1","jobType":"storage_maintenance","status":"completed"}]
                            }"""
                        )
                        else -> jsonResponse(req, 404, """{"error":"NOT_FOUND"}""")
                    }
                }
            )

            val deps = object : AciDependencies {
                override val settingsRepository = SettingsRepository(settingsDs)
                override val stagedFilesFlow: Flow<List<StagedFile>> = stagedList
                override val networkStatusFlow: Flow<DeviceNetworkStatus> =
                    MutableStateFlow(DeviceNetworkStatus.Online("Wi-Fi"))
                override val ownerSessionStore = store
                override val backendGateway = gateway
                override val taskTracker = TaskTracker()

                override suspend fun stageUris(uris: List<Uri>) = Result.success(emptyList<StagedFile>())
                override suspend fun removeStagedFile(id: String) {}
                override suspend fun clearAllStagedFiles() {}
                override suspend fun readUploadPayload(uri: Uri): Result<LocalUploadPayload> =
                    Result.success(LocalUploadPayload("important.pdf", "application/pdf", "PDF-DATA".toByteArray()))

                override suspend fun updateStagedFileSyncState(id: String, syncState: FileSyncState) {
                    stagedList.update { list ->
                        list.map { if (it.id == id) it.copy(syncState = syncState) else it }
                    }
                }

                override suspend fun stageDownloadedFile(
                    displayName: String,
                    mimeType: String,
                    bytes: ByteArray
                ): Result<StagedFile> {
                    downloadedStages.add(displayName)
                    return Result.success(
                        StagedFile("dl-1", "file:///$displayName", displayName, mimeType, bytes.size.toLong(), now)
                    )
                }
            }

            val vmStore = ViewModelStore()
            try {
                val vm = ViewModelProvider(vmStore, AciViewModel.Factory(deps))[AciViewModel::class.java]
                delay(150)

                // Upload during 503 outage must preserve local staged file and mark Error state
                vm.uploadStagedFileToR2(stagedList.value.first())
                delay(150)
                assertEquals(1, stagedList.value.size)
                assertEquals(FileSyncState.Error, stagedList.value.first().syncState)
                assertTrue(vm.uiNotice.value?.contains("Local staged copy kept safely") == true)

                // Creation download works cleanly
                vm.downloadCreationArtifact(
                    CreationArtifact("crt-1", "Brief", CreationCategory.Document, "Summary", "owners/owner-1/creations/crt-1/v1.md", now)
                )
                delay(150)
                assertEquals(listOf("brief-v1.md"), downloadedStages)

                // Autonomous Storage Manager health, maintenance, and audit
                vm.refreshStorageHealth()
                delay(150)
                assertEquals("attention_required", vm.storageManagerState.value.health?.healthStatus)
                assertEquals(3, vm.storageManagerState.value.health?.buckets?.size)

                vm.runStorageMaintenance()
                delay(150)
                assertEquals(1, maintCalls.get())
                assertEquals("healthy", vm.storageManagerState.value.health?.healthStatus)
                assertEquals(1, vm.storageManagerState.value.lastMaintenance?.cleanedExpiredTempCount)
                assertEquals(1, vm.storageManagerState.value.lastMaintenance?.orphanedPreservedCount)

                vm.refreshStorageAudit()
                delay(150)
                assertEquals(1, vm.storageManagerState.value.audit?.proceduralPolicies?.size)
                assertEquals(1, vm.storageManagerState.value.audit?.episodicEvents?.size)
            } finally {
                vmStore.clear()
                delay(50)
                dsScope.cancel()
            }
        }

    @Test
    fun `FilesScreen enforces 48dp touch targets and triggers R2 upload download and confirmed delete`() {
        var uploadClicked = false
        var downloadClicked = false
        var deleteConfirmed = false
        val staged = listOf(
            StagedFile("s1", "content://1", "report.md", "text/markdown", 120, 1_700_000_000_000L)
        )
        val remotes = listOf(
            RemoteFileItem("r1", "android_upload", "ORIGINAL_FILES", "owners/o1/uploads/r1/report.md", "report.md", "text/markdown", 120)
        )

        composeRule.setContent {
            AciTheme {
                FilesScreen(
                    stagedFiles = staged,
                    attachedFileIds = emptySet(),
                    connectionState = BackendConnectionState.Connected("https://aci-test.stassenaci.workers.dev", 45, "0.1.0-test", true, true, 1L),
                    onStageUris = {},
                    onToggleAttachToPrompt = {},
                    onRemoveFile = {},
                    onNavigateToSettings = {},
                    remoteFilesState = RemoteFilesUiState(items = remotes),
                    onUploadToR2 = { uploadClicked = true },
                    onDownloadRemoteFile = { downloadClicked = true },
                    onDeleteRemoteFile = { deleteConfirmed = true }
                )
            }
        }

        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("upload_file_r2_s1"))
        composeRule.onNodeWithTag("upload_file_r2_s1")
            .assertIsDisplayed()
            .assertWidthIsAtLeast(48.dp)
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(uploadClicked)

        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("download_r2_file_r1"))
        composeRule.onNodeWithTag("download_r2_file_r1")
            .assertIsDisplayed()
            .assertWidthIsAtLeast(48.dp)
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(downloadClicked)

        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("delete_r2_file_r1"))
        composeRule.onNodeWithTag("delete_r2_file_r1")
            .assertIsDisplayed()
            .assertWidthIsAtLeast(48.dp)
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.onNodeWithTag("confirm_delete_remote_file").performClick()
        assertTrue(deleteConfirmed)
    }

    @Test
    fun `AutonomousStorageSection displays R2 bucket health and invokes check maintain and audit callbacks`() {
        var healthClicked = false
        var maintainClicked = false
        var auditClicked = false

        composeRule.setContent {
            AciTheme {
                AutonomousStorageSection(
                    connectionState = BackendConnectionState.Connected("https://aci-test.stassenaci.workers.dev", 45, "0.1.0-test", true, true, 1L),
                    state = AutonomousStorageUiState(
                        health = StorageHealthSummary(
                            checkedAtMillis = 1L,
                            healthStatus = "healthy",
                            buckets = listOf(StorageBucketHealthSummary("ORIGINAL_FILES", true, true, 2, 500L)),
                            totalFiles = 2,
                            ingestedOrIndexedCount = 2,
                            pendingCount = 0,
                            stalePendingCount = 0,
                            failedCount = 0,
                            quarantinedCount = 0,
                            totalCreations = 1,
                            missingCreationArtifacts = 0,
                            missingR2Count = 0,
                            orphanedR2Count = 0,
                            expiredTempCount = 0,
                            duplicateGroupCount = 0,
                            staleDriveSyncSlotCount = 0,
                            staleLockedJobCount = 0
                        )
                    ),
                    onCheckHealth = { healthClicked = true },
                    onRunMaintenance = { maintainClicked = true },
                    onLoadAudit = { auditClicked = true }
                )
            }
        }

        composeRule.onNodeWithTag("storage_health_check_button")
            .assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(healthClicked)

        composeRule.onNodeWithTag("storage_run_maintain_button")
            .assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(maintainClicked)

        composeRule.onNodeWithTag("storage_audit_button")
            .assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertTrue(auditClicked)
    }

    @Test
    fun `AutonomousStorageSection clearly communicates optional R2 unavailability and keeps actions usable`() {
        var healthClicked = false
        var maintainClicked = false
        var auditClicked = false

        composeRule.setContent {
            AciTheme {
                Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                    AutonomousStorageSection(
                        connectionState = BackendConnectionState.Connected(
                            endpointUrl = "https://aci-test.stassenaci.workers.dev",
                            latencyMs = 42,
                            workerVersion = "0.1.0-test",
                            d1Ready = true,
                            r2Ready = false,
                            checkedAtMillis = 1L
                        ),
                        state = AutonomousStorageUiState(
                            health = StorageHealthSummary(
                                checkedAtMillis = 1L,
                                healthStatus = "healthy",
                                buckets = listOf(
                                    StorageBucketHealthSummary("ORIGINAL_FILES", false, false, 0, 0L, "Not attached"),
                                    StorageBucketHealthSummary("DERIVED_FILES", false, false, 0, 0L, "Not attached"),
                                    StorageBucketHealthSummary("CREATIONS_BUCKET", false, false, 0, 0L, "Not attached")
                                ),
                                totalFiles = 1,
                                ingestedOrIndexedCount = 1,
                                pendingCount = 0,
                                stalePendingCount = 0,
                                failedCount = 0,
                                quarantinedCount = 0,
                                totalCreations = 1,
                                missingCreationArtifacts = 0,
                                missingR2Count = 0,
                                orphanedR2Count = 0,
                                expiredTempCount = 0,
                                duplicateGroupCount = 0,
                                staleDriveSyncSlotCount = 0,
                                staleLockedJobCount = 0,
                                warnings = listOf("Optional Cloudflare R2 buckets are not bound on this Worker.")
                            )
                        ),
                        onCheckHealth = { healthClicked = true },
                        onRunMaintenance = { maintainClicked = true },
                        onLoadAudit = { auditClicked = true }
                    )
                }
            }
        }

        composeRule.onNodeWithTag("storage_r2_optional_notice")
            .performScrollTo()
            .assertIsDisplayed()
        composeRule.onNodeWithTag("storage_health_check_button")
            .performScrollTo()
            .assertIsDisplayed()
            .performClick()
        composeRule.onNodeWithTag("storage_run_maintain_button")
            .performScrollTo()
            .assertIsDisplayed()
            .performClick()
        composeRule.onNodeWithTag("storage_audit_button")
            .performScrollTo()
            .assertIsDisplayed()
            .performClick()
        assertTrue(healthClicked)
        assertTrue(maintainClicked)
        assertTrue(auditClicked)
    }
}
