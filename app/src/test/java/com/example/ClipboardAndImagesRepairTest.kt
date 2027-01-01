package com.example

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.LocalChatRepository
import com.example.core.media.AciImageLoader
import com.example.core.media.ImageUrlSafety
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.ChatRetrievedImage
import com.example.core.model.ChatToolInvocation
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.ImageSearchResponseModel
import com.example.core.model.ImageStudioUiState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.core.network.BackendGateway
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.ImageStudioController
import com.example.ui.components.AciClipboard
import com.example.ui.components.ClipboardCopyResult
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.ImageStudioScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException
import java.util.Base64

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ClipboardAndImagesRepairTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    private fun createDataStore(scope: TestScope, fileName: String): DataStore<Preferences> =
        PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), fileName) }
        )

    @Test
    fun aciClipboardPreservesMultilineUnicodeAndRejectsEmptyOversizedOrUnavailable() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

        val richText = "Line 1: ACI ready\nLine 2: Windhoek — café & naïve\nCode: `val x = 1 + 2`\nEmoji: ✅"
        val ok = AciClipboard.copyPlainText(context, "ACI Response", richText, manager)
        assertTrue(ok is ClipboardCopyResult.Success)
        assertEquals(richText.length, (ok as ClipboardCopyResult.Success).charCount)
        assertEquals(richText, manager.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString())

        val empty = AciClipboard.copyPlainText(context, "Empty", "", manager)
        assertTrue(empty is ClipboardCopyResult.Failure)

        val oversized = AciClipboard.copyPlainText(context, "Large", "x".repeat(405_000), manager)
        assertTrue(oversized is ClipboardCopyResult.Failure)

        val unavailable = AciClipboard.copyPlainText(context, "Null", "Hello", clipboardManager = null)
        assertTrue(unavailable is ClipboardCopyResult.Failure)
    }

    @Test
    fun homeScreenCopyButtonCopiesFullMultilineResponseAndShowsRetrievedImageSafety() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        manager.setPrimaryClip(ClipData.newPlainText("seed", "old"))

        val replyText = "Namib Dunes summary:\n- Source: Wikimedia\n- Symbols: <>&\"'"
        val feedbackMessages = mutableListOf<String>()

        val assistantTurn = ConversationTurn(
            id = "turn-img-1",
            role = TurnRole.Assistant,
            content = replyText,
            timestampMillis = 1_700_000_000_000L,
            status = TurnStatus.Delivered,
            model = "gemini-2.5-flash",
            retrievedImages = listOf(
                ChatRetrievedImage(
                    id = "safe_1",
                    title = "Namib Dunes Sunrise",
                    thumbnailUrl = "https://upload.wikimedia.org/thumb/namib.jpg",
                    originalUrl = "https://upload.wikimedia.org/namib.jpg",
                    sourcePageUrl = "https://commons.wikimedia.org/wiki/File:Namib.jpg",
                    provider = "wikimedia",
                    license = "CC BY-SA 4.0",
                    attribution = "Namib Dunes by Alice (CC BY-SA 4.0)"
                ),
                ChatRetrievedImage(
                    id = "unsafe_1",
                    title = "Blocked HTTP Image",
                    thumbnailUrl = "http://127.0.0.1/private.jpg",
                    originalUrl = "http://127.0.0.1/private.jpg",
                    sourcePageUrl = "http://127.0.0.1/page",
                    provider = "openverse",
                    license = "CC0",
                    attribution = "Blocked test"
                )
            )
        )

        composeRule.setContent {
            AciTheme {
                HomeScreen(
                    connectionState = BackendConnectionState.SavedUnverified("https://aci.example.workers.dev"),
                    networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                    turns = listOf(assistantTurn),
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
                    onCopyFeedback = { feedbackMessages.add(it) }
                )
            }
        }

        composeRule.waitForIdle()
        composeRule.onNodeWithTag("chat_message_list")
            .performScrollToNode(hasTestTag("copy_response_button"))
            .performTouchInput { swipeUp() }
        composeRule.onNodeWithTag("copy_response_button")
            .assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()

        assertEquals(replyText, manager.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString())
        assertTrue(feedbackMessages.any { it.contains("Copied", ignoreCase = true) })
        composeRule.onNodeWithText("Copied").assertIsDisplayed()

        // Scroll back to the response text before long-pressing it.
        // Scroll the exact prose Text node into view before long-pressing it.
        // Long-pressing the assistant text itself must also copy the full response.
        manager.setPrimaryClip(ClipData.newPlainText("seed", "old again"))
        composeRule.onNodeWithTag("response_text_content", useUnmergedTree = true)
            .performScrollTo()
            .assertIsDisplayed()
            .performTouchInput { longClick() }
        composeRule.waitForIdle()
        assertEquals(replyText, manager.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString())
        assertTrue(feedbackMessages.any { it.contains("Response copied", ignoreCase = true) })

        // Unsafe HTTP/loopback image must render explicit blocked tile
        composeRule.onNodeWithTag("chat_message_list")
            .performScrollToNode(hasTestTag("chat_retrieved_images_row"))
        composeRule.onNodeWithTag("chat_retrieved_images_row")
            .performScrollToIndex(0)
        composeRule.onNodeWithTag("chat_image_unsafe_1_blocked", useUnmergedTree = true).assertExists()
        composeRule.onNodeWithText("Blocked HTTP Image").assertExists()
    }

    @Test
    fun homeScreenAutomaticallyScrollsToLatestConversationTurn() {
        val turns = (1..12).map { index ->
            ConversationTurn(
                id = "auto-scroll-$index",
                role = if (index % 2 == 0) TurnRole.Assistant else TurnRole.User,
                content = if (index == 12) "LATEST ACI RESPONSE" else "Earlier conversation turn $index",
                timestampMillis = 1_700_000_000_000L + index,
                status = TurnStatus.Delivered,
                model = "test-model"
            )
        }

        composeRule.setContent {
            AciTheme {
                HomeScreen(
                    connectionState = BackendConnectionState.SavedUnverified("https://aci.example.workers.dev"),
                    networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                    turns = turns,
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
                    onNavigateToFiles = {}
                )
            }
        }

        composeRule.waitForIdle()
        composeRule.onNodeWithText("LATEST ACI RESPONSE").assertIsDisplayed()
    }

    @Test
    fun homeScreenStaysPinnedToLatestTurnDuringRapidStreamingUpdates() {
        val initialTurn = ConversationTurn(
            id = "streaming-assistant",
            role = TurnRole.Assistant,
            content = "Starting response",
            timestampMillis = 1_700_000_000_000L,
            status = TurnStatus.Sending,
            model = "test-model"
        )
        var turns by mutableStateOf(listOf(initialTurn))

        composeRule.setContent {
            AciTheme {
                HomeScreen(
                    connectionState = BackendConnectionState.SavedUnverified("https://aci.example.workers.dev"),
                    networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                    turns = turns,
                    promptDraft = "",
                    stagedFiles = emptyList(),
                    attachedFileIds = emptySet(),
                    isSendingTurn = true,
                    onPromptChange = {},
                    onSendPrompt = {},
                    onStageUris = {},
                    onToggleAttachFile = {},
                    onClearConversation = {},
                    onNavigateToSettings = {},
                    onNavigateToFiles = {}
                )
            }
        }

        // Simulate successive token batches arriving before an animated scroll
        // could finish. The newest response tail must remain visible each time.
        composeRule.runOnIdle {
            turns = listOf(initialTurn.copy(content = "Starting response with more streamed text"))
        }
        composeRule.waitForIdle()
        composeRule.runOnIdle {
            turns = listOf(
                initialTurn.copy(
                    content = "Starting response with more streamed text and a final marker: STREAMING_TAIL_VISIBLE",
                    status = TurnStatus.Delivered
                )
            )
        }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("STREAMING_TAIL_VISIBLE", substring = true).assertIsDisplayed()
    }

    @Test
    fun imageUrlSafetyAndAciImageLoaderEnforceHttpsUserAgentAndRedirectChecks() {
        assertTrue(ImageUrlSafety.isSafeHttpsUrl("https://upload.wikimedia.org/wikipedia/commons/a/a.jpg"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("http://upload.wikimedia.org/a.jpg"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("https://127.0.0.1/a.jpg"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("https://169.254.169.254/latest/meta-data/"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("https://[::ffff:127.0.0.1]/a.jpg"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("https://user:pass@cdn.example.org/a.jpg"))
        assertFalse(ImageUrlSafety.isSafeHttpsUrl("https://cdn.example.org:8443/a.jpg"))

        var capturedUa: String? = null
        val client = AciImageLoader.createOkHttpClient()
            .newBuilder()
            .addInterceptor { chain ->
                capturedUa = chain.request().header("User-Agent")
                Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(302)
                    .message("Found")
                    .header("Location", "http://127.0.0.1/evil.jpg")
                    .body("".toResponseBody("text/plain".toMediaType()))
                    .build()
            }
            .build()

        var threwSsrf = false
        try {
            client.newCall(
                Request.Builder().url("https://cdn.example.org/start.jpg").build()
            ).execute().close()
        } catch (e: IOException) {
            threwSsrf = e.message?.contains("Blocked unsafe image URL", ignoreCase = true) == true
        }
        assertEquals(AciImageLoader.USER_AGENT, capturedUa)
        assertTrue("Expected redirect SSRF guard to block loopback target", threwSsrf)
    }

    @Test
    fun imageStudioScreenShowsSourceFiltersRetryAndUpstreamErrorHonesty() {
        var selectedSource: String? = null
        var retried = false

        composeRule.setContent {
            AciTheme {
                ImageStudioScreen(
                    connectionState = BackendConnectionState.SavedUnverified("https://aci.example.workers.dev"),
                    state = ImageStudioUiState(
                        searchQuery = "Windhoek",
                        sourceFilter = "wikimedia",
                        searchError = "Upstream timeout (HTTP 504)",
                        searchResult = ImageSearchResponseModel(
                            query = "Windhoek",
                            licenseFilter = "all",
                            sourceFilter = "wikimedia",
                            cached = false,
                            cacheAgeSeconds = 0,
                            providersQueried = listOf("wikimedia"),
                            warnings = listOf("Openverse search unavailable (HTTP 429 rate limited)."),
                            candidates = emptyList(),
                            fetchedAt = 1_700_000_000_000L
                        )
                    ),
                    openaiPaidEnabled = false,
                    openaiConfigured = false,
                    onSearchQueryChange = {},
                    onLicenseFilterChange = {},
                    onSourceFilterChange = { selectedSource = it },
                    onSearchSubmit = { retried = true },
                    onToggleCompare = {},
                    onSelectCandidate = {},
                    onPickedLocalImage = { _, _, _, _ -> },
                    onClearRequirement = {},
                    onVisionProviderChange = {},
                    onVisionDetailChange = {},
                    onVisionPromptChange = {},
                    onAnalyzeActiveImage = {},
                    onCropPresetChange = {},
                    onMaxDimensionChange = {},
                    onRotate90 = {},
                    onToggleFlipHorizontal = {},
                    onOutputFormatChange = {},
                    onOutputQualityChange = {},
                    onProcessLocalImage = {},
                    onAttachCandidateToChat = {},
                    onNavigateToSettings = {}
                )
            }
        }

        composeRule.waitForIdle()
        composeRule.onNodeWithTag("image_studio_list")
            .performScrollToNode(hasTestTag("image_source_filter_openverse"))
        composeRule.onNodeWithTag("image_source_filter_openverse")
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()
        assertEquals("openverse", selectedSource)

        composeRule.onNodeWithTag("image_studio_list")
            .performScrollToNode(hasTestTag("image_search_retry_button"))
        composeRule.onNodeWithTag("image_search_retry_button")
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        composeRule.waitForIdle()
        assertTrue("Expected image_search_retry_button click to trigger onSearchSubmit", retried)

        composeRule.onNodeWithTag("image_studio_list")
            .performScrollToNode(hasText("UPSTREAM ERROR"))
        composeRule.onNodeWithText("UPSTREAM ERROR").assertExists()
    }

    @Test
    fun imageStudioControllerPassesSourceFilterAndNeverToastsFoundZeroOnWarning() = runTest(testDispatcher) {
        val capturedPaths = mutableListOf<String>()
        val clock = 1_700_000_000_000L
        val store = OwnerSessionStore(
            dataStore = createDataStore(this, "ctrl_session.preferences_pb"),
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clock },
            ioDispatcher = testDispatcher
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "tok-test",
                expiresAtMillis = clock + 86_400_000L,
                owner = OwnerProfile(id = "o1", email = "owner@aci.local", displayName = "Owner")
            )
        )
        val notices = mutableListOf<String>()
        val controller = ImageStudioController(
            gateway = BackendGateway(
                sessionStore = store,
                ioDispatcher = testDispatcher,
                clientBuilderCustomizer = { builder ->
                    builder.addInterceptor { chain ->
                        capturedPaths.add(chain.request().url.toString())
                        Response.Builder()
                            .request(chain.request())
                            .protocol(Protocol.HTTP_1_1)
                            .code(200)
                            .message("OK")
                            .body(
                                """{"query":"coffee","license_filter":"all","source_filter":"wikimedia","cached":false,"cache_age_seconds":0,"providers_queried":["wikimedia"],"warnings":["Wikimedia Commons fallback unavailable (HTTP 429 rate limited)."],"candidates":[]}"""
                                    .toResponseBody("application/json".toMediaType())
                            )
                            .build()
                    }
                }
            ),
            scope = this,
            sessionStore = store,
            effectiveSettings = { AciSettings(workerBaseUrl = "https://aci.example.workers.dev") },
            onNotice = { notices.add(it) },
            onRequireSignedOutState = {}
        )

        controller.updateSearchQuery("coffee")
        controller.updateSourceFilter("wikimedia")
        controller.searchImages(bypassCache = false)
        val deadlineNanos = System.nanoTime() + 5_000_000_000L
        while (notices.isEmpty() && controller.state.value.searchError == null && System.nanoTime() < deadlineNanos) {
            advanceUntilIdle()
            if (notices.isEmpty() && controller.state.value.searchError == null) {
                Thread.sleep(20)
            }
        }
        advanceUntilIdle()

        assertTrue(
            "Expected source=wikimedia & q=coffee in capturedPaths=$capturedPaths; notices=$notices; error=${controller.state.value.searchError}",
            capturedPaths.any { it.contains("source=wikimedia") && it.contains("q=coffee") }
        )
        assertFalse("Must never toast Found 0 image(s)", notices.any { it.contains("Found 0 image(s)") })
        assertTrue(
            "Expected honest upstream warning in notices=$notices",
            notices.any { it.contains("429") || it.contains("unavailable", ignoreCase = true) }
        )
    }

    @Test
    fun localChatRepositoryPersistsAndPreservesRetrievedImagesAcrossReconcile() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repo = LocalChatRepository(context)
        val convId = "conv-persist-img-test"

        val localTurn = ConversationTurn(
            id = "srv-101",
            role = TurnRole.Assistant,
            content = "Here is Windhoek.",
            timestampMillis = 1_700_000_010_000L,
            status = TurnStatus.Delivered,
            retrievedImages = listOf(
                ChatRetrievedImage(
                    id = "wm_101",
                    title = "Windhoek View",
                    thumbnailUrl = "https://upload.wikimedia.org/thumb/w.jpg",
                    originalUrl = "https://upload.wikimedia.org/w.jpg",
                    sourcePageUrl = "https://commons.wikimedia.org/wiki/File:W.jpg",
                    provider = "wikimedia",
                    license = "CC BY 4.0",
                    attribution = "Windhoek View by Bob"
                )
            ),
            toolInvocations = listOf(
                ChatToolInvocation(
                    tool = "images.search",
                    status = "ok",
                    summary = "Retrieved 1 image"
                )
            )
        )
        try {
            repo.saveLocalTurn(convId, localTurn)

            // Simulate remote server reload where D1 turn lacks retrievedImages/toolInvocations
            val remoteBareTurn = localTurn.copy(retrievedImages = emptyList(), toolInvocations = emptyList())
            val merged = repo.reconcileRemoteTurns(convId, listOf(remoteBareTurn))
            assertEquals(1, merged.size)
            assertEquals(1, merged[0].retrievedImages.size)
            assertEquals("Windhoek View", merged[0].retrievedImages[0].title)
            assertEquals(1, merged[0].toolInvocations.size)
            assertEquals("images.search", merged[0].toolInvocations[0].tool)

            val reloaded = repo.getTurnsForConversation(convId)
            assertNotNull(reloaded.firstOrNull())
            assertEquals(1, reloaded[0].retrievedImages.size)
        } finally {
            repo.clearAllOnSignOut()
        }
    }
}
