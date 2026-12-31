package com.example

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.OwnerAuthState
import com.example.core.model.OwnerProfile
import com.example.ui.screens.SettingsScreen
import com.example.ui.theme.AciTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SettingsAuthComposeTest {

    @get:Rule
    val composeRule = createComposeRule()

    private fun scrollToTag(tag: String) {
        composeRule.onNodeWithTag("settings_list").performScrollToNode(hasTestTag(tag))
    }

    private fun assertEditableTextEquals(tag: String, expected: String) {
        val masked = "\u2022".repeat(expected.length)
        scrollToTag(tag)
        composeRule.onNodeWithTag(tag)
            .assert(
                SemanticsMatcher("EditableText matches expected or password-masked length") { node ->
                    val actual = node.config.getOrNull(SemanticsProperties.EditableText)?.text
                    if (SemanticsProperties.Password in node.config) {
                        actual == masked || actual == expected
                    } else {
                        actual == expected
                    }
                }
            )
    }

    private fun assertPasswordMasked(tag: String) {
        scrollToTag(tag)
        composeRule.onNodeWithTag(tag)
            .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
    }

    private fun assertMinTouchTarget48dp(tag: String) {
        scrollToTag(tag)
        composeRule.onNodeWithTag(tag)
            .assertWidthIsAtLeast(48.dp)
            .assertHeightIsAtLeast(48.dp)
    }

    @Test
    fun `bootstrapSecret and passwords do not clear prematurely and clear on failure modeSwitch and dispose`() {
        var authState by mutableStateOf<OwnerAuthState>(OwnerAuthState.SignedOut)
        var showSettings by mutableStateOf(true)
        val submittedBootstrapSecret = AtomicReference<String?>(null)
        val submittedLoginPassword = AtomicReference<String?>(null)

        composeRule.setContent {
            AciTheme {
                if (showSettings) {
                    SettingsScreen(
                        settings = AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev"),
                        connectionState = BackendConnectionState.SavedUnverified("https://aci.stassenaci.workers.dev"),
                        ownerAuthState = authState,
                        networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                        backgroundTasks = emptyList(),
                        stagedFileCount = 0,
                        onSaveWorkerUrl = {},
                        onTestConnection = {},
                        onLoginOwner = { _, password, _ ->
                            submittedLoginPassword.set(password)
                            authState = OwnerAuthState.Authenticating
                        },
                        onBootstrapOwner = { _, _, _, secret ->
                            submittedBootstrapSecret.set(secret)
                            authState = OwnerAuthState.Authenticating
                        },
                        onClearAuthError = {
                            if (authState is OwnerAuthState.Error) {
                                authState = OwnerAuthState.SignedOut
                            }
                        },
                        onUpdateTimeout = {},
                        onToggleAutoProbe = {},
                        onToggleDiagnosticLogs = {},
                        onClearCompletedTasks = {},
                        onClearStagedFiles = {}
                    )
                }
            }
        }

        assertMinTouchTarget48dp("auth_mode_login")
        assertMinTouchTarget48dp("auth_mode_bootstrap")
        assertPasswordMasked("auth_login_password_input")
        assertMinTouchTarget48dp("auth_login_submit_button")

        // Switch to First-Time Setup and enter values
        scrollToTag("auth_mode_bootstrap")
        composeRule.onNodeWithTag("auth_mode_bootstrap").performClick()
        scrollToTag("auth_bootstrap_email_input")
        composeRule.onNodeWithTag("auth_bootstrap_email_input").performTextInput("owner@aci.example")
        scrollToTag("auth_bootstrap_password_input")
        composeRule.onNodeWithTag("auth_bootstrap_password_input").performTextInput("super-long-passphrase")
        scrollToTag("auth_bootstrap_secret_input")
        composeRule.onNodeWithTag("auth_bootstrap_secret_input").performTextInput("bootstrap-secret-abc")

        assertPasswordMasked("auth_bootstrap_password_input")
        assertPasswordMasked("auth_bootstrap_secret_input")
        assertMinTouchTarget48dp("auth_bootstrap_submit_button")

        // Verify all required values reached Compose state before submitting.
        assertEditableTextEquals("auth_bootstrap_password_input", "super-long-passphrase")
        assertEditableTextEquals("auth_bootstrap_secret_input", "bootstrap-secret-abc")
        scrollToTag("auth_bootstrap_submit_button")
        composeRule.onNodeWithTag("auth_bootstrap_submit_button").assertIsEnabled()

        // Submit -> enters Authenticating; bootstrapSecret and password remain populated while in flight
        composeRule.onNodeWithTag("auth_bootstrap_submit_button").performClick()
        composeRule.waitForIdle()
        assertEquals("bootstrap-secret-abc", submittedBootstrapSecret.get())
        assertEditableTextEquals("auth_bootstrap_password_input", "super-long-passphrase")
        assertEditableTextEquals("auth_bootstrap_secret_input", "bootstrap-secret-abc")

        // Failure with OWNER_ALREADY_EXISTS clears bootstrapSecret & setupPassword
        authState = OwnerAuthState.Error(
            code = "OWNER_ALREADY_EXISTS",
            message = "Owner account is already initialized. Switch to Sign In."
        )
        composeRule.waitForIdle()
        scrollToTag("auth_error_banner")
        composeRule.onNodeWithTag("auth_error_banner").assertIsDisplayed()
        assertEditableTextEquals("auth_bootstrap_secret_input", "")
        assertEditableTextEquals("auth_bootstrap_password_input", "")
        assertEditableTextEquals("auth_bootstrap_secret_input", "")
        assertMinTouchTarget48dp("auth_switch_to_login_button")

        // Switch to Sign In via OWNER_ALREADY_EXISTS action
        scrollToTag("auth_switch_to_login_button")
        composeRule.onNodeWithTag("auth_switch_to_login_button").performClick()
        composeRule.waitForIdle()
        scrollToTag("auth_login_password_input")
        composeRule.onNodeWithTag("auth_login_password_input").performTextInput("wrong-password-123")
        scrollToTag("auth_login_submit_button")
        composeRule.onNodeWithTag("auth_login_submit_button").performClick()
        composeRule.waitForIdle()
        assertEquals("wrong-password-123", submittedLoginPassword)
        assertEditableTextEquals("auth_login_password_input", "wrong-password-123")

        // Failed login clears loginPassword
        authState = OwnerAuthState.Error(code = "INVALID_CREDENTIALS", message = "Invalid email or password.")
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_login_password_input", "")

        // Mode switch clears unsubmitted loginPassword
        scrollToTag("auth_login_password_input")
        composeRule.onNodeWithTag("auth_login_password_input").performTextInput("typed-before-switch")
        scrollToTag("auth_mode_bootstrap")
        composeRule.onNodeWithTag("auth_mode_bootstrap").performClick()
        scrollToTag("auth_mode_login")
        composeRule.onNodeWithTag("auth_mode_login").performClick()
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_login_password_input", "")

        // Successful login clears sensitive inputs when transitioning to Authenticated
        scrollToTag("auth_login_password_input")
        composeRule.onNodeWithTag("auth_login_password_input").performTextInput("correct-password-123")
        scrollToTag("auth_login_submit_button")
        composeRule.onNodeWithTag("auth_login_submit_button").performClick()
        composeRule.waitForIdle()
        authState = OwnerAuthState.Authenticated(
            owner = OwnerProfile("own-1", "owner@aci.example", "ACI Owner"),
            expiresAtMillis = 1_800_000_000_000L
        )
        composeRule.waitForIdle()
        scrollToTag("auth_verify_session_button")
        composeRule.onNodeWithTag("auth_verify_session_button").assertIsDisplayed()
        scrollToTag("auth_logout_button")
        composeRule.onNodeWithTag("auth_logout_button").assertIsDisplayed()
        assertMinTouchTarget48dp("auth_verify_session_button")
        assertMinTouchTarget48dp("auth_logout_button")

        // Returning to SignedOut confirms sensitive login password was cleared
        authState = OwnerAuthState.SignedOut
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_login_password_input", "")

        // Leaving Settings screen clears sensitive state and does not survive re-mounting
        scrollToTag("auth_login_password_input")
        composeRule.onNodeWithTag("auth_login_password_input").performTextInput("secret-before-leave")
        showSettings = false
        composeRule.waitForIdle()
        showSettings = true
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_login_password_input", "")
    }

    @Test
    fun `cancellation transition from Authenticating to SignedOut and re-mount after bootstrap input clear all secrets`() {
        var authState by mutableStateOf<OwnerAuthState>(OwnerAuthState.SignedOut)
        var showSettings by mutableStateOf(true)

        composeRule.setContent {
            AciTheme {
                if (showSettings) {
                    SettingsScreen(
                        settings = AciSettings(workerBaseUrl = "https://aci.stassenaci.workers.dev"),
                        connectionState = BackendConnectionState.SavedUnverified("https://aci.stassenaci.workers.dev"),
                        ownerAuthState = authState,
                        networkStatus = DeviceNetworkStatus.Online("Wi-Fi"),
                        backgroundTasks = emptyList(),
                        stagedFileCount = 0,
                        onSaveWorkerUrl = {},
                        onTestConnection = {},
                        onLoginOwner = { _, _, _ -> authState = OwnerAuthState.Authenticating },
                        onBootstrapOwner = { _, _, _, _ -> authState = OwnerAuthState.Authenticating },
                        onUpdateTimeout = {},
                        onToggleAutoProbe = {},
                        onToggleDiagnosticLogs = {},
                        onClearCompletedTasks = {},
                        onClearStagedFiles = {}
                    )
                }
            }
        }

        // Bootstrap Authenticating -> cancelled back to SignedOut clears password and bootstrap secret
        scrollToTag("auth_mode_bootstrap")
        composeRule.onNodeWithTag("auth_mode_bootstrap").performClick()
        scrollToTag("auth_bootstrap_email_input")
        composeRule.onNodeWithTag("auth_bootstrap_email_input").performTextInput("owner@aci.example")
        scrollToTag("auth_bootstrap_password_input")
        composeRule.onNodeWithTag("auth_bootstrap_password_input").performTextInput("super-long-passphrase")
        scrollToTag("auth_bootstrap_secret_input")
        composeRule.onNodeWithTag("auth_bootstrap_secret_input").performTextInput("bootstrap-secret-xyz")
        scrollToTag("auth_bootstrap_submit_button")
        composeRule.onNodeWithTag("auth_bootstrap_submit_button").performClick()
        composeRule.waitForIdle()

        assertEditableTextEquals("auth_bootstrap_password_input", "super-long-passphrase")
        assertEditableTextEquals("auth_bootstrap_secret_input", "bootstrap-secret-xyz")

        // Cancellation resets state to SignedOut
        authState = OwnerAuthState.SignedOut
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_bootstrap_password_input", "")
        assertEditableTextEquals("auth_bootstrap_secret_input", "")

        // Unsubmitted bootstrap secret/password also do not survive dispose & re-mount
        scrollToTag("auth_bootstrap_password_input")
        composeRule.onNodeWithTag("auth_bootstrap_password_input").performTextInput("unsaved-long-passphrase")
        scrollToTag("auth_bootstrap_secret_input")
        composeRule.onNodeWithTag("auth_bootstrap_secret_input").performTextInput("unsaved-boot-secret")
        showSettings = false
        composeRule.waitForIdle()
        showSettings = true
        composeRule.waitForIdle()

        scrollToTag("auth_mode_bootstrap")
        composeRule.onNodeWithTag("auth_mode_bootstrap").performClick()
        composeRule.waitForIdle()
        assertEditableTextEquals("auth_bootstrap_password_input", "")
        assertEditableTextEquals("auth_bootstrap_secret_input", "")
    }
}
