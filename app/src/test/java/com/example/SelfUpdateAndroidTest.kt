package com.example

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.test.core.app.ApplicationProvider
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.network.BackendGateway
import com.example.core.network.UpdateManifestDto
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.core.update.AppUpdateUiState
import com.example.core.update.SelfUpdateController
import com.example.core.update.SelfUpdateVerifier
import com.example.core.update.UpdatePhase
import com.example.ui.screens.SettingsScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SelfUpdateAndroidTest {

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

    private fun fakeApkBytes(): ByteArray =
        byteArrayOf(0x50, 0x4B, 0x03, 0x04) + "SIGNED_ACI_APK_CONTENT_V3".toByteArray(Charsets.UTF_8)

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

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
                sessionToken = "owner-valid-update-token",
                expiresAtMillis = now + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@aci.local", "ACI Owner")
            )
        )
        return store
    }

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

    private fun jsonResponse(req: Request, code: Int, json: String): Response =
        Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "Error")
            .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
            .build()

    @Test
    fun `manifest validation version comparison and SHA-256 verification enforce integrity`() {
        val bytes = fakeApkBytes()
        val goodSha = sha256(bytes)
        val valid = UpdateManifestDto(
            schemaVersion = 1,
            applicationId = "com.aistudio.aci.k7m4xp",
            versionName = "1.2",
            versionCode = 3,
            tagName = "aci-v1.2-b3",
            releaseNotes = "Bug fixes",
            apkFilename = "aci-release-v1.2-b3.apk",
            apkSizeBytes = bytes.size.toLong(),
            apkSha256 = goodSha
        )
        assertNull(SelfUpdateVerifier.validateManifest(valid, "com.aistudio.aci.k7m4xp"))
        assertTrue(SelfUpdateVerifier.isNewerVersion(2, valid))
        assertFalse(SelfUpdateVerifier.isNewerVersion(3, valid))
        assertFalse(SelfUpdateVerifier.isNewerVersion(4, valid))

        // Invalid manifests
        assertNotNull(SelfUpdateVerifier.validateManifest(valid.copy(applicationId = "com.other.app"), "com.aistudio.aci.k7m4xp"))
        assertNotNull(SelfUpdateVerifier.validateManifest(valid.copy(apkSha256 = "not-a-sha"), "com.aistudio.aci.k7m4xp"))
        assertNotNull(SelfUpdateVerifier.validateManifest(valid.copy(apkFilename = "../evil.apk"), "com.aistudio.aci.k7m4xp"))
        assertNotNull(SelfUpdateVerifier.validateManifest(valid.copy(versionCode = 0), "com.aistudio.aci.k7m4xp"))

        val file = tempFolder.newFile("aci-release-v1.2-b3.apk")
        file.writeBytes(bytes)
        assertTrue(SelfUpdateVerifier.verifyDownloadedApk(file, valid).isSuccess)
        assertTrue(SelfUpdateVerifier.verifyDownloadedApk(file, valid.copy(apkSha256 = "0".repeat(64))).isFailure)
        assertTrue(SelfUpdateVerifier.verifyDownloadedApk(file, valid.copy(apkSizeBytes = bytes.size + 5L)).isFailure)

        val notZip = tempFolder.newFile("bad.apk")
        notZip.writeBytes("HTML ERROR PAGE NOT AN APK!".toByteArray())
        assertTrue(
            SelfUpdateVerifier.verifyDownloadedApk(
                notZip,
                valid.copy(apkSizeBytes = notZip.length(), apkSha256 = sha256(notZip.readBytes()))
            ).isFailure
        )
    }

    @Test
    fun `controller handles up-to-date, newer update, interrupted download, bad checksum, retry, and success`() =
        runTest(testDispatcher) {
            val sessionStore = createSessionStore(createTestDataStore(this, "upd_flow.preferences_pb"))
            val updatesDir = tempFolder.newFolder("updates")
            val apkBytes = fakeApkBytes()
            val goodSha = sha256(apkBytes)
            val downloadAttempt = AtomicInteger(0)
            val returnUpToDate = AtomicBoolean(false)

            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        when {
                            req.url.encodedPath == "/v1/updates/latest" -> {
                                val versionCode = if (returnUpToDate.get()) 2 else 3
                                jsonResponse(
                                    req,
                                    200,
                                    """{
                                      "update_available": ${versionCode > 2},
                                      "current_version_code": 2,
                                      "latest": {
                                        "schema_version": 1,
                                        "application_id": "com.aistudio.aci.k7m4xp",
                                        "version_name": "1.2",
                                        "version_code": $versionCode,
                                        "tag_name": "aci-v1.2-b3",
                                        "release_notes": "Adds faster updates.",
                                        "apk_filename": "aci-release-v1.2-b3.apk",
                                        "apk_size_bytes": ${apkBytes.size},
                                        "apk_sha256": "$goodSha"
                                      }
                                    }"""
                                )
                            }
                            req.url.encodedPath == "/v1/updates/download/aci-v1.2-b3" -> {
                                when (downloadAttempt.incrementAndGet()) {
                                    1 -> jsonResponse(req, 503, """{"code":"GITHUB_UPSTREAM_ERROR","message":"Temporary error"}""")
                                    2 -> Response.Builder()
                                        .request(req).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                                        .body(apkBytes.copyOfRange(0, 10).toResponseBody("application/vnd.android.package-archive".toMediaType()))
                                        .build() // interrupted / truncated
                                    3 -> Response.Builder()
                                        .request(req).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                                        .body((apkBytes.copyOf().also { it[it.lastIndex] = 0x7F }).toResponseBody("application/vnd.android.package-archive".toMediaType()))
                                        .build() // bad SHA-256
                                    else -> Response.Builder()
                                        .request(req).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                                        .header("X-ACI-APK-SHA256", goodSha)
                                        .body(apkBytes.toResponseBody("application/vnd.android.package-archive".toMediaType()))
                                        .build()
                                }
                            }
                            else -> jsonResponse(req, 404, """{"code":"UPDATE_NOT_FOUND","message":"Not found"}""")
                        }
                    }
                }
            )

            val controller = SelfUpdateController(
                gateway = gateway,
                scope = this,
                sessionStore = sessionStore,
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev") },
                updatesDirectoryProvider = { updatesDir },
                installedVersionName = "1.1",
                installedVersionCode = 2,
                expectedApplicationId = "com.aistudio.aci.k7m4xp",
                availableStorageProvider = { 500L * 1024L * 1024L }
            )

            // 1. Up to date
            returnUpToDate.set(true)
            controller.checkForUpdates()
            awaitCondition { controller.state.value.phase == UpdatePhase.UpToDate }
            assertEquals(UpdatePhase.UpToDate, controller.state.value.phase)

            // 2. Newer version available
            returnUpToDate.set(false)
            controller.checkForUpdates()
            awaitCondition { controller.state.value.phase == UpdatePhase.UpdateAvailable }
            assertEquals(3, controller.state.value.latestManifest?.versionCode)

            // 3. Download failure (HTTP 503)
            controller.startUpdateDownloadAndVerify()
            awaitCondition { controller.state.value.phase == UpdatePhase.Error }
            assertTrue(controller.state.value.canRetry)

            // 4. Retry -> interrupted / truncated download
            controller.retry()
            awaitCondition { downloadAttempt.get() == 2 && controller.state.value.phase == UpdatePhase.Error }
            assertTrue(controller.state.value.errorMessage?.contains("interrupted") == true)
            assertFalse(File(updatesDir, "aci-release-v1.2-b3.apk").exists())

            // 5. Retry -> wrong SHA-256 discarded
            controller.retry()
            awaitCondition { downloadAttempt.get() == 3 && controller.state.value.phase == UpdatePhase.Error }
            assertTrue(controller.state.value.errorMessage?.contains("SHA-256") == true)
            assertFalse(File(updatesDir, "aci-release-v1.2-b3.apk").exists())

            // 6. Retry -> valid download + checksum verified -> ReadyToInstall
            controller.retry()
            awaitCondition { controller.state.value.phase == UpdatePhase.ReadyToInstall }
            assertEquals(goodSha, controller.state.value.verifiedSha256)
            assertTrue(File(updatesDir, "aci-release-v1.2-b3.apk").exists())
        }

    @Test
    fun `insufficient storage blocks download cleanly before network call`() =
        runTest(testDispatcher) {
            val sessionStore = createSessionStore(createTestDataStore(this, "upd_space.preferences_pb"))
            val updatesDir = tempFolder.newFolder("updates_low")
            val apkBytes = fakeApkBytes()
            val goodSha = sha256(apkBytes)
            val downloadCalled = AtomicBoolean(false)

            val gateway = BackendGateway(
                sessionStore = sessionStore,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        val req = chain.request()
                        if (req.url.encodedPath.contains("/download/")) {
                            downloadCalled.set(true)
                        }
                        jsonResponse(
                            req,
                            200,
                            """{"update_available":true,"current_version_code":2,"latest":{"schema_version":1,"application_id":"com.aistudio.aci.k7m4xp","version_name":"1.2","version_code":3,"tag_name":"aci-v1.2-b3","release_notes":"x","apk_filename":"aci-release-v1.2-b3.apk","apk_size_bytes":${apkBytes.size},"apk_sha256":"$goodSha"}}"""
                        )
                    }
                }
            )
            val controller = SelfUpdateController(
                gateway = gateway,
                scope = this,
                sessionStore = sessionStore,
                effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev") },
                updatesDirectoryProvider = { updatesDir },
                installedVersionName = "1.1",
                installedVersionCode = 2,
                expectedApplicationId = "com.aistudio.aci.k7m4xp",
                availableStorageProvider = { 1024L } // way below 20 MB headroom
            )
            controller.checkForUpdates()
            awaitCondition { controller.state.value.phase == UpdatePhase.UpdateAvailable }
            controller.startUpdateDownloadAndVerify()
            awaitCondition { controller.state.value.phase == UpdatePhase.Error }
            assertFalse(downloadCalled.get())
            assertTrue(controller.state.value.errorMessage?.contains("storage") == true)
        }

    @Test
    fun `installer intent uses FileProvider URI and permission intent targets package settings`() {
        val context: Context = ApplicationProvider.getApplicationContext()
        val updatesDir = File(context.filesDir, "updates").apply { mkdirs() }
        val apkFile = File(updatesDir, "aci-release-v1.2-b3.apk").apply { writeBytes(fakeApkBytes()) }

        val installIntent = SelfUpdateVerifier.buildApkInstallIntent(context, apkFile)
        assertEquals(Intent.ACTION_VIEW, installIntent.action)
        assertEquals("application/vnd.android.package-archive", installIntent.type)
        assertEquals("content", installIntent.data?.scheme)
        assertEquals("${context.packageName}.fileprovider", installIntent.data?.authority)
        assertTrue((installIntent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0)

        val permIntent = SelfUpdateVerifier.buildInstallPermissionIntent(context)
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, permIntent.action)
        assertEquals("package:${context.packageName}", permIntent.data?.toString())
    }

    @Test
    fun `SettingsScreen renders self-update controls and triggers check and update callbacks`() {
        var checkClicked = false
        var updateClicked = false
        val state = AppUpdateUiState(
            installedVersionName = "1.1",
            installedVersionCode = 2,
            phase = UpdatePhase.UpdateAvailable,
            latestManifest = UpdateManifestDto(
                schemaVersion = 1,
                applicationId = "com.aistudio.aci.k7m4xp",
                versionName = "1.2",
                versionCode = 3,
                tagName = "aci-v1.2-b3",
                releaseNotes = "Self-update verification release",
                apkFilename = "aci-release-v1.2-b3.apk",
                apkSizeBytes = 23L * 1024L * 1024L,
                apkSha256 = "ab".repeat(32)
            ),
            statusMessage = "Update available: ACI 1.2 (build 3)."
        )

        composeRule.setContent {
            AciTheme {
                SettingsScreen(
                    settings = AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev"),
                    connectionState = BackendConnectionState.Connected(
                        "https://aci.stassenaci.workers.dev", 20L, "1.0.0", true, false, 0L
                    ),
                    networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                    backgroundTasks = emptyList(),
                    stagedFileCount = 0,
                    onSaveWorkerUrl = {},
                    onTestConnection = {},
                    onUpdateTimeout = {},
                    onToggleAutoProbe = {},
                    onToggleDiagnosticLogs = {},
                    onClearCompletedTasks = {},
                    onClearStagedFiles = {},
                    appUpdateState = state,
                    onCheckForUpdates = { checkClicked = true },
                    onDownloadUpdate = { updateClicked = true }
                )
            }
        }

        composeRule.onNode(hasScrollAction())
            .performScrollToNode(hasTestTag("settings_self_update_card"))
        composeRule.onNode(hasTestTag("settings_self_update_card"))
            .assertIsDisplayed()
        composeRule.onNodeWithTag("update_installed_version").assertIsDisplayed()
        composeRule.onNodeWithTag("update_latest_version").assertIsDisplayed()
        composeRule.onNodeWithTag("update_release_notes").assertIsDisplayed()
        composeRule.onNodeWithTag("update_check_button").assertHeightIsAtLeast(48.dp).performClick()
        composeRule.onNodeWithTag("update_action_button").assertHeightIsAtLeast(48.dp).performClick()

        assertTrue(checkClicked)
        assertTrue(updateClicked)
    }

    @Test
    fun `project build preserves applicationId and permanent upload signing config`() {
        val gradleFile = File("build.gradle.kts").takeIf { it.exists() }
            ?: File("app/build.gradle.kts")
        val content = gradleFile.readText()
        assertTrue(content.contains("applicationId = \"com.aistudio.aci.k7m4xp\""))
        assertTrue(content.contains("keyAlias = \"upload\""))
        assertTrue(content.contains("signingConfig = signingConfigs.getByName(\"release\")"))
        assertTrue(Regex("versionCode\\s*=\\s*([2-9]|[1-9][0-9]+)").containsMatchIn(content))
    }
}
