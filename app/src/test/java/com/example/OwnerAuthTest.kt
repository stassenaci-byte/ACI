package com.example

import android.net.Uri
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.lifecycle.ViewModelStore
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.di.AciDependencies
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.OwnerAuthState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.StagedFile
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.AciViewModel
import com.example.ui.CreationsUiState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.logging.HttpLoggingInterceptor
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import javax.crypto.SecretKey

@OptIn(ExperimentalCoroutinesApi::class)
class OwnerAuthTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    @Before
    fun installMainTestDispatcher() {
        // Keep ViewModel/Main work on this test's scheduler so exceptions cannot leak
        // from a real Main dispatcher into the next runTest invocation.
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDownMainDispatcher() {
        Dispatchers.resetMain()
    }

    private fun createTestDataStore(scope: TestScope, fileName: String): DataStore<Preferences> =
        PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), fileName) }
        )

    private fun createStore(
        scope: TestScope,
        key: SecretKey? = AesGcmSessionCipher.generateAes256Key(),
        clock: () -> Long = { 1_700_000_000_000L }
    ): Pair<OwnerSessionStore, DataStore<Preferences>> {
        val dataStore = createTestDataStore(scope, "test_owner_session.preferences_pb")
        val keyRef = AtomicReference<SecretKey?>(key)
        val store = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { keyRef.get() }, base64 = jvmBase64),
            clock = clock,
            ioDispatcher = testDispatcher
        )
        return store to dataStore
    }

    private fun createFakeDeps(
        store: OwnerSessionStore,
        gateway: BackendGateway,
        settingsDataStore: DataStore<Preferences>
    ): AciDependencies {
        val settingsRepo = SettingsRepository(settingsDataStore)
        return object : AciDependencies {
            override val settingsRepository: SettingsRepository = settingsRepo
            override val stagedFilesFlow: Flow<List<StagedFile>> = MutableStateFlow(emptyList())
            override val networkStatusFlow: Flow<DeviceNetworkStatus> =
                MutableStateFlow(DeviceNetworkStatus.Online("Wi-Fi"))
            override val ownerSessionStore: OwnerSessionStore = store
            override val backendGateway: BackendGateway = gateway
            override val taskTracker: TaskTracker = TaskTracker()
            override suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>> = Result.success(emptyList())
            override suspend fun removeStagedFile(id: String) = Unit
            override suspend fun clearAllStagedFiles() = Unit
        }
    }

    private fun jsonResponse(
        request: Request,
        code: Int,
        json: String,
        headers: Map<String, String> = emptyMap()
    ): Response {
        val builder = Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "Error")
            .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
        headers.forEach { (k, v) -> builder.addHeader(k, v) }
        return builder.build()
    }

    @Test
    fun `aes gcm session encryption persists only iv and ciphertext with fresh 12-byte iv and decrypts cleanly`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val secretKey = AesGcmSessionCipher.generateAes256Key()
        val dataStore = createTestDataStore(this, "enc_session.preferences_pb")
        val store1 = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { secretKey }, base64 = jvmBase64),
            clock = { now },
            ioDispatcher = testDispatcher
        )

        val record = OwnerSessionRecord(
            sessionToken = "secret-session-token-1234567890",
            expiresAtMillis = now + 86_400_000L,
            owner = OwnerProfile(id = "owner-1", email = "owner@aci.example", displayName = "ACI Owner")
        )
        store1.saveSession(record)

        val rawPrefs = dataStore.data.first()
        val iv1 = rawPrefs[stringPreferencesKey("iv_b64")]
        val ct1 = rawPrefs[stringPreferencesKey("ciphertext_b64")]
        assertNotNull(iv1)
        assertNotNull(ct1)
        assertEquals(12, jvmBase64.decode(iv1!!).size)
        assertFalse(ct1!!.contains("secret-session-token"))
        assertFalse(ct1.contains("owner@aci.example"))
        assertEquals(2, rawPrefs.asMap().size)

        // Fresh 12-byte IV on next encryption
        store1.saveSession(record)
        val rawPrefs2 = dataStore.data.first()
        assertNotEquals(iv1, rawPrefs2[stringPreferencesKey("iv_b64")])

        // Fresh store instance restores and decrypts session
        val store2 = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { secretKey }, base64 = jvmBase64),
            clock = { now + 1_000L },
            ioDispatcher = testDispatcher
        )
        val restored = store2.hydrateCacheIfNeeded()
        assertEquals(record, restored)
        assertEquals("secret-session-token-1234567890", store2.getCachedValidToken())
    }

    @Test
    fun `expired session is rejected and cleared from storage and cache`() = runTest(testDispatcher) {
        val clockMillis = AtomicLong(1_700_000_000_000L)
        val (store, dataStore) = createStore(this, clock = { clockMillis.get() })
        val record = OwnerSessionRecord(
            sessionToken = "expiring-token-1234567890",
            expiresAtMillis = 1_700_000_060_000L,
            owner = OwnerProfile(id = "owner-1", email = "owner@aci.example", displayName = "ACI Owner")
        )
        store.saveSession(record)
        assertEquals("expiring-token-1234567890", store.getValidToken())

        // Advance past local expiry: token is rejected immediately without trusted server time,
        // and DataStore is cleared once trusted server time confirms expiry.
        clockMillis.set(1_700_000_120_000L)
        assertNull(store.getCachedValidToken())
        assertNull(store.getValidToken())
        assertNull(store.sessionFlow.value)
        assertFalse(dataStore.data.first().asMap().isEmpty())

        assertTrue(store.updateServerTimeMillis(1_700_000_120_000L))
        assertNull(store.getCachedValidToken())
        assertNull(store.getValidToken())
        assertNull(store.sessionFlow.value)
        assertTrue(dataStore.data.first().asMap().isEmpty())
    }

    @Test
    fun `corrupted ciphertext and missing keystore key clear unusable data safely`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val keyRef = AtomicReference<SecretKey?>(AesGcmSessionCipher.generateAes256Key())
        val dataStore = createTestDataStore(this, "corrupt_session.preferences_pb")
        val store1 = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { keyRef.get() }, base64 = jvmBase64),
            clock = { now },
            ioDispatcher = testDispatcher
        )
        store1.saveSession(
            OwnerSessionRecord(
                sessionToken = "token-before-corruption-123456",
                expiresAtMillis = now + 100_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )

        // Corrupt ciphertext -> AEADBadTagException handled gracefully
        dataStore.edit { prefs ->
            prefs[stringPreferencesKey("ciphertext_b64")] = jvmBase64.encode(byteArrayOf(1, 2, 3, 4, 5, 6))
        }
        val storeAfterCorruption = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { keyRef.get() }, base64 = jvmBase64),
            clock = { now },
            ioDispatcher = testDispatcher
        )
        assertNull(storeAfterCorruption.hydrateCacheIfNeeded())
        assertTrue(dataStore.data.first().asMap().isEmpty())

        // Save valid session again, then simulate missing Keystore key
        storeAfterCorruption.saveSession(
            OwnerSessionRecord(
                sessionToken = "token-before-missing-key-123456",
                expiresAtMillis = now + 100_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )
        keyRef.set(null)
        val storeMissingKey = OwnerSessionStore(
            dataStore = dataStore,
            cipher = AesGcmSessionCipher(keyProvider = { keyRef.get() }, base64 = jvmBase64),
            clock = { now },
            ioDispatcher = testDispatcher
        )
        assertNull(storeMissingKey.hydrateCacheIfNeeded())
        assertNull(storeMissingKey.getCachedValidToken())
        assertTrue(dataStore.data.first().asMap().isEmpty())
    }

    @Test
    fun `clearSession wipes persistent storage and in-memory cache`() = runTest(testDispatcher) {
        val (store, dataStore) = createStore(this)
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "token-to-clear-1234567890",
                expiresAtMillis = 1_700_010_000_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )
        assertNotNull(store.getCachedValidToken())

        store.clearSession()
        assertNull(store.getCachedValidToken())
        assertNull(store.sessionFlow.value)
        assertTrue(dataStore.data.first().asMap().isEmpty())
    }

    @Test
    fun `gateway attaches bearer on protected routes omits on public auth routes and redacts authorization header`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val (store, _) = createStore(this, clock = { now })
        val secretToken = "super-secret-bearer-token-987654321"
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = secretToken,
                expiresAtMillis = now + 100_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )

        val seenHeaders = mutableMapOf<String, String?>()
        val capturedLogs = mutableListOf<String>()

        val gateway = BackendGateway(
            sessionStore = store,
            httpLogger = HttpLoggingInterceptor.Logger { message -> capturedLogs.add(message) },
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    val req = chain.request()
                    seenHeaders[req.url.encodedPath] = req.header("Authorization")
                    when (req.url.encodedPath) {
                        "/v1/health" -> jsonResponse(req, 200, """{"status":"ok","version":"1.0"}""")
                        "/v1/owner/bootstrap" -> jsonResponse(
                            req,
                            201,
                            """{"owner":{"id":"o1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"new-tok-1234567890123456","expires_at":${now + 200_000L}}"""
                        )
                        "/v1/owner/login" -> jsonResponse(
                            req,
                            200,
                            """{"owner":{"id":"o1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"$secretToken","expires_at":${now + 200_000L}}"""
                        )
                        "/v1/owner/session" -> jsonResponse(
                            req,
                            200,
                            """{"owner":{"id":"o1","email":"owner@aci.example","display_name":"ACI Owner"},"session_id":"sess-1"}"""
                        )
                        "/v1/memory/summary" -> jsonResponse(
                            req,
                            200,
                            """{"episodic":3,"semantic":4,"procedural":5}"""
                        )
                        "/v1/owner/logout" -> jsonResponse(req, 200, """{"revoked":true}""")
                        else -> jsonResponse(req, 404, """{"error":"NOT_FOUND","code":"NOT_FOUND","message":"Not found"}""")
                    }
                }
            }
        )

        val baseUrl = "https://aci.stassenaci.workers.dev"

        gateway.probeHealth(baseUrl, 15)
        gateway.bootstrapOwner(baseUrl, 15, "owner@aci.example", "ACI Owner", "correct-horse-battery", "bootstrap-secret-xyz")
        gateway.loginOwner(baseUrl, 15, "owner@aci.example", "correct-horse-battery")
        gateway.verifyOwnerSession(baseUrl, 15)
        gateway.fetchMemorySummary(baseUrl, 15)
        gateway.logoutOwner(baseUrl, 15)

        assertNull(seenHeaders["/v1/health"])
        assertNull(seenHeaders["/v1/owner/bootstrap"])
        assertNull(seenHeaders["/v1/owner/login"])
        assertEquals("Bearer $secretToken", seenHeaders["/v1/owner/session"])
        assertEquals("Bearer $secretToken", seenHeaders["/v1/memory/summary"])
        assertEquals("Bearer $secretToken", seenHeaders["/v1/owner/logout"])

        // Secret token and credentials must never appear in HTTP logs
        val allLogText = capturedLogs.joinToString("\n")
        assertFalse(allLogText.contains(secretToken))
        assertFalse(allLogText.contains("bootstrap-secret-xyz"))
        assertFalse(allLogText.contains("correct-horse-battery"))
        assertNull(store.getCachedValidToken())

        // Verify Authorization header redaction rule even if logger level is HEADERS
        val headerLogs = mutableListOf<String>()
        val headerLoggingClient = OkHttpClient.Builder()
            .addInterceptor(
                BackendGateway(httpLogger = HttpLoggingInterceptor.Logger { headerLogs.add(it) })
                    .createLoggingInterceptor(HttpLoggingInterceptor.Level.HEADERS)
            )
            .addInterceptor { chain -> jsonResponse(chain.request(), 200, """{"ok":true}""") }
            .build()
        headerLoggingClient.newCall(
            Request.Builder()
                .url("$baseUrl/v1/owner/session")
                .header("Authorization", "Bearer $secretToken")
                .build()
        ).execute().close()
        val headerLogText = headerLogs.joinToString("\n")
        assertTrue(headerLogText.contains("Authorization: ██"))
        assertFalse(headerLogText.contains(secretToken))
    }

    @Test
    fun `http 401 on protected endpoint clears session while 5xx preserves it`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val (store, dataStore) = createStore(this, clock = { now })
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "active-session-token-123456789",
                expiresAtMillis = now + 100_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )

        var responseCodeToReturn = 503
        val gateway = BackendGateway(
            sessionStore = store,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    val req = chain.request()
                    when (responseCodeToReturn) {
                        503 -> jsonResponse(
                            req,
                            503,
                            """{"error":"INTERNAL_ERROR","code":"INTERNAL_ERROR","message":"Temporary outage."}"""
                        )
                        else -> jsonResponse(
                            req,
                            401,
                            """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Session token is invalid, expired, or revoked."}"""
                        )
                    }
                }
            }
        )

        val baseUrl = "https://aci.stassenaci.workers.dev"

        // 503 preserves session
        val fiveHundredResult = gateway.verifyOwnerSession(baseUrl, 15)
        assertTrue(fiveHundredResult.isFailure)
        assertNotNull(store.getCachedValidToken())
        assertFalse(dataStore.data.first().asMap().isEmpty())

        // 401 clears session and cache
        responseCodeToReturn = 401
        val unauthorizedResult = gateway.verifyOwnerSession(baseUrl, 15)
        assertTrue(unauthorizedResult.isFailure)
        val apiErr = unauthorizedResult.exceptionOrNull() as BackendApiException
        assertEquals(401, apiErr.httpCode)
        assertEquals("UNAUTHORIZED", apiErr.code)
        assertNull(store.getCachedValidToken())
        assertTrue(dataStore.data.first().asMap().isEmpty())
    }

    @Test
    fun `login and bootstrap response parsing and structured backend error codes work accurately`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val (store, _) = createStore(this, clock = { now })

        var nextCode = 201
        var nextBody = """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"Primary Owner"},"session_token":"tok-boot-123456789012","expires_at":${now + 500_000L}}"""
        var nextHeaders: Map<String, String> = emptyMap()

        val gateway = BackendGateway(
            sessionStore = store,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(chain.request(), nextCode, nextBody, nextHeaders)
                }
            }
        )
        val baseUrl = "https://aci.stassenaci.workers.dev"

        val bootResult = gateway.bootstrapOwner(baseUrl, 15, "owner@aci.example", "Primary Owner", "long-passphrase-123", "sec")
        assertTrue(bootResult.isSuccess)
        assertEquals("Primary Owner", bootResult.getOrNull()?.owner?.displayName)

        nextCode = 200
        nextBody = """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"Primary Owner"},"session_token":"tok-login-123456789012","expires_at":${now + 600_000L}}"""
        val loginResult = gateway.loginOwner(baseUrl, 15, "owner@aci.example", "long-passphrase-123", "Pixel")
        assertTrue(loginResult.isSuccess)
        assertEquals("tok-login-123456789012", loginResult.getOrNull()?.sessionToken)

        val cases = listOf(
            Triple(400, """{"error":"INVALID_REQUEST","code":"INVALID_REQUEST","message":"Bad JSON."}""", "INVALID_REQUEST"),
            Triple(400, """{"error":"INVALID_EMAIL","code":"INVALID_EMAIL","message":"Invalid email."}""", "INVALID_EMAIL"),
            Triple(400, """{"error":"WEAK_PASSWORD","code":"WEAK_PASSWORD","message":"Too short."}""", "WEAK_PASSWORD"),
            Triple(401, """{"error":"INVALID_CREDENTIALS","code":"INVALID_CREDENTIALS","message":"Invalid email or password."}""", "INVALID_CREDENTIALS"),
            Triple(403, """{"error":"FORBIDDEN","code":"FORBIDDEN","message":"Invalid bootstrap secret."}""", "FORBIDDEN"),
            Triple(409, """{"error":"OWNER_ALREADY_EXISTS","code":"OWNER_ALREADY_EXISTS","message":"Already exists."}""", "OWNER_ALREADY_EXISTS"),
            Triple(503, """{"error":"BOOTSTRAP_NOT_CONFIGURED","code":"BOOTSTRAP_NOT_CONFIGURED","message":"Missing secret."}""", "BOOTSTRAP_NOT_CONFIGURED"),
            Triple(503, """{"error":"D1_NOT_CONFIGURED","code":"D1_NOT_CONFIGURED","message":"Missing D1."}""", "D1_NOT_CONFIGURED"),
            Triple(500, """{"error":"INTERNAL_ERROR","code":"INTERNAL_ERROR","message":"Server error."}""", "INTERNAL_ERROR")
        )

        for ((http, body, expectedCode) in cases) {
            nextCode = http
            nextBody = body
            nextHeaders = emptyMap()
            val failRes = gateway.bootstrapOwner(baseUrl, 15, "owner@aci.example", "Owner", "long-passphrase-123", "sec")
            val err = failRes.exceptionOrNull() as BackendApiException
            assertEquals(expectedCode, err.code)
        }

        nextCode = 429
        nextBody = """{"error":"RATE_LIMITED","code":"RATE_LIMITED","message":"Locked."}"""
        nextHeaders = mapOf("Retry-After" to "420")
        val rateRes = gateway.loginOwner(baseUrl, 15, "owner@aci.example", "wrong")
        val rateErr = rateRes.exceptionOrNull() as BackendApiException
        assertEquals("RATE_LIMITED", rateErr.code)
        assertEquals(420L, rateErr.retryAfterSeconds)
        assertTrue(rateErr.message!!.contains("420s"))
    }

    @Test
    fun `health probe exposes OAuth and encryption readiness without exposing secrets`() = runTest(testDispatcher) {
        val gateway = BackendGateway(
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(
                        chain.request(),
                        200,
                        """{"status":"ok","version":"test","d1_ready":true,"r2_ready":false,"checks":{"secrets":{"google_oauth_configured":false,"token_encryption_configured":true}}}"""
                    )
                }
            }
        )

        val state = gateway.probeHealth("https://aci.stassenaci.workers.dev", 15)
            as BackendConnectionState.Connected

        assertEquals(true, state.d1Ready)
        assertEquals(false, state.googleOAuthReady)
        assertEquals(true, state.tokenEncryptionReady)
    }

    @Test
    fun `health probe propagates coroutine cancellation instead of reporting a connection error`() = runTest(testDispatcher) {
        val gateway = BackendGateway(
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { throw CancellationException("probe cancelled") }
            }
        )

        val result = runCatching {
            gateway.probeHealth("https://aci.stassenaci.workers.dev", 15)
        }

        assertTrue(result.exceptionOrNull() is CancellationException)
    }

    @Test
    fun `logout propagates cancellation and still clears local owner session`() = runTest(testDispatcher) {
        val now = 1_700_000_000_000L
        val (store, dataStore) = createStore(this, clock = { now })
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "cancelled-logout-session-123456",
                expiresAtMillis = now + 100_000L,
                owner = OwnerProfile("owner-1", "owner@aci.example", "ACI Owner")
            )
        )
        val gateway = BackendGateway(
            sessionStore = store,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { throw CancellationException("test cancellation") }
            }
        )

        val result = runCatching {
            gateway.logoutOwner("https://aci.stassenaci.workers.dev", 15)
        }

        assertTrue(result.exceptionOrNull() is CancellationException)
        assertNull(store.getCachedValidToken())
        assertTrue(dataStore.data.first().asMap().isEmpty())
    }

    @Test
    fun `viewmodel transitions signedOut authenticating authenticated session invalidation and offline logout`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = System.currentTimeMillis()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "vm_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )

            var throwIoOnLogout = false
            var failProtectedWith401 = false
            val loginGate = AtomicReference<CountDownLatch?>(null)
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/login" -> {
                                loginGate.get()?.await(2, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"vm-tok-123456789012345","expires_at":${now + 3_600_000L}}"""
                                )
                            }
                            "/v1/owner/session" -> if (failProtectedWith401) {
                                jsonResponse(req, 401, """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Expired"}""")
                            } else {
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_id":"sess-vm"}"""
                                )
                            }
                            "/v1/creations" -> if (failProtectedWith401) {
                                jsonResponse(req, 401, """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Expired"}""")
                            } else {
                                jsonResponse(req, 200, """{"items":[]}""")
                            }
                            "/v1/owner/logout" -> if (throwIoOnLogout) {
                                throw IOException("Network unreachable")
                            } else {
                                jsonResponse(req, 200, """{"revoked":true}""")
                            }
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )

            val deps = createFakeDeps(store, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")

            val viewModel = AciViewModel(deps)
            vmStore.put("vm", viewModel)
            withTimeout(5_000) {
                viewModel.connectionState.first { it is BackendConnectionState.SavedUnverified }
            }
            assertEquals(OwnerAuthState.SignedOut, viewModel.ownerAuthState.value)
            assertTrue(gateway.validateWorkerUrl("http://insecure.example.com").isFailure)

            // Protected operation while signed out shows explicit sign-in guidance
            viewModel.refreshCreations()
            val creationsErr = withTimeout(5_000) {
                viewModel.creationsState.first { it is CreationsUiState.Error }
            } as CreationsUiState.Error
            assertTrue(creationsErr.message.contains("sign in", ignoreCase = true))

            // Sign in transitions through Authenticating -> Authenticated
            val gate = CountDownLatch(1)
            loginGate.set(gate)
            viewModel.loginOwner("owner@aci.example", "correct-password-123")
            withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            gate.countDown()
            val authed = withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            } as OwnerAuthState.Authenticated
            assertEquals("ACI Owner", authed.owner.displayName)
            assertNotNull(store.getCachedValidToken())

            // Verify session updates sessionId
            viewModel.verifyOwnerSession()
            val verified = withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.Authenticated && it.sessionId == "sess-vm" }
            } as OwnerAuthState.Authenticated
            assertEquals("sess-vm", verified.sessionId)

            // Protected endpoint returning HTTP 401 invalidates session back to SignedOut
            failProtectedWith401 = true
            viewModel.refreshCreations()
            withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.SignedOut }
            }
            assertNull(store.getCachedValidToken())

            // Re-login, then verify offline logout still clears local session and returns SignedOut
            failProtectedWith401 = false
            loginGate.set(null)
            viewModel.loginOwner("owner@aci.example", "correct-password-123")
            withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            }

            throwIoOnLogout = true
            viewModel.logoutOwner()
            withTimeout(5_000) {
                viewModel.ownerAuthState.first { it is OwnerAuthState.SignedOut }
            }
            assertNull(store.getCachedValidToken())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `viewmodel restores encrypted session on startup and handles expired restored token`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = 1_700_000_000_000L
        val clockMillis = AtomicLong(now)
        val key = AesGcmSessionCipher.generateAes256Key()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_settings.preferences_pb") }
            )
            val initialStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { clockMillis.get() }
            )
            initialStore.saveSession(
                OwnerSessionRecord(
                    sessionToken = "restored-token-1234567890",
                    expiresAtMillis = now + 60_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "Restored Owner")
                )
            )

            val freshStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { clockMillis.get() }
            )
            val gateway = BackendGateway(
                sessionStore = freshStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        jsonResponse(
                            chain.request(),
                            200,
                            """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"Restored Owner"},"session_id":"sess-restored"}"""
                        )
                    }
                }
            )
            val deps = createFakeDeps(freshStore, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")

            val restoredVm = AciViewModel(deps)
            vmStore.put("restored", restoredVm)
            val authState = withTimeout(5_000) {
                restoredVm.ownerAuthState.first { it is OwnerAuthState.Authenticated && it.sessionId == "sess-restored" }
            } as OwnerAuthState.Authenticated
            assertEquals("Restored Owner", authState.owner.displayName)
            assertEquals("sess-restored", authState.sessionId)

            // Advance clock past expiry and construct fresh ViewModel over same persisted storage -> resets to SignedOut
            clockMillis.set(now + 120_000L)
            val expiredStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { clockMillis.get() }
            )
            val expiredGateway = BackendGateway(sessionStore = expiredStore)
            val expiredVm = AciViewModel(createFakeDeps(expiredStore, expiredGateway, settingsDataStore))
            vmStore.put("expired", expiredVm)
            withTimeout(5_000) {
                expiredVm.connectionState.first { it is BackendConnectionState.SavedUnverified }
            }
            assertEquals(OwnerAuthState.SignedOut, expiredVm.ownerAuthState.value)
            assertNull(expiredStore.getCachedValidToken())
            assertTrue(expiredStore.hasUnverifiedStoredSession())

            // Trusted server time confirms expiry -> clears persisted storage cleanly
            assertTrue(expiredStore.updateServerTimeMillis(now + 120_000L))
            assertNull(expiredStore.hydrateCacheIfNeeded())
            assertTrue(sessionDataStore.data.first().asMap().isEmpty())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `clearSessionIfMatches clears matching token once and two concurrent 401s emit only one invalidation event`() = runBlocking {
        val now = 1_700_000_000_000L
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val dataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "concurrent_401.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = dataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { now }
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "tok-shared-1234567890",
                    expiresAtMillis = now + 100_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner")
                )
            )
            assertFalse(store.clearSessionIfMatches("wrong-token"))
            assertEquals("tok-shared-1234567890", store.getCachedValidToken())

            val bothStarted = CountDownLatch(2)
            val releaseBoth = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        bothStarted.countDown()
                        releaseBoth.await(3, TimeUnit.SECONDS)
                        jsonResponse(
                            chain.request(),
                            401,
                            """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Revoked"}"""
                        )
                    }
                }
            )

            val collected = mutableListOf<String>()
            val collectorJob = launch(start = CoroutineStart.UNDISPATCHED) {
                gateway.sessionInvalidatedEvents.collect { collected.add(it) }
            }

            val baseUrl = "https://aci.stassenaci.workers.dev"
            val call1 = async(Dispatchers.IO) { gateway.fetchCreations(baseUrl, 15) }
            val call2 = async(Dispatchers.IO) { gateway.fetchMemorySummary(baseUrl, 15) }
            assertTrue(bothStarted.await(3, TimeUnit.SECONDS))
            releaseBoth.countDown()

            assertTrue(call1.await().isFailure)
            assertTrue(call2.await().isFailure)
            kotlinx.coroutines.delay(50)
            collectorJob.cancel()

            assertEquals(1, collected.size)
            assertNull(store.getCachedValidToken())
            assertTrue(dataStore.data.first().asMap().isEmpty())
            assertFalse(store.clearSessionIfMatches("tok-shared-1234567890"))
        } finally {
            dsScope.cancel()
        }
    }

    @Test
    fun `stale 401 after fresh login does not clear the new session or emit invalidation`() = runBlocking {
        val now = 1_700_000_000_000L
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val dataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "stale_401.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = dataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { now }
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "old-token-1111111111",
                    expiresAtMillis = now + 100_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner")
                )
            )

            val oldRequestInFlight = CountDownLatch(1)
            val allowOld401Response = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/creations" -> {
                                oldRequestInFlight.countDown()
                                allowOld401Response.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    401,
                                    """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Old token expired"}"""
                                )
                            }
                            "/v1/owner/login" -> jsonResponse(
                                req,
                                200,
                                """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"new-token-2222222222","expires_at":${now + 200_000L}}"""
                            )
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )

            val invalidatedEvents = mutableListOf<String>()
            val collectorJob = launch(start = CoroutineStart.UNDISPATCHED) {
                gateway.sessionInvalidatedEvents.collect { invalidatedEvents.add(it) }
            }

            val baseUrl = "https://aci.stassenaci.workers.dev"
            val staleProtectedCall = async(Dispatchers.IO) { gateway.fetchCreations(baseUrl, 15) }
            assertTrue(oldRequestInFlight.await(3, TimeUnit.SECONDS))

            val loginResult = gateway.loginOwner(baseUrl, 15, "owner@aci.example", "correct-password-123")
            assertTrue(loginResult.isSuccess)
            assertEquals("new-token-2222222222", store.getCachedValidToken())

            allowOld401Response.countDown()
            assertTrue(staleProtectedCall.await().isFailure)
            kotlinx.coroutines.delay(50)
            collectorJob.cancel()

            assertEquals("new-token-2222222222", store.getCachedValidToken())
            assertFalse(dataStore.data.first().asMap().isEmpty())
            assertTrue(invalidatedEvents.isEmpty())
        } finally {
            dsScope.cancel()
        }
    }

    @Test
    fun `slow startup verification completing after logout stays signed out and does not restore session`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = System.currentTimeMillis()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_logout_race_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_logout_race_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val seedStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            seedStore.saveSession(
                OwnerSessionRecord(
                    sessionToken = "startup-tok-123456789",
                    expiresAtMillis = now + 300_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner")
                )
            )

            val freshStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            val verifyStarted = CountDownLatch(1)
            val allowVerifyResponse = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = freshStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/session" -> {
                                verifyStarted.countDown()
                                allowVerifyResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_id":"sess-stale"}"""
                                )
                            }
                            "/v1/owner/logout" -> jsonResponse(req, 200, """{"revoked":true}""")
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )
            val deps = createFakeDeps(freshStore, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")

            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)
            assertTrue(verifyStarted.await(3, TimeUnit.SECONDS))

            vm.logoutOwner()
            withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.SignedOut }
            }
            assertNull(freshStore.getCachedValidToken())

            allowVerifyResponse.countDown()
            kotlinx.coroutines.delay(50)

            assertEquals(OwnerAuthState.SignedOut, vm.ownerAuthState.value)
            assertNull(freshStore.getCachedValidToken())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `slow startup verification completing after fresh login or while authenticating does not clobber newer state`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = System.currentTimeMillis()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_login_race_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "startup_login_race_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val seedStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            val oldExpiry = now + 120_000L
            seedStore.saveSession(
                OwnerSessionRecord(
                    sessionToken = "old-startup-tok-123456",
                    expiresAtMillis = oldExpiry,
                    owner = OwnerProfile("own-1", "old@aci.example", "Old Owner")
                )
            )

            val freshStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            val startupVerifyStarted = CountDownLatch(1)
            val allowStartupVerifyResponse = CountDownLatch(1)
            val loginStarted = CountDownLatch(1)
            val allowLoginResponse = CountDownLatch(1)
            val newExpiry = now + 900_000L

            val gateway = BackendGateway(
                sessionStore = freshStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/session" -> {
                                startupVerifyStarted.countDown()
                                allowStartupVerifyResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"old@aci.example","display_name":"Old Owner"},"session_id":"sess-old"}"""
                                )
                            }
                            "/v1/owner/login" -> {
                                loginStarted.countDown()
                                allowLoginResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-2","email":"new@aci.example","display_name":"New Owner"},"session_token":"new-fresh-tok-987654321","expires_at":$newExpiry}"""
                                )
                            }
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )
            val deps = createFakeDeps(freshStore, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")

            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)
            assertTrue(startupVerifyStarted.await(3, TimeUnit.SECONDS))

            // Start a fresh login while startup verification is still suspended (active Authenticating)
            vm.loginOwner("new@aci.example", "correct-password-123")
            withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            assertTrue(loginStarted.await(3, TimeUnit.SECONDS))

            // Startup verification finishes while Authenticating is active -> must not overwrite Authenticating
            allowStartupVerifyResponse.countDown()
            kotlinx.coroutines.delay(50)
            assertEquals(OwnerAuthState.Authenticating, vm.ownerAuthState.value)

            // Finish login -> must land on New Owner + newExpiry
            allowLoginResponse.countDown()
            val authed = withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            } as OwnerAuthState.Authenticated
            assertEquals("New Owner", authed.owner.displayName)
            assertEquals(newExpiry, authed.expiresAtMillis)
            assertEquals("new-fresh-tok-987654321", freshStore.getCachedValidToken())

            // Case 2: slow manual verification completes AFTER a newer login completed
            val secondVerifyGate = CountDownLatch(1)
            val secondVerifyEntered = CountDownLatch(1)
            val loginCount = AtomicInteger(0)
            val gateway2 = BackendGateway(
                sessionStore = freshStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/session" -> {
                                secondVerifyEntered.countDown()
                                secondVerifyGate.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-2","email":"new@aci.example","display_name":"Stale Verify Name"},"session_id":"sess-stale-2"}"""
                                )
                            }
                            "/v1/owner/login" -> {
                                val n = loginCount.incrementAndGet()
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-3","email":"newest@aci.example","display_name":"Newest Owner $n"},"session_token":"newest-tok-$n","expires_at":${newExpiry + 60_000L}}"""
                                )
                            }
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )
            val vm2 = AciViewModel(createFakeDeps(freshStore, gateway2, settingsDataStore))
            vmStore.put("vm2", vm2)
            withTimeout(5_000) {
                vm2.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            }
            assertTrue(secondVerifyEntered.await(3, TimeUnit.SECONDS))

            vm2.loginOwner("newest@aci.example", "correct-password-123")
            val newestAuthed = withTimeout(5_000) {
                vm2.ownerAuthState.first {
                    it is OwnerAuthState.Authenticated && it.owner.displayName == "Newest Owner 1"
                }
            } as OwnerAuthState.Authenticated

            secondVerifyGate.countDown()
            kotlinx.coroutines.delay(50)

            val finalState = vm2.ownerAuthState.value as OwnerAuthState.Authenticated
            assertEquals("Newest Owner 1", finalState.owner.displayName)
            assertEquals(newestAuthed.expiresAtMillis, finalState.expiresAtMillis)
            assertEquals("newest-tok-1", freshStore.getCachedValidToken())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    private fun formatHttpDate(epochMillis: Long): String {
        val sdf = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("GMT")
        return sdf.format(Date(epochMillis))
    }

    @Test
    fun `device clock skew ahead and behind server handles HTTPS Date offset and numeric 1734300000000 safely`() = runTest(testDispatcher) {
        val serverTime = 1_797_000_000_000L
        val thirtyDaysMs = 30L * 24 * 60 * 60 * 1000L

        // 1. Device clock 30 days AHEAD, trusted HTTPS Date header present -> succeeds without crash
        val aheadClock = serverTime + thirtyDaysMs
        val (aheadStore, _) = createStore(this, clock = { aheadClock })
        val validServerExpiry = serverTime + 7L * 24 * 60 * 60 * 1000L
        val aheadGateway = BackendGateway(
            sessionStore = aheadStore,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(
                        chain.request(),
                        200,
                        """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"skew-ahead-tok-12345","expires_at":$validServerExpiry}""",
                        headers = mapOf("Date" to formatHttpDate(serverTime))
                    )
                }
            }
        )
        val aheadRes = aheadGateway.loginOwner("https://aci.stassenaci.workers.dev", 15, "owner@aci.example", "password-123456")
        assertTrue(aheadRes.isSuccess)
        assertEquals("skew-ahead-tok-12345", aheadStore.getCachedValidToken())

        // 2. Device clock 30 days AHEAD WITHOUT Date header -> fails closed with clear BackendApiException (no unhandled crash)
        val (noDateStore, _) = createStore(this, clock = { aheadClock })
        val noDateGateway = BackendGateway(
            sessionStore = noDateStore,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(
                        chain.request(),
                        200,
                        """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"no-date-tok-12345","expires_at":1734300000000}"""
                    )
                }
            }
        )
        val noDateRes = noDateGateway.loginOwner("https://aci.stassenaci.workers.dev", 15, "owner@aci.example", "password-123456")
        assertTrue(noDateRes.isFailure)
        val expiryErr = noDateRes.exceptionOrNull() as BackendApiException
        assertEquals("SESSION_EXPIRY_UNVERIFIED", expiryErr.code)
        assertNull(noDateStore.getCachedValidToken())

        // 3. Device clock 30 days BEHIND server, backend returns already-expired token + Date header -> fails closed
        val behindClock = serverTime - thirtyDaysMs
        val (behindStore, _) = createStore(this, clock = { behindClock })
        val alreadyExpiredOnServer = serverTime - 60_000L
        val behindGateway = BackendGateway(
            sessionStore = behindStore,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(
                        chain.request(),
                        200,
                        """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"expired-server-tok","expires_at":$alreadyExpiredOnServer}""",
                        headers = mapOf("Date" to formatHttpDate(serverTime))
                    )
                }
            }
        )
        val behindRes = behindGateway.loginOwner("https://aci.stassenaci.workers.dev", 15, "owner@aci.example", "password-123456")
        assertTrue(behindRes.isFailure)
        assertEquals("SESSION_EXPIRY_UNVERIFIED", (behindRes.exceptionOrNull() as BackendApiException).code)
        assertNull(behindStore.getCachedValidToken())

        // 4. Exact literal 1734300000000 when clock is prior to 1734300000000 parses cleanly as Long and is retained
        val (earlyClockStore, _) = createStore(this, clock = { 1_734_200_000_000L })
        val earlyGateway = BackendGateway(
            sessionStore = earlyClockStore,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = { builder ->
                builder.addInterceptor { chain ->
                    jsonResponse(
                        chain.request(),
                        200,
                        """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"exact-literal-tok","expires_at":1734300000000}"""
                    )
                }
            }
        )
        val literalRes = earlyGateway.loginOwner("https://aci.stassenaci.workers.dev", 15, "owner@aci.example", "password-123456")
        assertTrue(literalRes.isSuccess)
        assertEquals(1_734_300_000_000L, literalRes.getOrThrow().expiresAtMillis)
        assertEquals("exact-literal-tok", earlyClockStore.getCachedValidToken())
    }

    @Test
    fun `server clock updates are monotonic ignore invalid or delayed timestamps and prevent overflow`() = runBlocking {
        val localClock = AtomicLong(1_700_000_000_000L)
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val dataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "clock_monotonic.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = dataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { localClock.get() }
            )

            // Reject invalid / unusable timestamps before any sync
            assertFalse(store.updateServerTimeMillis(0L))
            assertFalse(store.updateServerTimeMillis(-5_000L))
            assertFalse(store.updateServerTimeMillis(Long.MIN_VALUE))
            assertFalse(store.updateServerTimeMillis(Long.MAX_VALUE))
            assertFalse(store.hasTrustedServerTime())

            // Initial verified observation sets baseline
            assertTrue(store.updateServerTimeMillis(1_700_000_050_000L))
            assertTrue(store.hasTrustedServerTime())
            assertEquals(1_700_000_050_000L, store.effectiveNowMillis())

            // Reject invalid timestamps without corrupting prior valid offset
            assertFalse(store.updateServerTimeMillis(0L))
            assertFalse(store.updateServerTimeMillis(-1L))
            assertFalse(store.updateServerTimeMillis(Long.MIN_VALUE))
            assertFalse(store.updateServerTimeMillis(Long.MAX_VALUE))
            assertEquals(1_700_000_050_000L, store.effectiveNowMillis())

            // Older and equal HTTP Date observations cannot overwrite newer observation
            assertFalse(store.updateServerTimeMillis(1_700_000_030_000L))
            assertFalse(store.updateServerTimeMillis(1_700_000_050_000L))
            assertEquals(1_700_000_050_000L, store.effectiveNowMillis())

            // Advance local clock by 20s -> effective time is 1_700_000_070_000L.
            // Delayed response with 1_700_000_055_000L (>50s yet 15s behind effectiveNow) must not move clock backward.
            localClock.set(1_700_000_020_000L)
            assertEquals(1_700_000_070_000L, store.effectiveNowMillis())
            assertFalse(store.updateServerTimeMillis(1_700_000_055_000L))
            assertEquals(1_700_000_070_000L, store.effectiveNowMillis())

            // Newer verified observation >= effectiveNow is accepted
            assertTrue(store.updateServerTimeMillis(1_700_000_075_000L))
            assertEquals(1_700_000_075_000L, store.effectiveNowMillis())

            // Out-of-order concurrent HTTP responses via BackendGateway cannot regress effective time
            val httpClock = AtomicLong(1_750_000_000_000L)
            val outOfOrderStore = OwnerSessionStore(
                dataStore = PreferenceDataStoreFactory.create(
                    scope = dsScope,
                    produceFile = { File(tempFolder.newFolder(), "clock_out_of_order.preferences_pb") }
                ),
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { httpClock.get() }
            )
            val olderRequestEntered = CountDownLatch(1)
            val allowOlderResponse = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = outOfOrderStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        if (req.url.encodedPath == "/v1/health") {
                            if (req.url.port == 443 && olderRequestEntered.count == 1L) {
                                // First call hits slow older response; second call hits fast newer response
                                olderRequestEntered.countDown()
                                allowOlderResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"status":"ok"}""",
                                    headers = mapOf("Date" to formatHttpDate(1_750_000_010_000L))
                                )
                            } else {
                                jsonResponse(
                                    req,
                                    200,
                                    """{"status":"ok"}""",
                                    headers = mapOf("Date" to formatHttpDate(1_750_000_120_000L))
                                )
                            }
                        } else {
                            jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )
            val slowProbe = async(Dispatchers.IO) {
                gateway.probeHealth("https://aci.stassenaci.workers.dev", 15)
            }
            assertTrue(olderRequestEntered.await(3, TimeUnit.SECONDS))
            gateway.probeHealth("https://aci.stassenaci.workers.dev", 15)
            assertEquals(1_750_000_120_000L, outOfOrderStore.effectiveNowMillis())

            allowOlderResponse.countDown()
            slowProbe.await()
            assertEquals(1_750_000_120_000L, outOfOrderStore.effectiveNowMillis())

            // Extreme clock values never overflow or throw unhandled exceptions
            val extremeClock = AtomicLong(Long.MIN_VALUE + 10L)
            val extremeStore = OwnerSessionStore(
                dataStore = PreferenceDataStoreFactory.create(
                    scope = dsScope,
                    produceFile = { File(tempFolder.newFolder(), "clock_extreme.preferences_pb") }
                ),
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { extremeClock.get() }
            )
            assertTrue(extremeStore.updateServerTimeMillis(1_750_000_000_000L))
            assertEquals(1_750_000_000_000L, extremeStore.effectiveNowMillis())

            extremeClock.set(Long.MIN_VALUE + 5_010L)
            assertEquals(1_750_000_005_000L, extremeStore.effectiveNowMillis())

            extremeStore.saveSession(
                OwnerSessionRecord(
                    sessionToken = "extreme-clock-tok-123456",
                    expiresAtMillis = 1_750_000_100_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner")
                )
            )
            assertEquals("extreme-clock-tok-123456", extremeStore.getCachedValidToken())

            // Jumping across Long.MAX_VALUE clamps safely instead of wrapping negative
            extremeClock.set(Long.MAX_VALUE)
            assertEquals(Long.MAX_VALUE, extremeStore.effectiveNowMillis())
            assertNull(extremeStore.getCachedValidToken())

            // Jumping to Long.MIN_VALUE clamps safely above Long.MIN_VALUE / expires cleanly if before sync
            val maxClockStore = OwnerSessionStore(
                dataStore = PreferenceDataStoreFactory.create(
                    scope = dsScope,
                    produceFile = { File(tempFolder.newFolder(), "clock_max.preferences_pb") }
                ),
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { Long.MAX_VALUE - 5L }
            )
            assertTrue(maxClockStore.updateServerTimeMillis(1_750_000_000_000L))
            assertEquals(1_750_000_000_000L, maxClockStore.effectiveNowMillis())
            assertFalse(
                maxClockStore.isSessionExpired(
                    OwnerSessionRecord(
                        sessionToken = "tok-1234567890123456",
                        expiresAtMillis = 1_750_000_060_000L,
                        owner = OwnerProfile("own-1", "owner@aci.example", "Owner")
                    )
                )
            )
        } finally {
            dsScope.cancel()
        }
    }

    @Test
    fun `protected actions while Authenticating preserve Authenticating state and do not issue unauthenticated requests`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = System.currentTimeMillis()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "protected_while_auth_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "protected_while_auth_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            val loginStarted = CountDownLatch(1)
            val allowLoginResponse = CountDownLatch(1)
            val protectedPathsHit = mutableListOf<String>()
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/login" -> {
                                loginStarted.countDown()
                                allowLoginResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"auth-race-tok-123456","expires_at":${now + 300_000L}}"""
                                )
                            }
                            else -> {
                                protectedPathsHit.add(req.url.encodedPath)
                                jsonResponse(req, 401, """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED"}""")
                            }
                        }
                    }
                }
            )
            val deps = createFakeDeps(store, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")
            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)

            vm.loginOwner("owner@aci.example", "correct-password-123")
            withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            assertTrue(loginStarted.await(3, TimeUnit.SECONDS))

            // Invoke all 4 protected actions while login is Authenticating
            vm.updatePromptDraft("Hello while signing in")
            vm.submitPrompt()
            vm.refreshCreations()
            vm.refreshMemorySummary()
            vm.initiateDriveSlotLink(1)

            withTimeout(5_000) {
                vm.creationsState.first { it is CreationsUiState.Error }
            }
            assertEquals(OwnerAuthState.Authenticating, vm.ownerAuthState.value)
            assertTrue(protectedPathsHit.isEmpty())

            allowLoginResponse.countDown()
            val authed = withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            } as OwnerAuthState.Authenticated
            assertEquals("ACI Owner", authed.owner.displayName)
            assertEquals("auth-race-tok-123456", store.getCachedValidToken())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `cold offline startup with forward skewed clock preserves session blocks protected calls and resolves online`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val serverNow = 1_760_000_000_000L
        val thirtyDaysMs = 30L * 24 * 60 * 60 * 1000L
        val skewedDeviceClock = AtomicLong(serverNow + thirtyDaysMs)
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "skewed_cold_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "skewed_cold_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()

            // Seed valid 7-day session using synced online store before app restart
            val seedStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { skewedDeviceClock.get() }
            )
            seedStore.updateServerTimeMillis(serverNow)
            val serverValidExpiry = serverNow + 7L * 24 * 60 * 60 * 1000L
            seedStore.saveSession(
                OwnerSessionRecord(
                    sessionToken = "valid-skewed-tok-123456",
                    expiresAtMillis = serverValidExpiry,
                    owner = OwnerProfile("own-1", "owner@aci.example", "Skewed Owner")
                )
            )

            // Cold offline restart: fresh store has no trusted server time and local clock is +30 days ahead
            val coldStore = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { skewedDeviceClock.get() }
            )
            var isOffline = true
            val protectedCallsMade = mutableListOf<String>()
            val onlineHealthDate = AtomicLong(serverNow + 1_000L)
            var verifySessionCode = 200
            val gateway = BackendGateway(
                sessionStore = coldStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        if (isOffline) {
                            throw IOException("Device offline")
                        }
                        when (req.url.encodedPath) {
                            "/v1/health" -> {
                                assertNull(req.header("Authorization"))
                                jsonResponse(
                                    req,
                                    200,
                                    """{"status":"ok","version":"1.0"}""",
                                    headers = mapOf("Date" to formatHttpDate(onlineHealthDate.get()))
                                )
                            }
                            "/v1/owner/session" -> {
                                assertEquals("Bearer valid-skewed-tok-123456", req.header("Authorization"))
                                if (verifySessionCode == 200) {
                                    jsonResponse(
                                        req,
                                        200,
                                        """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"Skewed Owner"},"session_id":"sess-skew-ok"}""",
                                        headers = mapOf("Date" to formatHttpDate(onlineHealthDate.get()))
                                    )
                                } else {
                                    jsonResponse(
                                        req,
                                        401,
                                        """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Revoked"}""",
                                        headers = mapOf("Date" to formatHttpDate(onlineHealthDate.get()))
                                    )
                                }
                            }
                            else -> {
                                protectedCallsMade.add(req.url.encodedPath)
                                jsonResponse(req, 200, """{"items":[]}""")
                            }
                        }
                    }
                }
            )

            val deps = createFakeDeps(coldStore, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")
            deps.settingsRepository.updateAutoProbeOnLaunch(true)

            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)
            withTimeout(5_000) {
                vm.connectionState.first { it is BackendConnectionState.Error }
            }

            // Encrypted record must be preserved, but session stays unverified & blocked
            assertEquals(OwnerAuthState.SignedOut, vm.ownerAuthState.value)
            assertTrue(coldStore.hasUnverifiedStoredSession())
            assertNull(coldStore.getCachedValidToken())
            assertNull(coldStore.getValidToken())
            assertEquals(2, sessionDataStore.data.first().asMap().size)

            vm.refreshCreations()
            vm.updatePromptDraft("Blocked while unverified")
            vm.submitPrompt()
            withTimeout(5_000) {
                vm.creationsState.first { it is CreationsUiState.Error }
            }
            assertTrue(protectedCallsMade.isEmpty())

            // Come back online -> probe/verify receives HTTPS Date & 200 OK -> restores Authenticated
            isOffline = false
            vm.probeBackendHealth()
            val recovered = withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticated }
            } as OwnerAuthState.Authenticated
            assertEquals("Skewed Owner", recovered.owner.displayName)
            assertEquals("sess-skew-ok", recovered.sessionId)
            assertEquals("valid-skewed-tok-123456", coldStore.getCachedValidToken())

            // Case 2: Cold offline startup where server later confirms session IS expired -> clears DataStore
            val expiredSessionDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "skewed_confirmed_expired.preferences_pb") }
            )
            val expiredSeed = OwnerSessionStore(
                dataStore = expiredSessionDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { serverNow }
            )
            expiredSeed.saveSession(
                OwnerSessionRecord(
                    sessionToken = "soon-expired-tok-12345",
                    expiresAtMillis = serverNow + 60_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "Expired Owner")
                )
            )

            // Cold start offline 2 hours later (with clock also skewed ahead)
            val coldExpiredStore = OwnerSessionStore(
                dataStore = expiredSessionDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { serverNow + thirtyDaysMs }
            )
            var ownerSessionCalledForExpired = false
            val expiredGateway = BackendGateway(
                sessionStore = coldExpiredStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        if (req.url.encodedPath == "/v1/health") {
                            jsonResponse(
                                req,
                                200,
                                """{"status":"ok"}""",
                                headers = mapOf("Date" to formatHttpDate(serverNow + 7_200_000L))
                            )
                        } else {
                            ownerSessionCalledForExpired = true
                            jsonResponse(req, 401, """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED"}""")
                        }
                    }
                }
            )
            assertNull(coldExpiredStore.hydrateCacheIfNeeded())
            assertEquals(2, expiredSessionDs.data.first().asMap().size)

            val verifyExpiredRes = expiredGateway.verifyOwnerSession("https://aci.stassenaci.workers.dev", 15)
            assertTrue(verifyExpiredRes.isFailure)
            assertFalse(ownerSessionCalledForExpired)
            assertTrue(expiredSessionDs.data.first().asMap().isEmpty())
            assertFalse(coldExpiredStore.hasUnverifiedStoredSession())

            // Case 3: Cold offline startup where time is valid per server Date, but /v1/owner/session returns 401 revoked -> clears DataStore
            val revokedDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "skewed_confirmed_revoked.preferences_pb") }
            )
            val revokedSeed = OwnerSessionStore(
                dataStore = revokedDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { serverNow }
            )
            revokedSeed.saveSession(
                OwnerSessionRecord(
                    sessionToken = "revoked-skewed-tok-1234",
                    expiresAtMillis = serverValidExpiry,
                    owner = OwnerProfile("own-1", "owner@aci.example", "Revoked Owner")
                )
            )
            val coldRevokedStore = OwnerSessionStore(
                dataStore = revokedDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { serverNow + thirtyDaysMs }
            )
            val revokedGateway = BackendGateway(
                sessionStore = coldRevokedStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/health" -> jsonResponse(
                                req,
                                200,
                                """{"status":"ok"}""",
                                headers = mapOf("Date" to formatHttpDate(serverNow + 2_000L))
                            )
                            "/v1/owner/session" -> jsonResponse(
                                req,
                                401,
                                """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED","message":"Revoked"}""",
                                headers = mapOf("Date" to formatHttpDate(serverNow + 2_000L))
                            )
                            else -> jsonResponse(req, 404, """{"error":"NOT_FOUND"}""")
                        }
                    }
                }
            )
            val revokedRes = revokedGateway.verifyOwnerSession("https://aci.stassenaci.workers.dev", 15)
            assertTrue(revokedRes.isFailure)
            assertEquals(401, (revokedRes.exceptionOrNull() as BackendApiException).httpCode)
            assertTrue(revokedDs.data.first().asMap().isEmpty())
            assertNull(coldRevokedStore.getCachedValidToken())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `bootstrap and login cancellation reset Authenticating to SignedOut deterministically`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val key = AesGcmSessionCipher.generateAes256Key()
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "cancel_settings.preferences_pb") }
            )

            // 1. Bootstrap cancellation
            val bootDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "cancel_boot_session.preferences_pb") }
            )
            val bootStore = OwnerSessionStore(
                dataStore = bootDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { 1_700_000_000_000L }
            )
            val bootInFlight = CountDownLatch(1)
            val bootRelease = CountDownLatch(1)
            val bootGateway = BackendGateway(
                sessionStore = bootStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        bootInFlight.countDown()
                        bootRelease.await(3, TimeUnit.SECONDS)
                        jsonResponse(chain.request(), 201, """{"owner":{"id":"o","email":"e@a.b","display_name":"O"},"session_token":"cancel-boot-tok","expires_at":1700003600000}""")
                    }
                }
            )
            val bootDeps = createFakeDeps(bootStore, bootGateway, settingsDataStore)
            bootDeps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")
            val bootVm = AciViewModel(bootDeps)
            val bootVmStore = ViewModelStore().apply { put("boot", bootVm) }

            bootVm.bootstrapOwner("owner@aci.example", "Owner", "super-long-passphrase", "boot-sec")
            withTimeout(5_000) {
                bootVm.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            assertTrue(bootInFlight.await(3, TimeUnit.SECONDS))

            bootVmStore.clear()
            bootRelease.countDown()

            withTimeout(5_000) {
                bootVm.ownerAuthState.first { it is OwnerAuthState.SignedOut }
            }
            assertEquals(OwnerAuthState.SignedOut, bootVm.ownerAuthState.value)
            assertNull(bootStore.getCachedValidToken())
            assertTrue(bootDs.data.first().asMap().isEmpty())

            // 2. Login cancellation
            val loginDs = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "cancel_login_session.preferences_pb") }
            )
            val loginStore = OwnerSessionStore(
                dataStore = loginDs,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { 1_700_000_000_000L }
            )
            val loginInFlight = CountDownLatch(1)
            val loginRelease = CountDownLatch(1)
            val loginGateway = BackendGateway(
                sessionStore = loginStore,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        loginInFlight.countDown()
                        loginRelease.await(3, TimeUnit.SECONDS)
                        jsonResponse(chain.request(), 200, """{"owner":{"id":"o","email":"e@a.b","display_name":"O"},"session_token":"cancel-login-tok","expires_at":1700003600000}""")
                    }
                }
            )
            val loginDeps = createFakeDeps(loginStore, loginGateway, settingsDataStore)
            val loginVm = AciViewModel(loginDeps)
            val loginVmStore = ViewModelStore().apply { put("login", loginVm) }

            loginVm.loginOwner("owner@aci.example", "super-long-passphrase")
            withTimeout(5_000) {
                loginVm.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            assertTrue(loginInFlight.await(3, TimeUnit.SECONDS))

            loginVmStore.clear()
            loginRelease.countDown()

            withTimeout(5_000) {
                loginVm.ownerAuthState.first { it is OwnerAuthState.SignedOut }
            }
            assertEquals(OwnerAuthState.SignedOut, loginVm.ownerAuthState.value)
            assertNull(loginStore.getCachedValidToken())
            assertTrue(loginDs.data.first().asMap().isEmpty())
        } finally {
            dsScope.cancel()
        }
    }

    @Test
    fun `login completing after logout does not restore authenticated state or leave orphaned token`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val now = System.currentTimeMillis()
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "superseded_login_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "superseded_login_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { System.currentTimeMillis() }
            )
            val loginInFlight = CountDownLatch(1)
            val allowLoginResponse = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when (req.url.encodedPath) {
                            "/v1/owner/login" -> {
                                loginInFlight.countDown()
                                allowLoginResponse.await(3, TimeUnit.SECONDS)
                                jsonResponse(
                                    req,
                                    200,
                                    """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"Orphan Owner"},"session_token":"orphaned-login-tok-999","expires_at":${now + 300_000L}}"""
                                )
                            }
                            "/v1/owner/logout" -> jsonResponse(req, 200, """{"revoked":true}""")
                            else -> jsonResponse(req, 200, """{"status":"ok"}""")
                        }
                    }
                }
            )
            val deps = createFakeDeps(store, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")
            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)

            vm.loginOwner("owner@aci.example", "correct-password-123")
            withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Authenticating }
            }
            assertTrue(loginInFlight.await(3, TimeUnit.SECONDS))

            // Logout supersedes the in-flight login
            vm.logoutOwner()
            withTimeout(5_000) {
                deps.taskTracker.tasks.first { tasks ->
                    tasks.any { it.title == "Owner sign-out" && it.status != com.example.core.model.TaskStatus.Running }
                }
            }
            assertEquals(OwnerAuthState.SignedOut, vm.ownerAuthState.value)

            // Release superseded login response
            allowLoginResponse.countDown()
            withTimeout(5_000) {
                deps.taskTracker.tasks.first { tasks ->
                    tasks.any {
                        it.title == "Owner sign-in" &&
                            it.detail.contains("Superseded", ignoreCase = true)
                    }
                }
            }

            assertEquals(OwnerAuthState.SignedOut, vm.ownerAuthState.value)
            assertNull(store.getCachedValidToken())
            assertNull(store.hydrateCacheIfNeeded())
            assertTrue(sessionDataStore.data.first().asMap().isEmpty())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `session expiry exception fails closed during both bootstrap and login when date header missing on skewed clock`() = runBlocking {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val serverNow = 1_797_000_000_000L
        val thirtyDaysMs = 30L * 24 * 60 * 60 * 1000L
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val vmStore = ViewModelStore()
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "expiry_ex_session.preferences_pb") }
            )
            val settingsDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "expiry_ex_settings.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { serverNow + thirtyDaysMs }
            )
            val validServerExpiry = serverNow + 7L * 24 * 60 * 60 * 1000L
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        val code = if (req.url.encodedPath == "/v1/owner/bootstrap") 201 else 200
                        // Intentionally omit HTTPS Date header while device clock is 30 days ahead
                        jsonResponse(
                            req,
                            code,
                            """{"owner":{"id":"own-1","email":"owner@aci.example","display_name":"ACI Owner"},"session_token":"unverifiable-tok-1234","expires_at":$validServerExpiry}"""
                        )
                    }
                }
            )
            val deps = createFakeDeps(store, gateway, settingsDataStore)
            deps.settingsRepository.updateWorkerBaseUrl("https://aci.stassenaci.workers.dev")
            val vm = AciViewModel(deps)
            vmStore.put("vm", vm)

            vm.bootstrapOwner("owner@aci.example", "ACI Owner", "super-long-passphrase", "boot-secret")
            val bootErr = withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Error }
            } as OwnerAuthState.Error
            assertEquals("SESSION_EXPIRY_UNVERIFIED", bootErr.code)
            assertNull(store.getCachedValidToken())
            assertTrue(sessionDataStore.data.first().asMap().isEmpty())

            vm.clearAuthError()
            vm.loginOwner("owner@aci.example", "super-long-passphrase")
            val loginErr = withTimeout(5_000) {
                vm.ownerAuthState.first { it is OwnerAuthState.Error }
            } as OwnerAuthState.Error
            assertEquals("SESSION_EXPIRY_UNVERIFIED", loginErr.code)
            assertNull(store.getCachedValidToken())
            assertTrue(sessionDataStore.data.first().asMap().isEmpty())
        } finally {
            vmStore.clear()
            dsScope.cancel()
        }
    }

    @Test
    fun `fetchMemorySummary cancellation propagates CancellationException instead of Result failure`() = runBlocking {
        val now = 1_700_000_000_000L
        val dsScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            val sessionDataStore = PreferenceDataStoreFactory.create(
                scope = dsScope,
                produceFile = { File(tempFolder.newFolder(), "memory_cancel_session.preferences_pb") }
            )
            val key = AesGcmSessionCipher.generateAes256Key()
            val store = OwnerSessionStore(
                dataStore = sessionDataStore,
                cipher = AesGcmSessionCipher(keyProvider = { key }, base64 = jvmBase64),
                clock = { now }
            )
            store.saveSession(
                OwnerSessionRecord(
                    sessionToken = "memory-cancel-tok-1234",
                    expiresAtMillis = now + 300_000L,
                    owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner")
                )
            )

            // 1. Cancelling the calling coroutine while /v1/memory/summary is in-flight propagates CancellationException
            val requestEntered = CountDownLatch(1)
            val allowResponse = CountDownLatch(1)
            val gateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        requestEntered.countDown()
                        allowResponse.await(3, TimeUnit.SECONDS)
                        jsonResponse(
                            chain.request(),
                            200,
                            """{"episodic":3,"semantic":5,"procedural":2}"""
                        )
                    }
                }
            )

            var returnedResult: Result<*>? = null
            var caughtCancellation: kotlinx.coroutines.CancellationException? = null
            val job = launch(Dispatchers.IO) {
                try {
                    returnedResult = gateway.fetchMemorySummary("https://aci.stassenaci.workers.dev", 15)
                } catch (ce: kotlinx.coroutines.CancellationException) {
                    caughtCancellation = ce
                    throw ce
                }
            }

            assertTrue(requestEntered.await(3, TimeUnit.SECONDS))
            job.cancel()
            allowResponse.countDown()
            job.join()

            assertTrue(job.isCancelled)
            assertNotNull(caughtCancellation)
            assertNull(returnedResult)

            // 2. Cancelling while /v1/memory/summary returns 401 (handleProtectedFailure path) also propagates CancellationException
            val unauthEntered = CountDownLatch(1)
            val allowUnauthResponse = CountDownLatch(1)
            val unauthGateway = BackendGateway(
                sessionStore = store,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        unauthEntered.countDown()
                        allowUnauthResponse.await(3, TimeUnit.SECONDS)
                        jsonResponse(
                            chain.request(),
                            401,
                            """{"error":"UNAUTHORIZED","code":"UNAUTHORIZED"}"""
                        )
                    }
                }
            )
            var unauthResult: Result<*>? = null
            var unauthCancellation: kotlinx.coroutines.CancellationException? = null
            val unauthJob = launch(Dispatchers.IO) {
                try {
                    unauthResult = unauthGateway.fetchMemorySummary("https://aci.stassenaci.workers.dev", 15)
                } catch (ce: kotlinx.coroutines.CancellationException) {
                    unauthCancellation = ce
                    throw ce
                }
            }

            assertTrue(unauthEntered.await(3, TimeUnit.SECONDS))
            unauthJob.cancel()
            allowUnauthResponse.countDown()
            unauthJob.join()

            assertTrue(unauthJob.isCancelled)
            assertNotNull(unauthCancellation)
            assertNull(unauthResult)
            assertEquals("memory-cancel-tok-1234", store.getCachedValidToken())
        } finally {
            dsScope.cancel()
        }
    }
}
