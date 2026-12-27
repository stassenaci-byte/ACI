package com.example

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import com.example.core.media.LocalImageProcessor
import com.example.core.model.BackendConnectionState
import com.example.core.model.ImageCropPreset
import com.example.core.model.ImageRequirementAssessment
import com.example.core.model.ImageSearchCandidate
import com.example.core.model.ImageSearchResponseModel
import com.example.core.model.ImageStudioUiState
import com.example.core.model.LocalImageOutputFormat
import com.example.core.model.LocalImageProcessOptions
import com.example.core.model.MicroworkerUiState
import com.example.core.model.OwnerProfile
import com.example.core.model.OwnerSessionRecord
import com.example.core.network.AnalyzeImageRequestDto
import com.example.core.network.BackendGateway
import com.example.core.network.UpdateAiSettingsRequestDto
import com.example.core.network.analyzeImageOnDemand
import com.example.core.network.assessImageRequirement
import com.example.core.network.fetchAiUsage
import com.example.core.network.searchPublicImages
import com.example.core.network.updateAiSettings
import com.example.core.security.AesGcmSessionCipher
import com.example.core.security.Base64Codec
import com.example.core.security.OwnerSessionStore
import com.example.ui.screens.ImageStudioScreen
import com.example.ui.screens.MicroworkerScreen
import com.example.ui.theme.AciTheme
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class OpenAiAndImagesAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val testDispatcher = StandardTestDispatcher()

    private val jvmBase64 = object : Base64Codec {
        override fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
        override fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)
    }

    private fun createTestDataStore(scope: TestScope, fileName: String): DataStore<Preferences> =
        PreferenceDataStoreFactory.create(
            scope = scope.backgroundScope,
            produceFile = { File(tempFolder.newFolder(), fileName) }
        )

    private suspend fun createMockGateway(
        scope: TestScope,
        handler: (Request) -> Pair<Int, String>
    ): BackendGateway {
        val clock = 1_700_000_000_000L
        val store = OwnerSessionStore(
            dataStore = createTestDataStore(scope, "img_session.preferences_pb"),
            cipher = AesGcmSessionCipher(
                keyProvider = { AesGcmSessionCipher.generateAes256Key() },
                base64 = jvmBase64
            ),
            clock = { clock }
        )
        store.saveSession(
            OwnerSessionRecord(
                sessionToken = "owner-img-tok-987654",
                expiresAtMillis = clock + 86_400_000L,
                owner = OwnerProfile("owner-1", "owner@example.com", "Owner")
            )
        )
        val customizer: (OkHttpClient.Builder) -> Unit = { builder ->
            builder.addInterceptor { chain ->
                val req = chain.request()
                val (code, body) = handler(req)
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(code)
                    .message(if (code in 200..299) "OK" else "ERR")
                    .body(body.toResponseBody("application/json".toMediaType()))
                    .build()
            }
        }
        return BackendGateway(
            sessionStore = store,
            ioDispatcher = testDispatcher,
            clientBuilderCustomizer = customizer
        )
    }

    private fun Request.bodyText(): String {
        val buf = Buffer()
        body?.writeTo(buf)
        return buf.readUtf8()
    }

    @Test
    fun gateway_aiUsageAndSettings_sendsBearerAndNeverSendsOpenAiKey() = runTest(testDispatcher) {
        val seenRequests = mutableListOf<Pair<String, String>>()
        val gateway = createMockGateway(this) { req ->
            assertEquals("Bearer owner-img-tok-987654", req.header("Authorization"))
            assertFalse(req.headers.toString().contains("sk-", ignoreCase = true))
            val body = req.bodyText()
            assertFalse(body.contains("sk-", ignoreCase = true))
            seenRequests.add(req.method to req.url.encodedPath)
            when (req.url.encodedPath) {
                "/v1/ai/usage" -> 200 to """
                    {
                      "day_utc": "2026-12-26",
                      "month_utc": "2026-12",
                      "openai_configured": true,
                      "openai_allowed_models": ["gpt-4o-mini", "gpt-4.1-mini"],
                      "settings": {
                        "openai_paid_enabled": false,
                        "openai_env_blocked": false,
                        "daily_request_limit": 25,
                        "daily_token_limit": 50000,
                        "daily_cost_limit_usd": 0.5,
                        "monthly_cost_limit_usd": 5.0,
                        "vision_default_detail": "low",
                        "preferred_provider": "gemini",
                        "preferred_openai_model": "gpt-4o-mini"
                      },
                      "today": {"openai_requests": 2, "openai_tokens": 300, "openai_estimated_cost_usd": 0.0012},
                      "month": {"openai_requests": 5, "openai_tokens": 800, "openai_estimated_cost_usd": 0.0034},
                      "remaining": {"openai_daily_requests": 23, "openai_daily_tokens": 49700, "openai_daily_cost_usd": 0.4988, "openai_monthly_cost_usd": 4.9966}
                    }
                """.trimIndent()
                "/v1/ai/settings" -> 200 to """
                    {
                      "settings": {"openai_paid_enabled": true, "daily_request_limit": 10},
                      "usage": {
                        "day_utc": "2026-12-26",
                        "month_utc": "2026-12",
                        "openai_configured": true,
                        "settings": {"openai_paid_enabled": true, "daily_request_limit": 10}
                      }
                    }
                """.trimIndent()
                else -> 404 to """{"error":"not_found"}"""
            }
        }

        val usage = gateway.fetchAiUsage("https://aci-test.stassenaci.workers.dev", 15).getOrThrow()
        assertTrue(usage.openaiConfigured)
        assertFalse(usage.settings.openaiPaidEnabled)
        assertEquals(2, usage.today.openaiRequests)
        assertEquals(23, usage.remaining.openaiDailyRequests)

        val updated = gateway.updateAiSettings(
            "https://aci-test.stassenaci.workers.dev",
            15,
            UpdateAiSettingsRequestDto(openaiPaidEnabled = true, dailyRequestLimit = 10)
        ).getOrThrow()
        assertTrue(updated.settings.openaiPaidEnabled)
        assertEquals(10, updated.settings.dailyRequestLimit)
        assertTrue(seenRequests.contains("GET" to "/v1/ai/usage"))
        assertTrue(seenRequests.contains("PATCH" to "/v1/ai/settings"))
    }

    @Test
    fun gateway_imageSearchAssessAndAnalyze_mapsStructuredResponses() = runTest(testDispatcher) {
        val gateway = createMockGateway(this) { req ->
            assertEquals("Bearer owner-img-tok-987654", req.header("Authorization"))
            when (req.url.encodedPath) {
                "/v1/images/search" -> 200 to """
                    {
                      "query": "laptop desk",
                      "license_filter": "commercial",
                      "source_filter": "all",
                      "cached": true,
                      "cache_age_seconds": 45,
                      "providers_queried": ["openverse"],
                      "warnings": [],
                      "candidates": [
                        {
                          "id": "ov-1",
                          "title": "Modern Desk",
                          "thumbnail_url": "https://cdn.example.org/thumb.jpg",
                          "original_url": "https://cdn.example.org/orig.jpg",
                          "source_page_url": "https://example.org/photo/1",
                          "source_name": "Openverse",
                          "provider": "openverse",
                          "creator": "Alice",
                          "license": "cc0",
                          "attribution": "Alice / CC0",
                          "width": 1600,
                          "height": 1200,
                          "commercial_friendly": true,
                          "relevance_score": 92
                        }
                      ],
                      "fetched_at": 1700000000000
                    }
                """.trimIndent()
                "/v1/images/assess-requirement" -> 200 to """
                    {
                      "assessment": {
                        "existing_image_policy": "original_capture_required",
                        "summary": "Screenshot proof requires original capture",
                        "explanation": "Do not substitute web photos for personal proof.",
                        "warnings": ["Original capture only"],
                        "recommended_workflow": "Capture locally and inspect",
                        "suggested_search_query": null,
                        "requires_image_generation": false
                      }
                    }
                """.trimIndent()
                "/v1/images/analyze" -> 200 to """
                    {
                      "source_kind": "remote_url",
                      "source_url": "https://cdn.example.org/orig.jpg",
                      "provider": "gemini",
                      "model": "gemini-3.5-flash-lite",
                      "image_detail": "low",
                      "analysis": {
                        "summary": "Clean wooden desk with a silver laptop.",
                        "visible_text": ["README"],
                        "objects": ["laptop", "desk"],
                        "products_or_brands": [],
                        "instruction_explanation": "No proof violations detected.",
                        "suitability_notes": "Matches licensed workspace request.",
                        "risk_flags": []
                      },
                      "usage": {"prompt_tokens": 120, "candidates_tokens": 45, "total_tokens": 165},
                      "estimated_cost_usd": 0.0,
                      "latency_ms": 340
                    }
                """.trimIndent()
                else -> 404 to "{}"
            }
        }

        val search = gateway.searchPublicImages(
            "https://aci-test.stassenaci.workers.dev", 15, "laptop desk", license = "commercial"
        ).getOrThrow()
        assertTrue(search.cached)
        assertEquals(1, search.candidates.size)
        assertEquals("ov-1", search.candidates.first().id)

        val assessment = gateway.assessImageRequirement(
            "https://aci-test.stassenaci.workers.dev", 15, "App screenshot", "Upload screenshot of your account"
        ).getOrThrow()
        assertEquals("original_capture_required", assessment.existingImagePolicy)
        assertFalse(assessment.requiresImageGeneration)

        val vision = gateway.analyzeImageOnDemand(
            "https://aci-test.stassenaci.workers.dev",
            15,
            AnalyzeImageRequestDto(imageUrl = "https://cdn.example.org/orig.jpg", provider = "auto", detail = "low")
        ).getOrThrow()
        assertEquals("gemini", vision.provider)
        assertEquals("low", vision.imageDetail)
        assertEquals(165, vision.totalTokens)
        assertEquals(listOf("laptop", "desk"), vision.analysis.objects)
    }

    @Test
    fun localImageProcessor_cropRotateFlipResizeAndConvert_preservesOriginal() {
        val srcBitmap = Bitmap.createBitmap(640, 400, Bitmap.Config.ARGB_8888).apply {
            eraseColor(Color.rgb(32, 96, 192))
        }
        val pngOut = ByteArrayOutputStream()
        assertTrue(srcBitmap.compress(Bitmap.CompressFormat.PNG, 100, pngOut))
        srcBitmap.recycle()
        val originalBytes = pngOut.toByteArray()
        val originalSnapshot = originalBytes.copyOf()

        val outDir = tempFolder.newFolder("derived_test")
        val result = LocalImageProcessor.processBytes(
            originalBytes = originalBytes,
            options = LocalImageProcessOptions(
                cropPreset = ImageCropPreset.SQUARE,
                maxDimensionPx = 256,
                rotationDegrees = 90,
                flipHorizontal = true,
                quality = 80,
                format = LocalImageOutputFormat.JPEG
            ),
            outputDirectory = outDir,
            baseName = "sample photo"
        ).getOrThrow()

        assertTrue(result.originalPreserved)
        assertEquals(640, result.originalWidth)
        assertEquals(400, result.originalHeight)
        assertEquals(256, result.outputWidth)
        assertEquals(256, result.outputHeight)
        assertEquals(LocalImageOutputFormat.JPEG, result.format)
        assertTrue(File(result.outputPath).exists())
        assertTrue(originalBytes.contentEquals(originalSnapshot))
    }

    @Test
    fun imageStudioScreen_rendersAttributionCompareAndPaidVisionNotice() {
        val candidate = ImageSearchCandidate(
            id = "c1",
            title = "Minimal Workspace",
            thumbnailUrl = "https://example.org/t.jpg",
            originalUrl = "https://example.org/o.jpg",
            sourcePageUrl = "https://example.org/page",
            sourceName = "Openverse",
            provider = "openverse",
            creator = "Jane Doe",
            license = "cc0",
            attribution = "Jane Doe / CC0 Public Domain",
            width = 1200,
            height = 900,
            commercialFriendly = true
        )
        var toggledId: String? = null

        composeRule.setContent {
            AciTheme {
                ImageStudioScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 42L,
                        workerVersion = "1.0",
                        d1Ready = true,
                        r2Ready = true,
                        checkedAtMillis = 1_700_000_000_000L
                    ),
                    state = ImageStudioUiState(
                        searchQuery = "workspace",
                        searchResult = ImageSearchResponseModel(
                            query = "workspace",
                            licenseFilter = "all",
                            sourceFilter = "all",
                            cached = true,
                            cacheAgeSeconds = 12,
                            providersQueried = listOf("openverse"),
                            warnings = emptyList(),
                            candidates = listOf(candidate),
                            fetchedAt = 1_700_000_000_000L
                        ),
                        selectedForCompareIds = setOf("c1"),
                        activeCandidate = candidate,
                        requirementAssessment = ImageRequirementAssessment(
                            existingImagePolicy = "acceptable",
                            summary = "Licensed existing images allowed",
                            explanation = "Use attributed CC0 or CC-BY photos.",
                            warnings = emptyList(),
                            recommendedWorkflow = "Search and review attribution",
                            suggestedSearchQuery = "minimal workspace",
                            requiresImageGeneration = false
                        ),
                        visionProviderChoice = "openai"
                    ),
                    openaiPaidEnabled = false,
                    openaiConfigured = true,
                    onSearchQueryChange = {},
                    onLicenseFilterChange = {},
                    onSearchSubmit = {},
                    onToggleCompare = { toggledId = it },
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

        composeRule.onNodeWithTag("image_requirement_banner").assertIsDisplayed()
        composeRule.onNodeWithTag("image_studio_list").performScrollToNode(hasTestTag("image_compare_strip"))
        composeRule.onNodeWithTag("image_compare_strip").assertIsDisplayed()
        composeRule.onNodeWithTag("image_studio_list").performScrollToNode(hasTestTag("image_candidate_c1"))
        composeRule.onNodeWithText("Jane Doe / CC0 Public Domain").assertIsDisplayed()
        composeRule.onNodeWithTag("image_compare_toggle_c1").assertHeightIsAtLeast(48.dp).performClick()
        assertEquals("c1", toggledId)

        // Switch to Inspect & Edit tab and confirm explicit paid-off warning for OpenAI Vision
        composeRule.onNodeWithTag("image_studio_list").performScrollToNode(hasTestTag("image_tab_inspect"))
        composeRule.onNodeWithTag("image_tab_inspect").assertHeightIsAtLeast(48.dp).performClick()
        composeRule.onNodeWithTag("image_studio_list").performScrollToNode(hasTestTag("vision_provider_openai"))
        composeRule.onNodeWithText("Paid OpenAI usage is OFF in Integrations. Enable it there before using OpenAI Vision.")
            .assertExists()
    }

    @Test
    fun microworkerAssist_checkImagesButton_invokesCallback() {
        var captured: Pair<String, String>? = null
        composeRule.setContent {
            AciTheme {
                MicroworkerScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 42L,
                        workerVersion = "1.0",
                        d1Ready = true,
                        r2Ready = true,
                        checkedAtMillis = 1_700_000_000_000L
                    ),
                    state = MicroworkerUiState(
                        isConfigured = true,
                        connected = true,
                        assistTitle = "Find workspace photo",
                        assistInstructions = "Provide a licensed desk photo"
                    ),
                    onRefresh = {},
                    onAssistTitleChange = {},
                    onAssistRewardChange = {},
                    onAssistProofTypeChange = {},
                    onAssistInstructionsChange = {},
                    onAnalyzePastedTask = {},
                    onProofDraftChange = {},
                    onToggleOwnerReviewed = {},
                    onNavigateToSettings = {},
                    onCheckImagesForTask = { t, i -> captured = t to i }
                )
            }
        }

        composeRule.onNodeWithTag("microworker_list").performScrollToNode(hasTestTag("microworker_tabs_row"))
        composeRule.onNodeWithTag("microworker_tabs_row").performScrollToNode(hasTestTag("microworker_tab_assist"))
        composeRule.onNodeWithTag("microworker_tab_assist").performClick()
        composeRule.onNodeWithTag("microworker_list").performScrollToNode(hasTestTag("microworker_check_images_button"))
        composeRule.onNodeWithTag("microworker_check_images_button")
            .performScrollTo()
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertEquals("Find workspace photo" to "Provide a licensed desk photo", captured)
    }
}
