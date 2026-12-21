package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.core.model.BackendConnectionState
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveSlotStatus
import com.example.ui.screens.StorageScreen
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class StorageDriveSetupTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun `unconfigured Worker opens setup guidance without starting a doomed OAuth request`() {
        var oauthStarts = 0
        var settingsNavigations = 0
        val slots = (1..5).map { index ->
            DriveAccountSlot(
                slotIndex = index,
                slotCode = "DRV-0$index",
                linkedEmail = null,
                displayLabel = "Drive Slot $index",
                status = DriveSlotStatus.Unlinked,
                statusNote = "Not connected"
            )
        }

        composeRule.setContent {
            AciTheme {
                StorageScreen(
                    driveSlots = slots,
                    connectionState = BackendConnectionState.NotConfigured,
                    onInitiateSlotLink = { oauthStarts++ },
                    onNavigateToSettings = { settingsNavigations++ }
                )
            }
        }

        composeRule.onNodeWithTag("drive_slot_link_1")
            .performScrollTo()
            .performClick()

        composeRule.onNodeWithTag("dialog_go_settings").assertIsDisplayed()
        assertEquals("OAuth must not start before the Worker URL is configured", 0, oauthStarts)

        composeRule.onNodeWithTag("dialog_go_settings").performClick()
        assertEquals(1, settingsNavigations)
        assertEquals(0, oauthStarts)
    }
}
