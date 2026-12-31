package com.example.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.NetworkCheck
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import android.content.Intent
import android.widget.Toast
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import com.example.core.data.LocalBackupExporter
import com.example.core.data.LocalStorageUsageReport
import com.example.core.device.DeviceCapabilityInspector
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.OwnerAuthState
import com.example.core.model.TaskStatus
import com.example.core.update.AppUpdateUiState
import com.example.core.update.UpdatePhase
import kotlinx.coroutines.launch
import com.example.ui.components.VoiceIdentityCard
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalHairlineSubtle
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class OwnerAuthFormMode {
    SignIn,
    FirstTimeSetup
}

@Composable
fun SettingsScreen(
    settings: AciSettings,
    connectionState: BackendConnectionState,
    ownerAuthState: OwnerAuthState = OwnerAuthState.SignedOut,
    networkStatus: DeviceNetworkStatus,
    backgroundTasks: List<BackgroundTask>,
    stagedFileCount: Int,
    onSaveWorkerUrl: (String) -> Unit,
    onTestConnection: (String) -> Unit,
    onLoginOwner: (email: String, password: String, deviceLabel: String?) -> Unit = { _, _, _ -> },
    onBootstrapOwner: (email: String, displayName: String, password: String, bootstrapSecret: String) -> Unit = { _, _, _, _ -> },
    onVerifyOwnerSession: () -> Unit = {},
    onLogoutOwner: () -> Unit = {},
    onClearAuthError: () -> Unit = {},
    onUpdateTimeout: (Int) -> Unit,
    onToggleAutoProbe: (Boolean) -> Unit,
    onToggleDiagnosticLogs: (Boolean) -> Unit,
    onClearCompletedTasks: () -> Unit,
    onClearStagedFiles: () -> Unit,
    appUpdateState: AppUpdateUiState = AppUpdateUiState(),
    onCheckForUpdates: () -> Unit = {},
    onDownloadUpdate: () -> Unit = {},
    onCancelUpdateDownload: () -> Unit = {},
    onRetryUpdate: () -> Unit = {},
    onInstallVerifiedUpdate: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    var urlInput by rememberSaveable { mutableStateOf(settings.workerBaseUrl) }
    var hasInitializedFromStore by rememberSaveable { mutableStateOf(settings.workerBaseUrl.isNotBlank()) }

    LaunchedEffect(settings.workerBaseUrl) {
        if (!hasInitializedFromStore && settings.workerBaseUrl.isNotBlank()) {
            urlInput = settings.workerBaseUrl
            hasInitializedFromStore = true
        }
    }

    Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
                .testTag("settings_list")
        ) {
            item(key = "settings_backend_endpoint") {
                AciCard(elevated = true) {
                    Text(
                        text = "Cloudflare Worker Backend",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Configure the HTTPS base URL for your independent Cloudflare Workers + D1 + R2 runtime.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )

                    Spacer(modifier = Modifier.height(14.dp))

                    OutlinedTextField(
                        value = urlInput,
                        onValueChange = { urlInput = it },
                        label = { Text("Worker HTTPS Base URL") },
                        placeholder = { Text("https://aci.stassenaci.workers.dev") },
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = CharcoalSurface,
                            unfocusedContainerColor = CharcoalSurface,
                            focusedBorderColor = AciBluePrimary,
                            unfocusedBorderColor = CharcoalHairline,
                            focusedTextColor = MaterialTheme.colorScheme.onBackground,
                            unfocusedTextColor = MaterialTheme.colorScheme.onBackground
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("settings_worker_url_input")
                    )

                    Spacer(modifier = Modifier.height(12.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(
                            onClick = { onSaveWorkerUrl(urlInput) },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = AciBluePrimary,
                                contentColor = MaterialTheme.colorScheme.onPrimary
                            ),
                            modifier = Modifier
                                .weight(1f)
                                .minimumInteractiveComponentSize()
                                .testTag("settings_save_probe_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.NetworkCheck,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Save & Probe")
                        }

                        OutlinedButton(
                            onClick = {
                                urlInput = ""
                                onSaveWorkerUrl("")
                            },
                            border = BorderStroke(1.dp, CharcoalHairline),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("settings_clear_url_button")
                        ) {
                            Text("Clear")
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    BackendProbeResultBox(
                        connectionState = connectionState,
                        networkStatus = networkStatus,
                        onRetryProbe = { onTestConnection(urlInput) }
                    )
                }
            }

            item(key = "settings_owner_auth") {
                OwnerAuthenticationCard(
                    ownerAuthState = ownerAuthState,
                    workerUrlConfigured = settings.workerBaseUrl.isNotBlank(),
                    onLoginOwner = onLoginOwner,
                    onBootstrapOwner = onBootstrapOwner,
                    onVerifyOwnerSession = onVerifyOwnerSession,
                    onLogoutOwner = onLogoutOwner,
                    onClearAuthError = onClearAuthError
                )
            }

            item(key = "settings_self_update") {
                AppSelfUpdateCard(
                    state = appUpdateState,
                    onCheckForUpdates = onCheckForUpdates,
                    onDownloadUpdate = onDownloadUpdate,
                    onCancelDownload = onCancelUpdateDownload,
                    onRetry = onRetryUpdate,
                    onInstallVerified = onInstallVerifiedUpdate
                )
            }

            item(key = "settings_controls") {
                AciCard {
                    Text(
                        text = "Runtime & Connection Controls",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(10.dp))

                    Text(
                        text = "HTTP Request Timeout",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        listOf(10, 15, 30, 60).forEach { seconds ->
                            val selected = settings.timeoutSeconds == seconds
                            FilterChip(
                                selected = selected,
                                onClick = { onUpdateTimeout(seconds) },
                                label = { Text("${seconds}s") },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = AciBlueContainer,
                                    selectedLabelColor = AciBlueBright,
                                    containerColor = CharcoalSurface,
                                    labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                                ),
                                border = BorderStroke(
                                    1.dp,
                                    if (selected) AciBluePrimary.copy(alpha = 0.6f) else CharcoalHairline
                                ),
                                modifier = Modifier.testTag("timeout_chip_$seconds")
                            )
                        }
                    }

                    HorizontalDivider(
                        color = CharcoalHairlineSubtle,
                        modifier = Modifier.padding(vertical = 12.dp)
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Auto-probe Worker on launch",
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Text(
                                text = "Run GET /v1/health at startup when URL is saved",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = settings.autoProbeOnLaunch,
                            onCheckedChange = onToggleAutoProbe,
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                                checkedTrackColor = AciBluePrimary
                            ),
                            modifier = Modifier.testTag("switch_auto_probe")
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Record background task diagnostics",
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Text(
                                text = "Keep recent task status entries below",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = settings.diagnosticLogsEnabled,
                            onCheckedChange = onToggleDiagnosticLogs,
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                                checkedTrackColor = AciBluePrimary
                            ),
                            modifier = Modifier.testTag("switch_diagnostics")
                        )
                    }
                }
            }

            item(key = "settings_security_posture") {
                AciCard {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Security,
                            contentDescription = null,
                            tint = StatusVerified
                        )
                        Text(
                            text = "Security & Credential Posture",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "• No passwords, bootstrap secrets, or OAuth client secrets are stored in this APK.\n• Session tokens are encrypted with Android Keystore AES-256-GCM and excluded from device backups.\n• Only HTTPS endpoints are accepted for Cloudflare Worker routing.\n• Local Room staging stores only Android SAF document URIs and metadata ($stagedFileCount file(s)).",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (stagedFileCount > 0) {
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = onClearStagedFiles,
                            border = BorderStroke(1.dp, CharcoalHairline),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("settings_clear_staged_files")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.DeleteSweep,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("Clear $stagedFileCount Staged File(s)")
                        }
                    }
                }
            }

            item(key = "settings_local_storage_resources") {
                LocalStorageAndResourcesCard()
            }

            if (settings.diagnosticLogsEnabled) {
                item(key = "settings_task_log_header") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "BACKGROUND TASK LOG (${backgroundTasks.size})",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (backgroundTasks.isNotEmpty()) {
                            TextButton(
                                onClick = onClearCompletedTasks,
                                modifier = Modifier.testTag("clear_task_log_button")
                            ) {
                                Text("Clear Completed")
                            }
                        }
                    }
                }

                if (backgroundTasks.isEmpty()) {
                    item(key = "settings_tasks_empty") {
                        AciCard {
                            Text(
                                text = "No background tasks recorded in this session yet.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                } else {
                    items(backgroundTasks, key = { it.id }) { task ->
                        TaskLogRow(task = task)
                    }
                }
            }
            item(key = "settings_voice_identity") { VoiceIdentityCard() }

        }
    }
}

