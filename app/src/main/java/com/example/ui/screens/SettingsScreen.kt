package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.NetworkCheck
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.model.AciSettings
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.TaskStatus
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SettingsScreen(
    settings: AciSettings,
    connectionState: BackendConnectionState,
    networkStatus: DeviceNetworkStatus,
    backgroundTasks: List<BackgroundTask>,
    stagedFileCount: Int,
    onSaveWorkerUrl: (String) -> Unit,
    onTestConnection: (String) -> Unit,
    onUpdateTimeout: (Int) -> Unit,
    onToggleAutoProbe: (Boolean) -> Unit,
    onToggleDiagnosticLogs: (Boolean) -> Unit,
    onClearCompletedTasks: () -> Unit,
    onClearStagedFiles: () -> Unit,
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
                        placeholder = { Text("https://aci-core.your-subdomain.workers.dev") },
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
                        text = "• No LLM API keys or Google Drive OAuth secrets are bundled in this APK.\n• Only HTTPS endpoints are accepted for Cloudflare Worker routing.\n• Local Room staging stores only Android SAF document URIs and metadata ($stagedFileCount file(s)).",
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
    }
}
