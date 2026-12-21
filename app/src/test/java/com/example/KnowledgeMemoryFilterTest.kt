package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.core.model.BackendConnectionState
import com.example.core.model.MemoryLayer
import com.example.ui.MemoryTelemetryState
import com.example.ui.MemoryWorkspaceState
import com.example.ui.screens.KnowledgeScreen
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class KnowledgeMemoryFilterTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun selectingMemoryLayerPassesFilterToSearchAndClearRestoresAllLayers() {
        val searches = mutableListOf<Pair<String, MemoryLayer?>>()

        composeRule.setContent {
            AciTheme {
                KnowledgeScreen(
                    connectionState = BackendConnectionState.Connected(
                        endpointUrl = "https://aci.example.workers.dev",
                        latencyMs = 12L,
                        workerVersion = "test",
                        d1Ready = true,
                        r2Ready = false,
                        checkedAtMillis = 1L
                    ),
                    memoryState = MemoryTelemetryState(),
                    workspaceState = MemoryWorkspaceState(),
                    stagedFileCount = 0,
                    sessionTurnCount = 0,
                    onRefreshMemory = {},
                    onSearchMemory = { query, layer -> searches += query to layer },
                    onSaveMemoryRecord = { _, _, _, _ -> },
                    onDeleteMemoryRecord = {},
                    onNavigateToSettings = {}
                )
            }
        }

        composeRule.onNodeWithText("All memory layers").performClick()
        composeRule.onNodeWithText("Episodic Timeline").performClick()
        composeRule.onNodeWithText("Search").performClick()
        assertEquals(MemoryLayer.Episodic, searches.last().second)

        composeRule.onNodeWithText("Clear").performClick()
        assertEquals("", searches.last().first)
        assertEquals(null, searches.last().second)
        composeRule.onNodeWithText("All memory layers").assertIsDisplayed()
    }
}
