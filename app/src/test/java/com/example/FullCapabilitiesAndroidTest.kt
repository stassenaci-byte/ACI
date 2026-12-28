package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.AciDatabase
import com.example.core.data.CachedConversationEntity
import com.example.core.data.CachedMemoryEntity
import com.example.core.data.CachedTurnEntity
import com.example.core.data.LocalBackupExporter
import com.example.core.data.StagedFileEntity
import com.example.core.model.AciTaskItem
import com.example.core.model.BackendConnectionState
import com.example.core.model.CreationArtifact
import com.example.core.model.CreationCategory
import com.example.core.model.DiscoveredResourceItem
import com.example.core.model.WorkspaceTaskStatus
import com.example.core.network.DiscoverResourcesResponseDto
import com.example.core.network.RunDueTasksResponseDto
import com.example.ui.CreationsUiState
import com.example.ui.WorkspaceUiState
import com.example.ui.screens.CreationsScreen
import com.example.ui.screens.DrawingStudioScreen
import com.example.ui.screens.IntegrationsScreen
import com.example.ui.screens.TasksScreen
import com.example.ui.theme.AciTheme
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class FullCapabilitiesAndroidTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()

    @Test
    fun drawingStudio_rendersCanvasAndAllEditingControls() {
        composeRule.setContent {
            AciTheme {
                DrawingStudioScreen()
            }
        }
        composeRule.onNodeWithTag("drawing_canvas").assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_undo_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_redo_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_clear_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_import_photo_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_save_png_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithTag("drawing_share_png_button").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun tasksScreen_runDueQueueAndRunNowTriggerCallbacks() {
        var runDueClicks = 0
        var runTaskId: String? = null
        val pendingTask = AciTaskItem(
            id = "task-run-1",
            title = "Generate HTML Portfolio",
            description = "Build clean site",
            taskType = "creation",
            priority = 70,
            status = WorkspaceTaskStatus.Pending,
            requiresApproval = false,
            approvalReason = null,
            approvedBy = null,
            scheduleCron = null,
            retryCount = 0,
            maxRetries = 3,
            lastError = null,
            resultSummary = null,
            updatedAtMillis = 1234L
        )
        composeRule.setContent {
            AciTheme {
                TasksScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 45,
                        checkedAtMillis = 1000L,
                        workerVersion = "0.1.0",
                        d1Ready = true,
                        r2Ready = false
                    ),
                    state = WorkspaceUiState(tasks = listOf(pendingTask)),
                    onRefresh = {},
                    onCreateTask = { _, _, _, _, _ -> },
                    onApproveTask = {},
                    onCancelTask = {},
                    onRetryTask = {},
                    onRunTask = { runTaskId = it },
                    onRunDueTasks = { runDueClicks++ },
                    onOpenHistory = {},
                    onDismissHistory = {},
                    onNavigateToSettings = {}
                )
            }
        }

        composeRule.onNodeWithTag("tasks_run_due_button").performClick()
        assertEquals(1, runDueClicks)

        composeRule.onNode(hasScrollAction()).performScrollToNode(hasTestTag("run_task_task-run-1"))
        composeRule.onNodeWithTag("run_task_task-run-1").performClick()
        assertEquals("task-run-1", runTaskId)
    }

    @Test
    fun integrationsScreen_rendersZeroCostResourceDirectory() {
        val resource = DiscoveredResourceItem(
            id = "cloudflare-workers",
            name = "Cloudflare Workers + D1 Free Tier",
            category = "hosting",
            zeroCostTier = true,
            pricingNote = "$0/mo free daily quota",
            namibiaNotes = "Accessible globally from Namibia without local credit card for basic free tier.",
            requiresApproval = true,
            capabilities = listOf("edge_api", "sqlite_d1"),
            limitations = "Daily request caps apply."
        )
        composeRule.setContent {
            AciTheme {
                IntegrationsScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 30,
                        checkedAtMillis = 1000L,
                        workerVersion = "0.1.0",
                        d1Ready = true,
                        r2Ready = false
                    ),
                    state = WorkspaceUiState(discoveredResources = listOf(resource)),
                    onRefresh = {},
                    onToggleApproval = { _, _ -> },
                    onTestRoute = { _, _ -> },
                    onNavigateToSettings = {}
                )
            }
        }

        composeRule.onNode(hasScrollAction()).performScrollToNode(
            androidx.compose.ui.test.hasText("Cloudflare Workers + D1 Free Tier", substring = true)
        )
        composeRule.onNodeWithText("Cloudflare Workers + D1 Free Tier", substring = true).assertIsDisplayed()
        composeRule.onNodeWithText("Daily request caps apply.", substring = true).assertIsDisplayed()
    }

    @Test
    fun creationsScreen_opensFormatGenerator_andShowsDrawingAndPublishControls() {
        var createdFormat: String? = null
        var createdTitle: String? = null
        var openedDrawing = false
        var publishedPair: Pair<String, Int>? = null
        val artifact = CreationArtifact(
            id = "cr-1",
            title = "Weekly Report",
            category = CreationCategory.Document,
            summary = "Real generated DOCX",
            r2Key = null,
            updatedAtMillis = 1234L
        )
        composeRule.setContent {
            AciTheme {
                CreationsScreen(
                    creationsState = CreationsUiState.Ready(listOf(artifact)),
                    selectedCategory = CreationCategory.All,
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci-test.stassenaci.workers.dev",
                        latencyMs = 20,
                        checkedAtMillis = 1000L,
                        workerVersion = "0.1.0",
                        d1Ready = true,
                        r2Ready = false
                    ),
                    onSelectCategory = {},
                    onRefreshCreations = {},
                    onNavigateToSettings = {},
                    onDownloadCreation = {},
                    onCreateCreation = { title, _, _, fmt ->
                        createdTitle = title
                        createdFormat = fmt
                    },
                    onPublishToDrive = { id, slot -> publishedPair = id to slot },
                    onOpenDrawingStudio = { openedDrawing = true },
                    writableDriveSlotIndexes = listOf(2)
                )
            }
        }

        composeRule.onNodeWithTag("creations_open_drawing_button").performClick()
        assertTrue(openedDrawing)

        composeRule.onAllNodes(hasScrollAction())[0].performScrollToNode(hasTestTag("publish_creation_cr-1"))
        composeRule.onNodeWithTag("publish_creation_cr-1").performClick()
        assertEquals("cr-1" to 2, publishedPair)

        composeRule.onAllNodes(hasScrollAction())[0].performScrollToNode(hasTestTag("creations_new_button"))
        composeRule.onNodeWithTag("creations_new_button").performClick()
        composeRule.onNodeWithTag("creation_dialog_title").performTextInput("Startup Tone")
        composeRule.onNodeWithTag("creation_format_row")
            .performScrollToNode(hasTestTag("creation_format_wav"))
        composeRule.onNodeWithTag("creation_format_wav").performClick()
        composeRule.onNodeWithTag("creation_dialog_save").performClick()
        assertEquals("Startup Tone", createdTitle)
        assertEquals("wav", createdFormat)
    }

    @Test
    fun localBackupExporter_exportsAndMergesNonDestructively() = runTest {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val db = AciDatabase.getInstance(context)
        db.cachedChatDao().clearAllTurns()
        db.cachedChatDao().clearAllConversations()
        db.cachedMemoryDao().clearAll()
        db.stagedFileDao().clearAll()
        try {
            db.cachedChatDao().upsertConversations(
                listOf(
                    CachedConversationEntity(
                        id = "conv-local-1",
                        title = "Local Persistence Chat",
                        defaultModel = "gemini-3.5-flash-lite",
                        turnCount = 1,
                        lastMessagePreview = "Remember my Namibia goal",
                        archived = false,
                        updatedAtMillis = 5000L
                    )
                )
            )
            db.cachedChatDao().upsertTurn(
                CachedTurnEntity(
                    localId = "turn-local-1",
                    serverTurnId = null,
                    clientMessageId = "cid-1",
                    conversationId = "conv-local-1",
                    role = "User",
                    content = "Remember my Namibia goal",
                    attachedFileNamesJson = "[]",
                    timestampMillis = 5000L,
                    status = "Sent",
                    errorDetail = null,
                    model = null,
                    promptTokens = null,
                    candidatesTokens = null,
                    totalTokens = null,
                    latencyMs = null,
                    sourcesJson = "[]",
                    warningsJson = "[]",
                    savedToDriveFileName = null,
                    evalScore = null,
                    evalVerdict = null,
                    evalFlagsJson = null,
                    evalIssuesJson = null,
                    evalProposalId = null,
                    retrievedMemoryCount = 0,
                    retrievedImagesJson = """[{"id":"wm_99"}]""",
                    toolInvocationsJson = """[{"tool":"images.search"}]"""
                )
            )
            db.cachedMemoryDao().upsert(
                CachedMemoryEntity(
                    id = "mem-local-1",
                    memoryType = "Goal",
                    title = "Zero-Cost Stack",
                    content = "Keep hosting free.",
                    sourceType = "owner",
                    sourceRef = null,
                    confidence = 95,
                    verificationStatus = "Verified",
                    tagsJson = "[\"budget\"]",
                    updatedAtMillis = 5000L,
                    syncedWithCloud = false
                )
            )
            db.stagedFileDao().upsertAll(
                listOf(
                    StagedFileEntity(
                        id = "file-local-1",
                        uriString = "content://example/doc.txt",
                        displayName = "doc.txt",
                        mimeType = "text/plain",
                        sizeBytes = 128L,
                        addedAtMillis = 5000L,
                        syncState = "StagedLocally"
                    )
                )
            )

            val backupJson = LocalBackupExporter.buildBackupJson(context, nowMillis = 9999L)
            assertTrue(backupJson.contains("Local Persistence Chat"))
            assertTrue(backupJson.contains("Zero-Cost Stack"))

            // Add another local conversation, then merge backup -> neither record is deleted
            db.cachedChatDao().upsertConversations(
                listOf(
                    CachedConversationEntity(
                        id = "conv-local-2",
                        title = "Kept Conversation",
                        defaultModel = null,
                        turnCount = 0,
                        lastMessagePreview = null,
                        archived = false,
                        updatedAtMillis = 6000L
                    )
                )
            )

            val merged = LocalBackupExporter.mergeBackupJson(context, backupJson)
            assertEquals(1, merged.conversationsMerged)
            assertEquals(1, merged.turnsMerged)
            assertEquals(1, merged.memoriesMerged)
            assertEquals(1, merged.stagedFilesMerged)

            // Repeated import is idempotent and preserves rich turn metadata
            val mergedAgain = LocalBackupExporter.mergeBackupJson(context, backupJson)
            assertEquals(1, mergedAgain.conversationsMerged)
            val restoredTurn = db.cachedChatDao().getTurnsForConversation("conv-local-1").single()
            assertTrue(restoredTurn.retrievedImagesJson.contains("wm_99"))
            assertTrue(restoredTurn.toolInvocationsJson.contains("images.search"))

            val usage = LocalBackupExporter.inspectStorageUsage(context)
            assertTrue(usage.conversationCount >= 2)
            assertTrue(usage.memoryItemCount >= 1)
            assertTrue(usage.stagedFileCount >= 1)
        } finally {
            db.cachedChatDao().clearAllTurns()
            db.cachedChatDao().clearAllConversations()
            db.cachedMemoryDao().clearAll()
            db.stagedFileDao().clearAll()
        }
    }

    @Test
    fun localBackupExporter_handlesDuplicatesConflictsMissingSectionsAndCorruptedJson() = runTest {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val db = AciDatabase.getInstance(context)
        db.cachedChatDao().clearAllTurns()
        db.cachedChatDao().clearAllConversations()
        db.cachedMemoryDao().clearAll()
        db.stagedFileDao().clearAll()
        try {
            // Seed a NEWER local conversation and memory
            db.cachedChatDao().upsertConversations(
                listOf(
                    CachedConversationEntity(
                        id = "conv-conflict",
                        title = "Newer Local Title",
                        defaultModel = "gemini-3.5-flash-lite",
                        turnCount = 4,
                        lastMessagePreview = "Latest message",
                        archived = false,
                        updatedAtMillis = 20_000L
                    )
                )
            )
            db.cachedMemoryDao().upsert(
                CachedMemoryEntity(
                    id = "mem-conflict",
                    memoryType = "Goal",
                    title = "Newer Memory",
                    content = "Updated content",
                    sourceType = "owner",
                    sourceRef = null,
                    confidence = 99,
                    verificationStatus = "Verified",
                    tagsJson = "[]",
                    updatedAtMillis = 20_000L,
                    syncedWithCloud = true
                )
            )

            // Corrupted JSON and unsupported schema version must fail loudly without mutating DB
            val badJsonFailed = runCatching { LocalBackupExporter.mergeBackupJson(context, "{not valid json") }.isFailure
            assertTrue(badJsonFailed)
            val emptyJsonFailed = runCatching { LocalBackupExporter.mergeBackupJson(context, "   ") }.isFailure
            assertTrue(emptyJsonFailed)
            val badVersionFailed = runCatching {
                LocalBackupExporter.mergeBackupJson(context, """{"schema_version":99}""")
            }.isFailure
            assertTrue(badVersionFailed)

            // Backup with duplicate IDs, older conflicting records, malformed row, and missing optional sections
            val payload = """
                {
                  "schema_version": 1,
                  "conversations": [
                    {"id":"conv-conflict","title":"Stale Backup Title","updatedAtMillis":10000},
                    {"id":"conv-new","title":"Old Dup","updatedAtMillis":5000},
                    {"id":"conv-new","title":"Fresh Dup","updatedAtMillis":15000},
                    {"id":"","title":"Malformed Missing ID"}
                  ],
                  "memory_items": [
                    {"id":"mem-conflict","title":"Stale Memory","content":"Old","updatedAtMillis":9000}
                  ]
                }
            """.trimIndent()

            val result = LocalBackupExporter.mergeBackupJson(context, payload)
            assertEquals(1, result.conversationsMerged)
            assertEquals(0, result.turnsMerged)
            assertEquals(0, result.memoriesMerged)
            assertEquals(0, result.stagedFilesMerged)
            assertEquals(2, result.conflictsSkippedNewerKept)
            assertEquals(1, result.duplicatesIgnored)
            assertEquals(1, result.malformedRowsSkipped)

            // Verify newer local records were NOT overwritten by stale backup
            assertEquals("Newer Local Title", db.cachedChatDao().getConversation("conv-conflict")?.title)
            assertEquals("Fresh Dup", db.cachedChatDao().getConversation("conv-new")?.title)
        } finally {
            db.cachedChatDao().clearAllTurns()
            db.cachedChatDao().clearAllConversations()
            db.cachedMemoryDao().clearAll()
            db.stagedFileDao().clearAll()
        }
    }

    @Test
    fun newExecutionAndDiscoveryDtos_deserializeCorrectly() {
        val dueJson = """
            {"report":{"recovered_stale_leases":1,"selected_count":3,"completed_count":2,"failed_count":0,"retry_scheduled_count":1,"skipped_count":0}}
        """.trimIndent()
        val due = moshi.adapter(RunDueTasksResponseDto::class.java).fromJson(dueJson)!!
        assertEquals(1, due.report.recoveredStaleLeases)
        assertEquals(2, due.report.completedCount)
        assertEquals(1, due.report.retryScheduledCount)

        val discJson = """
            {"resources":[{"id":"github-pages","name":"GitHub Pages","category":"hosting","zero_cost_tier":true,"pricing_note":"Free for public repos","namibia_notes":"Works globally","requires_approval":true,"capabilities":["static_site"],"limitations":"Static only"}]}
        """.trimIndent()
        val disc = moshi.adapter(DiscoverResourcesResponseDto::class.java).fromJson(discJson)!!
        assertEquals(1, disc.resources.size)
        assertTrue(disc.resources[0].zeroCostTier)
        assertEquals("Static only", disc.resources[0].limitations)
    }
}
