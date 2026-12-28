package com.example

import android.content.Context
import android.net.Uri
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.room.Room
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.AciDatabase
import com.example.core.data.LocalChatRepository
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.core.network.BackendGateway
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.AciViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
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
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PersistentMemoryAndroidTest {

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

    private fun createTestDataStore(scope: TestScope, fileName: String): DataStore<Preferences> {
        val file = File(tempFolder.newFolder(), fileName)
        return PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { file }
        )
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
    fun settingsRepository_persistsAndClearsLastActiveConversationId() = runTest(testDispatcher) {
        val sharedFile = File(tempFolder.newFolder(), "settings_persist.preferences_pb")
        val ds1 = PreferenceDataStoreFactory.create(scope = backgroundScope) { sharedFile }
        val repo1 = SettingsRepository(ds1)

        assertEquals("", repo1.settingsFlow.first().lastActiveConversationId)
        repo1.updateLastActiveConversationId("conv-restored-42")
        assertEquals("conv-restored-42", repo1.settingsFlow.first().lastActiveConversationId)

        // Fresh repository reading the same backing file restores the conversation ID
        val repo2 = SettingsRepository(ds1)
        assertEquals("conv-restored-42", repo2.settingsFlow.first().lastActiveConversationId)

        repo2.updateLastActiveConversationId(null)
        assertEquals("", repo2.settingsFlow.first().lastActiveConversationId)
    }

    @Test
    fun roomMigration1To2_preservesStagedFilesAndCreatesMemoryTables() = runTest(testDispatcher) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val dbFile = tempFolder.newFile("aci_migration_test.db")

        // Create a v1 database with one staged_files row
        val openHelper = FrameworkSQLiteOpenHelperFactory().create(
            SupportSQLiteOpenHelper.Configuration.builder(context)
                .name(dbFile.absolutePath)
                .callback(object : SupportSQLiteOpenHelper.Callback(1) {
                    override fun onCreate(db: SupportSQLiteDatabase) {
                        db.execSQL(
                            """
                            CREATE TABLE IF NOT EXISTS staged_files (
                                id TEXT NOT NULL PRIMARY KEY,
                                uriString TEXT NOT NULL,
                                displayName TEXT NOT NULL,
                                mimeType TEXT NOT NULL,
                                sizeBytes INTEGER NOT NULL,
                                addedAtMillis INTEGER NOT NULL,
                                syncState TEXT NOT NULL
                            )
                            """.trimIndent()
                        )
                        db.execSQL(
                            "INSERT INTO staged_files VALUES ('f1', 'content://doc/1', 'notes.md', 'text/markdown', 128, 1000, 'StagedLocally')"
                        )
                    }

                    override fun onUpgrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
                })
                .build()
        )
        openHelper.writableDatabase.close()

        // Open with Room v3 and verify MIGRATION_1_2 + MIGRATION_2_3 preserve existing staged_files & enable DAOs
        val roomDb = Room.databaseBuilder(context, AciDatabase::class.java, dbFile.absolutePath)
            .addMigrations(AciDatabase.MIGRATION_1_2, AciDatabase.MIGRATION_2_3)
            .allowMainThreadQueries()
            .build()
        try {
            val files = roomDb.stagedFileDao().observeAll().first()
            assertEquals(1, files.size)
            assertEquals("notes.md", files[0].displayName)

            val convs = roomDb.cachedChatDao().observeActiveConversations().first()
            assertTrue(convs.isEmpty())

            val mems = roomDb.cachedMemoryDao().observeAll().first()
            assertTrue(mems.isEmpty())
        } finally {
            roomDb.close()
        }
    }

    @Test
    fun localChatRepository_deduplicatesReconcilesPreservesFailedTurnsAndPromotesIds() = runTest(testDispatcher) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repo = LocalChatRepository(context)
        repo.clearAllOnSignOut()

        // Save turns under a temporary local-* conversation ID
        val failedTurn = ConversationTurn(
            id = "u-failed",
            role = TurnRole.User,
            content = "Unsent prompt",
            timestampMillis = 3_000L,
            status = TurnStatus.Failed,
            conversationId = "local-temp-1",
            clientMessageId = "cmsg-failed"
        )
        val deliveredUser = ConversationTurn(
            id = "u-local-1",
            role = TurnRole.User,
            content = "Hello cloud",
            timestampMillis = 1_000L,
            status = TurnStatus.Delivered,
            conversationId = "local-temp-1",
            clientMessageId = "cmsg-1"
        )
        repo.saveLocalTurn("local-temp-1", deliveredUser)
        repo.saveLocalTurn("local-temp-1", failedTurn)

        // Promote local ID to server conversation ID
        repo.promoteConversationId("local-temp-1", "conv-server-1")
        assertEquals(2, repo.getTurnsForConversation("conv-server-1").size)
        assertEquals(0, repo.getTurnsForConversation("local-temp-1").size)

        // Reconcile server turns: delivered user matches by clientMessageId (no duplicate),
        // assistant turn is added, and failed local turn is preserved for retry
        val remoteTurns = listOf(
            ConversationTurn(
                id = "srv-u-1",
                role = TurnRole.User,
                content = "Hello cloud",
                timestampMillis = 1_000L,
                status = TurnStatus.Delivered,
                conversationId = "conv-server-1",
                clientMessageId = "cmsg-1"
            ),
            ConversationTurn(
                id = "srv-a-1",
                role = TurnRole.Assistant,
                content = "Hi owner",
                timestampMillis = 2_000L,
                status = TurnStatus.Delivered,
                conversationId = "conv-server-1",
                model = "gemini-3.5-flash-lite"
            )
        )
        val merged = repo.reconcileRemoteTurns("conv-server-1", remoteTurns)
        assertEquals(3, merged.size)
        assertEquals("Hello cloud", merged[0].content)
        assertEquals("Hi owner", merged[1].content)
        assertEquals("Unsent prompt", merged[2].content)
        assertEquals(TurnStatus.Failed, merged[2].status)

        repo.clearAllOnSignOut()
        assertEquals(0, repo.getTurnsForConversation("conv-server-1").size)
    }

    @Test
    fun viewModel_restoresLastConversationAndReusesClientMessageIdOnRetry() = kotlinx.coroutines.runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val localRepo = LocalChatRepository(context)
        localRepo.clearAllOnSignOut()

        val dsScope = kotlinx.coroutines.CoroutineScope(Dispatchers.IO + kotlinx.coroutines.SupervisorJob())
        val settingsFile = File(tempFolder.newFolder(), "vm_settings.preferences_pb")
        val settingsDs = PreferenceDataStoreFactory.create(scope = dsScope) { settingsFile }
        val settingsRepo = SettingsRepository(settingsDs)
        settingsRepo.updateWorkerBaseUrl("https://aci-test.workers.dev")
        settingsRepo.updateAutoProbeOnLaunch(false)

        val sessionFile = File(tempFolder.newFolder(), "vm_session.preferences_pb")
        val sessionDs = PreferenceDataStoreFactory.create(scope = dsScope) { sessionFile }
        val sessionStore = OwnerSessionStore(
            dataStore = sessionDs,
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { 1_700_000_000_000L }
        )
        sessionStore.saveSession(
            OwnerSessionRecord(
                sessionToken = "valid-owner-token-999999",
                expiresAtMillis = 1_700_086_400_000L,
                owner = OwnerProfile("owner-1", "owner@aci.local", "Owner")
            )
        )

        val seenClientIds = java.util.Collections.synchronizedList(mutableListOf<String>())
        val chatAttempts = AtomicInteger(0)
        val gateway = BackendGateway(
            sessionStore = sessionStore,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    val req = chain.request()
                    val path = req.url.encodedPath
                    when {
                        path == "/v1/chat/turns" -> {
                            val buf = Buffer()
                            req.body?.writeTo(buf)
                            val bodyText = buf.readUtf8()
                            Regex("\"client_message_id\"\\s*:\\s*\"([^\"]+)\"")
                                .find(bodyText)?.groupValues?.get(1)?.let { seenClientIds.add(it) }

                            if (chatAttempts.incrementAndGet() == 1) {
                                jsonResponse(req, 502, """{"error":"transient_error","message":"Bad gateway"}""")
                            } else {
                                jsonResponse(
                                    req,
                                    200,
                                    """
                                    {
                                      "conversation_id": "conv-retry-1",
                                      "turn_id": "turn-assistant-1",
                                      "reply": "Recovered after retry.",
                                      "model": "gemini-3.5-flash-lite",
                                      "deduplicated": false,
                                      "retrieved_memory_count": 0,
                                      "usage": {"prompt_tokens": 5, "candidates_tokens": 4, "total_tokens": 9}
                                    }
                                    """.trimIndent()
                                )
                            }
                        }
                        path == "/v1/owner/session" -> {
                            jsonResponse(
                                req,
                                200,
                                """
                                {
                                  "session_id": "sess-test-1",
                                  "owner": {
                                    "id": "owner-1",
                                    "email": "owner@aci.local",
                                    "display_name": "Owner"
                                  }
                                }
                                """.trimIndent()
                            )
                        }
                        path == "/v1/ai/config" -> {
                            jsonResponse(
                                req,
                                200,
                                """{"provider":"gemini","configured":true,"default_model":"gemini-3.5-flash-lite","allowed_models":["gemini-3.5-flash-lite"]}"""
                            )
                        }
                        path == "/v1/drive/slots" -> {
                            jsonResponse(req, 200, """{"slots":[]}""")
                        }
                        path == "/v1/chat/conversations" -> {
                            jsonResponse(req, 200, """{"conversations":[]}""")
                        }
                        else -> jsonResponse(req, 200, """{"ok":true}""")
                    }
                }
            }
        )

        val deps = object : AciDependencies {
            override val settingsRepository: SettingsRepository = settingsRepo
            override val backendGateway: BackendGateway = gateway
            override val ownerSessionStore: OwnerSessionStore = sessionStore
            override val taskTracker: TaskTracker = TaskTracker()
            override val localChatRepository: LocalChatRepository = localRepo
            override val networkStatusFlow: Flow<DeviceNetworkStatus> =
                MutableStateFlow(DeviceNetworkStatus.Online("Wi-Fi"))
            override val stagedFilesFlow: Flow<List<StagedFile>> = MutableStateFlow(emptyList())
            override suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>> = Result.success(emptyList())
            override suspend fun removeStagedFile(id: String) = Unit
            override suspend fun clearAllStagedFiles() = Unit
        }

        val store = androidx.lifecycle.ViewModelStore()
        try {
            val vm1 = AciViewModel(deps)
            store.put("vm1", vm1)

            vm1.updatePromptDraft("Persist this across restarts")
            vm1.submitPrompt()
            kotlinx.coroutines.withTimeout(5_000) {
                while (vm1.isSendingTurn.value || vm1.conversationTurns.value.none {
                        it.role == TurnRole.User && it.status == TurnStatus.Failed
                    }
                ) {
                    org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
                    kotlinx.coroutines.delay(20)
                }
            }

            // First attempt failed -> user turn kept with TurnStatus.Failed
            val failedUserTurn = vm1.conversationTurns.value.firstOrNull {
                it.role == TurnRole.User && it.status == TurnStatus.Failed
            }
            assertNotNull(failedUserTurn)
            assertNotNull(failedUserTurn!!.clientMessageId)

            // Retry must reuse the exact same client_message_id
            vm1.retryTurn(failedUserTurn)
            kotlinx.coroutines.withTimeout(5_000) {
                while (vm1.conversationTurns.value.none { it.content == "Recovered after retry." }) {
                    org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
                    kotlinx.coroutines.delay(20)
                }
            }

            assertEquals(2, seenClientIds.size)
            assertEquals(seenClientIds[0], seenClientIds[1])
            assertEquals("conv-retry-1", vm1.activeConversationId.value)
            assertTrue(vm1.conversationTurns.value.any { it.content == "Recovered after retry." })

            // Simulate fresh app restart with a new ViewModel sharing the same DataStore & Room DB
            val vm2 = AciViewModel(deps)
            store.put("vm2", vm2)
            kotlinx.coroutines.withTimeout(5_000) {
                while (vm2.conversationTurns.value.none { it.content == "Recovered after retry." }) {
                    org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
                    kotlinx.coroutines.delay(20)
                }
            }

            assertEquals("conv-retry-1", vm2.activeConversationId.value)
            assertTrue(vm2.conversationTurns.value.any { it.content == "Persist this across restarts" })
            assertTrue(vm2.conversationTurns.value.any { it.content == "Recovered after retry." })
        } finally {
            store.clear()
            localRepo.clearAllOnSignOut()
            dsScope.coroutineContext[kotlinx.coroutines.Job]?.cancel()
        }
    }
}
