package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.WifiOff
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.BackgroundTask
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.TaskStatus
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalBase
import com.example.ui.theme.CharcoalElevated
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AciTopBar(
    title: String,
    connectionState: BackendConnectionState,
    networkStatus: DeviceNetworkStatus,
    onStatusClick: () -> Unit,
    onSettingsClick: () -> Unit,
    showSettingsButton: Boolean = true,
    navigationIcon: (@Composable () -> Unit)? = null
) {
    TopAppBar(
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = CharcoalBase,
            titleContentColor = MaterialTheme.colorScheme.onBackground
        ),
        navigationIcon = {
            if (navigationIcon != null) {
                navigationIcon()
            }
        },
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (navigationIcon == null) {
                    Box(
                        modifier = Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(AciBlueBright, AciBluePrimary)
                                )
                            )
                    )
                }
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        },
        actions = {
            if (networkStatus is DeviceNetworkStatus.Offline) {
                StatusPill(
                    label = "OFFLINE",
                    dotColor = StatusWarning,
                    containerColor = StatusWarningContainer,
                    contentColor = StatusWarning,
                    onClick = onStatusClick,
                    modifier = Modifier
                        .padding(end = 4.dp)
                        .testTag("device_offline_pill")
                )
            }

            ConnectionStatusPill(
                state = connectionState,
                onClick = onStatusClick,
                modifier = Modifier
                    .padding(end = if (showSettingsButton) 4.dp else 12.dp)
                    .testTag("connection_status_pill")
            )

            if (showSettingsButton) {
                IconButton(
                    onClick = onSettingsClick,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("nav_settings_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Settings,
                        contentDescription = stringResource(R.string.cd_settings),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    )
}

@Composable
fun ConnectionStatusPill(
    state: BackendConnectionState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val statusDescription = stringResource(R.string.cd_connection_status)
    when (state) {
        is BackendConnectionState.NotConfigured -> {
            StatusPill(
                label = "UNLINKED",
                dotColor = StatusIdle,
                containerColor = StatusIdleContainer,
                contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                onClick = onClick,
                modifier = modifier.semantics { contentDescription = "$statusDescription: Unlinked" }
            )
        }
        is BackendConnectionState.SavedUnverified -> {
            StatusPill(
                label = "SAVED · UNPROBED",
                dotColor = StatusWarning,
                containerColor = StatusWarningContainer,
                contentColor = StatusWarning,
                onClick = onClick,
                modifier = modifier.semantics { contentDescription = "$statusDescription: Saved, not probed" }
            )
        }
        is BackendConnectionState.Checking -> {
            Surface(
                color = AciBlueContainer,
                shape = RoundedCornerShape(50),
                border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.45f)),
                modifier = modifier
                    .clip(RoundedCornerShape(50))
                    .clickable(onClick = onClick)
                    .semantics { contentDescription = "$statusDescription: Checking" }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(10.dp),
                        strokeWidth = 1.5.dp,
                        color = AciBlueBright
                    )
                    Text(
                        text = "PROBING",
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBlueBright
                    )
                }
            }
        }
        is BackendConnectionState.Connected -> {
            StatusPill(
                label = "SYNC · ${state.latencyMs}ms",
                dotColor = StatusVerified,
                containerColor = StatusVerifiedContainer,
                contentColor = StatusVerified,
                onClick = onClick,
                modifier = modifier.semantics {
                    contentDescription = "$statusDescription: Connected ${state.latencyMs}ms"
                }
            )
        }
        is BackendConnectionState.Error -> {
            StatusPill(
                label = state.httpCode?.let { "ERR $it" } ?: "UNREACHABLE",
                dotColor = StatusError,
                containerColor = StatusErrorContainer,
                contentColor = StatusError,
                onClick = onClick,
                modifier = modifier.semantics { contentDescription = "$statusDescription: Error" }
            )
        }
    }
}

@Composable
fun StatusPill(
    label: String,
    dotColor: Color,
    containerColor: Color,
    contentColor: Color,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    Surface(
        color = containerColor,
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, dotColor.copy(alpha = 0.35f)),
        modifier = modifier
            .clip(RoundedCornerShape(50))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(dotColor)
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = contentColor,
                maxLines = 1
            )
        }
    }
}

@Composable
fun ActiveTaskBanner(
    tasks: List<BackgroundTask>,
    modifier: Modifier = Modifier
) {
    val runningTask = tasks.firstOrNull { it.status == TaskStatus.Running }
    AnimatedVisibility(
        visible = runningTask != null,
        enter = expandVertically() + fadeIn(),
        exit = shrinkVertically() + fadeOut(),
        modifier = modifier
    ) {
        if (runningTask != null) {
            Surface(
                color = AciBlueContainer.copy(alpha = 0.65f),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("active_task_banner")
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = AciBlueBright
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = runningTask.title,
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onBackground,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = runningTask.detail,
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    LinearProgressIndicator(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(2.dp),
                        color = AciBluePrimary,
                        trackColor = CharcoalHairline
                    )
                }
            }
        }
    }
}

@Composable
fun AciCard(
    modifier: Modifier = Modifier,
    elevated: Boolean = false,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val bgColor = if (elevated) CharcoalElevated else CharcoalSurface
    Surface(
        color = bgColor,
        shape = MaterialTheme.shapes.medium,
        border = BorderStroke(1.dp, CharcoalHairlineSubtle),
        modifier = modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            content = content
        )
    }
}