@Composable
private fun OwnerAuthenticationCard(
    ownerAuthState: OwnerAuthState,
    workerUrlConfigured: Boolean,
    onLoginOwner: (email: String, password: String, deviceLabel: String?) -> Unit,
    onBootstrapOwner: (email: String, displayName: String, password: String, bootstrapSecret: String) -> Unit,
    onVerifyOwnerSession: () -> Unit,
    onLogoutOwner: () -> Unit,
    onClearAuthError: () -> Unit
) {
    var mode by rememberSaveable { mutableStateOf(OwnerAuthFormMode.SignIn) }
    var loginEmail by rememberSaveable { mutableStateOf("") }
    var loginPassword by remember { mutableStateOf("") }
    var loginPasswordVisible by remember { mutableStateOf(false) }
    var deviceLabel by rememberSaveable { mutableStateOf("") }

    var setupEmail by rememberSaveable { mutableStateOf("") }
    var setupDisplayName by rememberSaveable { mutableStateOf("") }
    var setupPassword by remember { mutableStateOf("") }
    var setupPasswordVisible by remember { mutableStateOf(false) }
    var bootstrapSecret by remember { mutableStateOf("") }
    var bootstrapSecretVisible by remember { mutableStateOf(false) }

    var awaitingBootstrapResult by remember { mutableStateOf(false) }
    var sawBootstrapAuthenticating by remember { mutableStateOf(false) }
    var initialBootstrapStateAtSubmit by remember { mutableStateOf<OwnerAuthState?>(null) }

    var awaitingLoginResult by remember { mutableStateOf(false) }
    var sawLoginAuthenticating by remember { mutableStateOf(false) }
    var initialLoginStateAtSubmit by remember { mutableStateOf<OwnerAuthState?>(null) }

    fun clearBootstrapSecrets() {
        bootstrapSecret = ""
        bootstrapSecretVisible = false
        setupPassword = ""
        setupPasswordVisible = false
        awaitingBootstrapResult = false
        sawBootstrapAuthenticating = false
        initialBootstrapStateAtSubmit = null
    }

    fun clearLoginSecrets() {
        loginPassword = ""
        loginPasswordVisible = false
        awaitingLoginResult = false
        sawLoginAuthenticating = false
        initialLoginStateAtSubmit = null
    }

    fun clearAllSensitiveInputs() {
        clearBootstrapSecrets()
        clearLoginSecrets()
    }

    val isAuthenticating = ownerAuthState is OwnerAuthState.Authenticating

    LaunchedEffect(ownerAuthState, awaitingBootstrapResult) {
        if (awaitingBootstrapResult) {
            when (ownerAuthState) {
                is OwnerAuthState.Authenticating -> {
                    sawBootstrapAuthenticating = true
                }
                is OwnerAuthState.Authenticated -> {
                    clearBootstrapSecrets()
                }
                is OwnerAuthState.Error,
                is OwnerAuthState.SignedOut -> {
                    if (sawBootstrapAuthenticating || ownerAuthState !== initialBootstrapStateAtSubmit) {
                        clearBootstrapSecrets()
                    }
                }
            }
        }
    }

    LaunchedEffect(ownerAuthState, awaitingLoginResult) {
        if (awaitingLoginResult) {
            when (ownerAuthState) {
                is OwnerAuthState.Authenticating -> {
                    sawLoginAuthenticating = true
                }
                is OwnerAuthState.Authenticated -> {
                    clearLoginSecrets()
                }
                is OwnerAuthState.Error,
                is OwnerAuthState.SignedOut -> {
                    if (sawLoginAuthenticating || ownerAuthState !== initialLoginStateAtSubmit) {
                        clearLoginSecrets()
                    }
                }
            }
        }
    }

    LaunchedEffect(ownerAuthState) {
        if (ownerAuthState is OwnerAuthState.Authenticated) {
            clearAllSensitiveInputs()
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            clearAllSensitiveInputs()
        }
    }

    val textFieldColors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = CharcoalSurface,
        unfocusedContainerColor = CharcoalSurface,
        focusedBorderColor = AciBluePrimary,
        unfocusedBorderColor = CharcoalHairline,
        focusedTextColor = MaterialTheme.colorScheme.onBackground,
        unfocusedTextColor = MaterialTheme.colorScheme.onBackground
    )

    val (pillLabel, dotColor, pillBg, pillFg) = when (ownerAuthState) {
        is OwnerAuthState.Authenticated -> listOf("SIGNED IN", StatusVerified, StatusVerifiedContainer, StatusVerified)
        is OwnerAuthState.Authenticating -> listOf("CONNECTING", AciBluePrimary, AciBlueContainer, AciBlueBright)
        is OwnerAuthState.Error -> listOf("AUTH ERROR", StatusError, StatusErrorContainer, StatusError)
        is OwnerAuthState.SignedOut -> listOf("SIGNED OUT", StatusIdle, StatusIdleContainer, MaterialTheme.colorScheme.onSurfaceVariant)
    }

    AciCard(
        elevated = true,
        modifier = Modifier.testTag("settings_owner_auth_card")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Owner Authentication",
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "Single-owner session secured with Android Keystore AES-GCM.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            StatusPill(
                label = pillLabel as String,
                dotColor = dotColor as androidx.compose.ui.graphics.Color,
                containerColor = pillBg as androidx.compose.ui.graphics.Color,
                contentColor = pillFg as androidx.compose.ui.graphics.Color
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        if (ownerAuthState is OwnerAuthState.Authenticated) {
            val expiryText = remember(ownerAuthState.expiresAtMillis) {
                SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault())
                    .format(Date(ownerAuthState.expiresAtMillis))
            }

            Surface(
                color = CharcoalSurface,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, CharcoalHairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = ownerAuthState.owner.displayName,
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground,
                        modifier = Modifier.testTag("auth_owner_display_name")
                    )
                    Text(
                        text = ownerAuthState.owner.email,
                        style = MaterialTheme.typography.bodyMedium,
                        color = AciBlueBright,
                        modifier = Modifier.testTag("auth_owner_email")
                    )
                    Text(
                        text = "Session expires: $expiryText",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.testTag("auth_session_expiry")
                    )
                    if (!ownerAuthState.sessionId.isNullOrBlank()) {
                        Text(
                            text = "Verified session ID: ${ownerAuthState.sessionId}",
                            style = MaterialTheme.typography.labelSmall,
                            color = StatusVerified,
                            modifier = Modifier.testTag("auth_session_id")
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedButton(
                    onClick = onVerifyOwnerSession,
                    enabled = workerUrlConfigured,
                    border = BorderStroke(1.dp, CharcoalHairline),
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("auth_verify_session_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.VerifiedUser,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Verify Session")
                }

                Button(
                    onClick = onLogoutOwner,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = StatusErrorContainer,
                        contentColor = StatusError
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("auth_logout_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.Logout,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Sign Out")
                }
            }
        } else {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                FilterChip(
                    selected = mode == OwnerAuthFormMode.SignIn,
                    onClick = {
                        if (mode != OwnerAuthFormMode.SignIn) {
                            clearAllSensitiveInputs()
                            mode = OwnerAuthFormMode.SignIn
                        }
                        onClearAuthError()
                    },
                    label = { Text("Sign In") },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = AciBlueContainer,
                        selectedLabelColor = AciBlueBright,
                        containerColor = CharcoalSurface,
                        labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                    ),
                    border = BorderStroke(
                        1.dp,
                        if (mode == OwnerAuthFormMode.SignIn) AciBluePrimary.copy(alpha = 0.6f) else CharcoalHairline
                    ),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("auth_mode_login")
                )

                FilterChip(
                    selected = mode == OwnerAuthFormMode.FirstTimeSetup,
                    onClick = {
                        if (mode != OwnerAuthFormMode.FirstTimeSetup) {
                            clearAllSensitiveInputs()
                            mode = OwnerAuthFormMode.FirstTimeSetup
                        }
                        onClearAuthError()
                    },
                    label = { Text("First-Time Setup") },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = AciBlueContainer,
                        selectedLabelColor = AciBlueBright,
                        containerColor = CharcoalSurface,
                        labelColor = MaterialTheme.colorScheme.onSurfaceVariant
                    ),
                    border = BorderStroke(
                        1.dp,
                        if (mode == OwnerAuthFormMode.FirstTimeSetup) AciBluePrimary.copy(alpha = 0.6f) else CharcoalHairline
                    ),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("auth_mode_bootstrap")
                )
            }

            if (ownerAuthState is OwnerAuthState.Error) {
                Spacer(modifier = Modifier.height(10.dp))
                Surface(
                    color = StatusErrorContainer,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, StatusError.copy(alpha = 0.45f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_error_banner")
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = ownerAuthState.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusError
                        )
                        if (ownerAuthState.code == "OWNER_ALREADY_EXISTS") {
                            TextButton(
                                onClick = {
                                    if (setupEmail.isNotBlank() && loginEmail.isBlank()) {
                                        loginEmail = setupEmail.trim()
                                    }
                                    clearAllSensitiveInputs()
                                    mode = OwnerAuthFormMode.SignIn
                                    onClearAuthError()
                                },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("auth_switch_to_login_button")
                            ) {
                                Text("Switch to Sign In", color = AciBlueBright)
                            }
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            if (mode == OwnerAuthFormMode.SignIn) {
                OutlinedTextField(
                    value = loginEmail,
                    onValueChange = { loginEmail = it },
                    label = { Text("Owner Email") },
                    placeholder = { Text("owner@example.com") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Email,
                        imeAction = ImeAction.Next
                    ),
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_login_email_input")
                )

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = loginPassword,
                    onValueChange = { loginPassword = it },
                    label = { Text("Password") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    visualTransformation = if (loginPasswordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Password,
                        imeAction = ImeAction.Next
                    ),
                    trailingIcon = {
                        IconButton(
                            onClick = { loginPasswordVisible = !loginPasswordVisible },
                            modifier = Modifier.minimumInteractiveComponentSize()
                        ) {
                            Icon(
                                imageVector = if (loginPasswordVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                contentDescription = if (loginPasswordVisible) "Hide password" else "Show password"
                            )
                        }
                    },
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_login_password_input")
                )

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = deviceLabel,
                    onValueChange = { deviceLabel = it },
                    label = { Text("Device Label (optional)") },
                    placeholder = { Text("Pixel 9 Pro") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_login_device_input")
                )

                Spacer(modifier = Modifier.height(12.dp))

                Button(
                    onClick = {
                        initialLoginStateAtSubmit = ownerAuthState
                        sawLoginAuthenticating = ownerAuthState is OwnerAuthState.Authenticating
                        awaitingLoginResult = true
                        onLoginOwner(
                            loginEmail,
                            loginPassword,
                            deviceLabel.trim().takeIf { it.isNotEmpty() }
                        )
                    },
                    enabled = !isAuthenticating && workerUrlConfigured && loginEmail.isNotBlank() && loginPassword.isNotEmpty(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = AciBluePrimary,
                        contentColor = MaterialTheme.colorScheme.onPrimary
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .minimumInteractiveComponentSize()
                        .testTag("auth_login_submit_button")
                ) {
                    if (isAuthenticating) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                        Spacer(modifier = Modifier.size(8.dp))
                        Text("Signing In...")
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.Lock,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Sign In")
                    }
                }
            } else {
                OutlinedTextField(
                    value = setupEmail,
                    onValueChange = { setupEmail = it },
                    label = { Text("Owner Email") },
                    placeholder = { Text("owner@example.com") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Email,
                        imeAction = ImeAction.Next
                    ),
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_bootstrap_email_input")
                )

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = setupDisplayName,
                    onValueChange = { setupDisplayName = it },
                    label = { Text("Display Name") },
                    placeholder = { Text("ACI Owner") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_bootstrap_display_name_input")
                )

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = setupPassword,
                    onValueChange = { setupPassword = it },
                    label = { Text("Password (min 12 chars)") },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    visualTransformation = if (setupPasswordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Password,
                        imeAction = ImeAction.Next
                    ),
                    trailingIcon = {
                        IconButton(
                            onClick = { setupPasswordVisible = !setupPasswordVisible },
                            modifier = Modifier.minimumInteractiveComponentSize()
                        ) {
                            Icon(
                                imageVector = if (setupPasswordVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                contentDescription = if (setupPasswordVisible) "Hide password" else "Show password"
                            )
                        }
                    },
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_bootstrap_password_input")
                )

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = bootstrapSecret,
                    onValueChange = { bootstrapSecret = it },
                    label = { Text("Worker Bootstrap Secret") },
                    supportingText = {
                        Text(
                            text = "Held in memory only during setup and cleared immediately after submission.",
                            style = MaterialTheme.typography.labelSmall
                        )
                    },
                    singleLine = true,
                    enabled = !isAuthenticating,
                    visualTransformation = if (bootstrapSecretVisible) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Password,
                        imeAction = ImeAction.Done
                    ),
                    trailingIcon = {
                        IconButton(
                            onClick = { bootstrapSecretVisible = !bootstrapSecretVisible },
                            modifier = Modifier.minimumInteractiveComponentSize()
                        ) {
                            Icon(
                                imageVector = if (bootstrapSecretVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                contentDescription = if (bootstrapSecretVisible) "Hide bootstrap secret" else "Show bootstrap secret"
                            )
                        }
                    },
                    colors = textFieldColors,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("auth_bootstrap_secret_input")
                )

                Spacer(modifier = Modifier.height(12.dp))

                Button(
                    onClick = {
                        initialBootstrapStateAtSubmit = ownerAuthState
                        sawBootstrapAuthenticating = ownerAuthState is OwnerAuthState.Authenticating
                        awaitingBootstrapResult = true
                        onBootstrapOwner(
                            setupEmail,
                            setupDisplayName,
                            setupPassword,
                            bootstrapSecret
                        )
                    },
                    enabled = !isAuthenticating &&
                        workerUrlConfigured &&
                        setupEmail.isNotBlank() &&
                        setupPassword.length >= 12 &&
                        bootstrapSecret.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = AciBluePrimary,
                        contentColor = MaterialTheme.colorScheme.onPrimary
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .minimumInteractiveComponentSize()
                        .testTag("auth_bootstrap_submit_button")
                ) {
                    if (isAuthenticating) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                        Spacer(modifier = Modifier.size(8.dp))
                        Text("Creating Owner...")
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.PersonAdd,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Create Owner")
                    }
                }
            }
        }
    }
}