@Composable
fun HonestStateCard(
    icon: ImageVector,
    title: String,
    body: String,
    badgeLabel: String? = null,
    actionLabel: String? = null,
    onActionClick: (() -> Unit)? = null,
    actionTestTag: String? = null,
    isError: Boolean = false,
    modifier: Modifier = Modifier
) {
    val borderColor = if (isError) StatusError.copy(alpha = 0.35f) else CharcoalHairline
    val iconTint = if (isError) StatusError else AciBlueBright
    val containerColor = if (isError) StatusErrorContainer.copy(alpha = 0.35f) else CharcoalSurface

    Surface(
        color = containerColor,
        shape = MaterialTheme.shapes.large,
        border = BorderStroke(1.dp, borderColor),
        modifier = modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            if (isError) StatusErrorContainer else AciBlueContainer
                        )
                        .border(
                            1.dp,
                            if (isError) StatusError.copy(alpha = 0.3f) else AciBluePrimary.copy(alpha = 0.3f),
                            RoundedCornerShape(10.dp)
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        tint = iconTint,
                        modifier = Modifier.size(20.dp)
                    )
                }

                if (badgeLabel != null) {
                    StatusPill(
                        label = badgeLabel,
                        dotColor = if (isError) StatusError else StatusIdle,
                        containerColor = if (isError) StatusErrorContainer else StatusIdleContainer,
                        contentColor = if (isError) StatusError else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground
            )

            Text(
                text = body,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (actionLabel != null && onActionClick != null) {
                Spacer(modifier = Modifier.height(2.dp))
                OutlinedButton(
                    onClick = onActionClick,
                    border = BorderStroke(
                        1.dp,
                        if (isError) StatusError.copy(alpha = 0.5f) else AciBluePrimary.copy(alpha = 0.5f)
                    ),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = if (isError) StatusError else AciBlueBright
                    ),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .then(if (actionTestTag != null) Modifier.testTag(actionTestTag) else Modifier)
                ) {
                    Text(
                        text = actionLabel,
                        style = MaterialTheme.typography.labelLarge
                    )
                }
            }
        }
    }
}

@Composable
fun OfflineDeviceWarningBanner(
    networkStatus: DeviceNetworkStatus,
    modifier: Modifier = Modifier
) {
    if (networkStatus is DeviceNetworkStatus.Offline) {
        Surface(
            color = StatusWarningContainer,
            shape = MaterialTheme.shapes.small,
            border = BorderStroke(1.dp, StatusWarning.copy(alpha = 0.35f)),
            modifier = modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = Icons.Outlined.WifiOff,
                    contentDescription = null,
                    tint = StatusWarning,
                    modifier = Modifier.size(18.dp)
                )
                Text(
                    text = "Device network offline. Local staging works; remote Worker probes require connectivity.",
                    style = MaterialTheme.typography.bodySmall,
                    color = StatusWarning
                )
            }
        }
    }
}

@Composable
fun EndpointSummaryRow(
    connectionState: BackendConnectionState,
    onConfigureClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    when (connectionState) {
        is BackendConnectionState.NotConfigured -> {
            HonestStateCard(
                icon = Icons.Outlined.CloudOff,
                title = "Cloudflare Worker Not Linked",
                body = "No backend URL is configured. ACI runs zero simulated AI or fake cloud responses; connect your Cloudflare Worker endpoint in Settings when ready.",
                badgeLabel = "LOCAL SHELL",
                actionLabel = "Configure Endpoint",
                onActionClick = onConfigureClick,
                actionTestTag = "configure_endpoint_button",
                modifier = modifier
            )
        }
        is BackendConnectionState.SavedUnverified -> {
            HonestStateCard(
                icon = Icons.Outlined.CloudOff,
                title = "Worker URL Saved (Not Probed)",
                body = "${connectionState.endpointUrl}\nTap the status pill or open Settings to run a live GET /v1/health check.",
                badgeLabel = "UNPROBED",
                actionLabel = "Verify in Settings",
                onActionClick = onConfigureClick,
                actionTestTag = "verify_endpoint_button",
                modifier = modifier
            )
        }
        is BackendConnectionState.Error -> {
            val badge = when {
                connectionState.httpCode == 401 || connectionState.httpCode == 403 -> "AUTH REQUIRED"
                connectionState.httpCode != null && connectionState.httpCode >= 500 -> "SERVER ERR ${connectionState.httpCode}"
                connectionState.httpCode != null -> "HTTP ${connectionState.httpCode}"
                connectionState.summary.contains("timed out", ignoreCase = true) -> "TIMEOUT"
                else -> "NETWORK ERR"
            }
            HonestStateCard(
                icon = Icons.Outlined.CloudOff,
                title = connectionState.summary,
                body = "${connectionState.endpointUrl}\n${connectionState.detail}",
                badgeLabel = badge,
                actionLabel = "Inspect in Settings",
                onActionClick = onConfigureClick,
                actionTestTag = "inspect_error_settings_button",
                isError = true,
                modifier = modifier
            )
        }
        is BackendConnectionState.Checking,
        is BackendConnectionState.Connected -> {
            // Connected or checking states are already indicated in top status pill
        }
    }
}