@Composable
private fun BackendProbeResultBox(
    connectionState: BackendConnectionState,
    networkStatus: DeviceNetworkStatus,
    onRetryProbe: () -> Unit
) {
    val transportText = when (networkStatus) {
        is DeviceNetworkStatus.Online -> "Device Network: ${networkStatus.transportLabel}"
        is DeviceNetworkStatus.Offline -> "Device Network: Offline"
    }

    Surface(
        color = CharcoalSurface,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, CharcoalHairline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = transportText,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            when (connectionState) {
                is BackendConnectionState.NotConfigured -> {
                    Text(
                        text = "Status: Not configured. Enter your Cloudflare Worker HTTPS URL above.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                is BackendConnectionState.SavedUnverified -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Status: Saved (${connectionState.endpointUrl}), not probed yet.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = onRetryProbe) {
                            Text("Probe Now", color = AciBlueBright)
                        }
                    }
                }
                is BackendConnectionState.Checking -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = AciBlueBright
                        )
                        Text(
                            text = "Probing ${connectionState.endpointUrl}/v1/health...",
                            style = MaterialTheme.typography.bodySmall,
                            color = AciBlueBright
                        )
                    }
                }
                is BackendConnectionState.Connected -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.CheckCircle,
                            contentDescription = null,
                            tint = StatusVerified,
                            modifier = Modifier.size(16.dp)
                        )
                        Text(
                            text = "Connected in ${connectionState.latencyMs}ms · Version: ${connectionState.workerVersion ?: "n/a"} · D1: ${connectionState.d1Ready ?: "n/a"} · R2: ${connectionState.r2Ready ?: "n/a"}",
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusVerified
                        )
                    }
                }
                is BackendConnectionState.Error -> {
                    Row(
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.ErrorOutline,
                            contentDescription = null,
                            tint = StatusError,
                            modifier = Modifier.size(16.dp)
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = connectionState.summary,
                                style = MaterialTheme.typography.labelLarge,
                                color = StatusError
                            )
                            Text(
                                text = connectionState.detail,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (connectionState.retryable) {
                            TextButton(onClick = onRetryProbe) {
                                Text("Retry", color = AciBlueBright)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TaskLogRow(task: BackgroundTask) {
    val timeText = remember(task.startedAtMillis) {
        SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date(task.startedAtMillis))
    }
    val (label, dotColor, bgColor, fgColor) = when (task.status) {
        TaskStatus.Running -> listOf("RUNNING", AciBluePrimary, AciBlueContainer, AciBlueBright)
        TaskStatus.Completed -> listOf("DONE", StatusVerified, StatusVerifiedContainer, StatusVerified)
        TaskStatus.Failed -> listOf("FAILED", StatusError, StatusErrorContainer, StatusError)
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = task.title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f)
            )
            StatusPill(
                label = label as String,
                dotColor = dotColor as androidx.compose.ui.graphics.Color,
                containerColor = bgColor as androidx.compose.ui.graphics.Color,
                contentColor = fgColor as androidx.compose.ui.graphics.Color
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "$timeText · ${task.detail}",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        task.progress?.let { progress ->
            Spacer(modifier = Modifier.height(6.dp))
            LinearProgressIndicator(
                progress = { progress.coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth(),
                color = if (task.status == TaskStatus.Failed) StatusError else AciBluePrimary,
                trackColor = CharcoalHairline
            )
            Text(
                text = "${(progress.coerceIn(0f, 1f) * 100).toInt()}%",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LocalStorageAndResourcesCard() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var usage by remember { mutableStateOf<LocalStorageUsageReport?>(null) }
    var isExporting by remember { mutableStateOf(false) }
    var isRestoring by remember { mutableStateOf(false) }
    val capability = remember(context) { DeviceCapabilityInspector.inspect(context) }

    val restoreLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null && !isRestoring) {
            isRestoring = true
            scope.launch {
                runCatching {
                    val jsonText = context.contentResolver.openInputStream(uri)
                        ?.bufferedReader(Charsets.UTF_8)
                        ?.use { it.readText() }
                        ?: error("Could not read selected backup file.")
                    val merged = LocalBackupExporter.mergeBackupJson(context, jsonText)
                    usage = LocalBackupExporter.inspectStorageUsage(context)
                    Toast.makeText(
                        context,
                        "Merged ${merged.conversationsMerged} chat(s), ${merged.turnsMerged} turn(s), ${merged.memoriesMerged} memory item(s).",
                        Toast.LENGTH_LONG
                    ).show()
                }.onFailure { err ->
                    Toast.makeText(
                        context,
                        "Backup restore failed: ${err.message ?: "invalid backup file"}",
                        Toast.LENGTH_SHORT
                    ).show()
                }
                isRestoring = false
            }
        }
    }

    LaunchedEffect(context) {
        usage = runCatching { LocalBackupExporter.inspectStorageUsage(context) }.getOrNull()
    }

    AciCard {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Icon(
                imageVector = Icons.Outlined.Memory,
                contentDescription = null,
                tint = AciBlueBright
            )
            Text(
                text = "Local Storage & Device Resources",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Device Compute: ${capability.cpuCores} CPU cores · ${capability.availableRamMb} MB free / ${capability.totalRamMb} MB RAM · Tier: ${capability.recommendedTier}",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onBackground
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = capability.explanation,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Spacer(modifier = Modifier.height(10.dp))
        HorizontalDivider(color = CharcoalHairlineSubtle)
        Spacer(modifier = Modifier.height(10.dp))

        val report = usage
        if (report != null) {
            Text(
                text = "ACI Private Storage: ${LocalBackupExporter.formatBytes(report.totalAciPrivateBytes)} used · ${LocalBackupExporter.formatBytes(report.freeDeviceBytes)} free on device\n" +
                    "Saved locally: ${report.conversationCount} conversation(s), ${report.turnCount} turn(s), ${report.memoryItemCount} memory item(s), ${report.stagedFileCount} staged file(s).",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        } else {
            Text(
                text = "Inspecting private app storage...",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Retention policy: ACI never automatically deletes stored files, memories, or conversations before you export or explicitly delete them. Uninstalling the app or clearing app data removes local-only records unless backed up first.",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Spacer(modifier = Modifier.height(12.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(
                onClick = {
                    if (isExporting) return@OutlinedButton
                    isExporting = true
                    scope.launch {
                        runCatching {
                            val file = LocalBackupExporter.exportBackupToFile(context)
                            val shareIntent = LocalBackupExporter.buildShareIntent(context, file)
                            context.startActivity(Intent.createChooser(shareIntent, "Export ACI Local Backup"))
                            usage = LocalBackupExporter.inspectStorageUsage(context)
                        }.onFailure { err ->
                            Toast.makeText(
                                context,
                                "Backup export failed: ${err.message ?: "unknown error"}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                        isExporting = false
                    }
                },
                enabled = !isExporting && !isRestoring,
                border = BorderStroke(1.dp, CharcoalHairline),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("settings_export_backup_button")
            ) {
                Icon(
                    imageVector = Icons.Outlined.SaveAlt,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text(if (isExporting) "Exporting..." else "Export Backup (JSON)")
            }

            OutlinedButton(
                onClick = { restoreLauncher.launch(arrayOf("application/json", "text/plain")) },
                enabled = !isExporting && !isRestoring,
                border = BorderStroke(1.dp, CharcoalHairline),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("settings_restore_backup_button")
            ) {
                Icon(
                    imageVector = Icons.Outlined.Restore,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text(if (isRestoring) "Restoring..." else "Restore Backup")
            }
        }
    }
}

@Composable
private fun AppSelfUpdateCard(
    state: AppUpdateUiState,
    onCheckForUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
    onCancelDownload: () -> Unit,
    onRetry: () -> Unit,
    onInstallVerified: () -> Unit
) {
    val pill = when (state.phase) {
        UpdatePhase.UpToDate -> Triple("UP TO DATE", StatusVerified, StatusVerifiedContainer)
        UpdatePhase.UpdateAvailable -> Triple("UPDATE AVAIL", AciBlueBright, AciBlueContainer)
        UpdatePhase.Checking -> Triple("CHECKING", AciBlueBright, AciBlueContainer)
        UpdatePhase.Downloading -> Triple("DOWNLOADING", AciBlueBright, AciBlueContainer)
        UpdatePhase.Verifying -> Triple("VERIFYING", AciBlueBright, AciBlueContainer)
        UpdatePhase.ReadyToInstall -> Triple("READY", StatusVerified, StatusVerifiedContainer)
        UpdatePhase.PermissionRequired -> Triple("PERM REQ", StatusWarning, StatusWarningContainer)
        UpdatePhase.Error -> Triple("ERROR", StatusError, StatusErrorContainer)
        UpdatePhase.Idle -> Triple("IDLE", StatusIdle, StatusIdleContainer)
    }

    AciCard(elevated = true, modifier = Modifier.testTag("settings_self_update_card")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(
                    imageVector = Icons.Outlined.SystemUpdate,
                    contentDescription = null,
                    tint = AciBlueBright,
                    modifier = Modifier.size(20.dp)
                )
                Column {
                    Text(
                        text = "App Updates",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = "Signed private release updates preserving all app data.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            StatusPill(
                label = pill.first,
                dotColor = pill.second,
                containerColor = pill.third,
                contentColor = pill.second
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        Surface(
            color = CharcoalSurface,
            shape = MaterialTheme.shapes.small,
            border = BorderStroke(1.dp, CharcoalHairline),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = "Installed: v${state.installedVersionName} (build ${state.installedVersionCode})",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.testTag("update_installed_version")
                )
                state.latestManifest?.let { latest ->
                    val sizeMb = String.format(Locale.US, "%.1f MB", latest.apkSizeBytes / (1024.0 * 1024.0))
                    Text(
                        text = "Latest: v${latest.versionName} (build ${latest.versionCode}) · $sizeMb",
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBlueBright,
                        modifier = Modifier.testTag("update_latest_version")
                    )
                    if (latest.releaseNotes.isNotBlank()) {
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = latest.releaseNotes,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.testTag("update_release_notes")
                        )
                    }
                }
            }
        }

        if (state.phase == UpdatePhase.Checking ||
            state.phase == UpdatePhase.Downloading ||
            state.phase == UpdatePhase.Verifying
        ) {
            Spacer(modifier = Modifier.height(10.dp))
            if (state.phase == UpdatePhase.Downloading && state.totalBytes > 0L) {
                LinearProgressIndicator(
                    progress = { state.downloadProgress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("update_download_progress"),
                    color = AciBlueBright,
                    trackColor = CharcoalHairline
                )
                Spacer(modifier = Modifier.height(4.dp))
                val pct = (state.downloadProgress * 100f).toInt().coerceIn(0, 100)
                val gotMb = String.format(Locale.US, "%.1f", state.downloadedBytes / (1024.0 * 1024.0))
                val totMb = String.format(Locale.US, "%.1f", state.totalBytes / (1024.0 * 1024.0))
                Text(
                    text = "Downloading: $pct% ($gotMb / $totMb MB)",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                LinearProgressIndicator(
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("update_progress_indeterminate"),
                    color = AciBlueBright,
                    trackColor = CharcoalHairline
                )
            }
        }

        state.statusMessage?.let { msg ->
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = msg,
                style = MaterialTheme.typography.bodySmall,
                color = when (state.phase) {
                    UpdatePhase.ReadyToInstall, UpdatePhase.UpToDate -> StatusVerified
                    UpdatePhase.PermissionRequired -> StatusWarning
                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.testTag("update_status_message")
            )
        }

        state.errorMessage?.let { err ->
            Spacer(modifier = Modifier.height(8.dp))
            Surface(
                color = StatusErrorContainer,
                shape = MaterialTheme.shapes.small,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("update_error_banner")
            ) {
                Text(
                    text = err,
                    style = MaterialTheme.typography.bodySmall,
                    color = StatusError,
                    modifier = Modifier.padding(10.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedButton(
                onClick = onCheckForUpdates,
                enabled = state.phase != UpdatePhase.Checking &&
                    state.phase != UpdatePhase.Downloading &&
                    state.phase != UpdatePhase.Verifying,
                border = BorderStroke(1.dp, CharcoalHairline),
                modifier = Modifier
                    .weight(1f)
                    .minimumInteractiveComponentSize()
                    .testTag("update_check_button")
            ) {
                Text(if (state.phase == UpdatePhase.Checking) "Checking…" else "Check for updates")
            }

            when (state.phase) {
                UpdatePhase.UpdateAvailable -> {
                    Button(
                        onClick = onDownloadUpdate,
                        colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                            .testTag("update_action_button")
                    ) {
                        Text("Update ACI")
                    }
                }
                UpdatePhase.Downloading -> {
                    OutlinedButton(
                        onClick = onCancelDownload,
                        border = BorderStroke(1.dp, StatusError.copy(alpha = 0.5f)),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = StatusError),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("update_cancel_button")
                    ) {
                        Text("Cancel")
                    }
                }
                UpdatePhase.ReadyToInstall -> {
                    Button(
                        onClick = onInstallVerified,
                        colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                            .testTag("update_action_button")
                    ) {
                        Text("Update ACI")
                    }
                }
                UpdatePhase.PermissionRequired -> {
                    Button(
                        onClick = onInstallVerified,
                        colors = ButtonDefaults.buttonColors(containerColor = StatusWarning),
                        modifier = Modifier
                            .weight(1f)
                            .minimumInteractiveComponentSize()
                            .testTag("update_action_button")
                    ) {
                        Text("Allow Installs")
                    }
                }
                UpdatePhase.Error -> {
                    if (state.canRetry) {
                        Button(
                            onClick = onRetry,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier
                                .weight(1f)
                                .minimumInteractiveComponentSize()
                                .testTag("update_retry_button")
                        ) {
                            Text("Retry")
                        }
                    }
                }
                else -> Unit
            }
        }
    }
}


