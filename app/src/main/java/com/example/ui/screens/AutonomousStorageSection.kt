package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.core.data.LocalFileRepository
import com.example.core.model.BackendConnectionState
import com.example.ui.AutonomousStorageUiState
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.CharcoalSurface
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer

@Composable
fun AutonomousStorageSection(
    connectionState: BackendConnectionState,
    state: AutonomousStorageUiState,
    onCheckHealth: () -> Unit,
    onRunMaintenance: () -> Unit,
    onLoadAudit: () -> Unit
) {
    val isConnected = connectionState is BackendConnectionState.Connected
    var showAuditDialog by remember { mutableStateOf(false) }

    val health = state.health
    val statusBadge = when (health?.healthStatus) {
        "healthy" -> Triple("HEALTHY", StatusVerified, StatusVerifiedContainer)
        "attention_required" -> Triple("ATTENTION", StatusWarning, StatusWarningContainer)
        "degraded" -> Triple("DEGRADED", StatusError, StatusErrorContainer)
        else -> Triple(if (isConnected) "UNCHECKED" else "OFFLINE", StatusIdle, StatusIdleContainer)
    }

    AciCard(elevated = false) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Autonomous Storage Manager",
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "Cloudflare R2 buckets, D1 drift detection, safe temp cleanup & SHA-256 quarantine recovery.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            StatusPill(
                label = statusBadge.first,
                dotColor = statusBadge.second,
                containerColor = statusBadge.third,
                contentColor = if (health == null) MaterialTheme.colorScheme.onSurfaceVariant else statusBadge.second
            )
        }

        val r2UnboundOnWorker =
            (health != null && health.buckets.none { it.bound }) ||
                (health == null && connectionState is BackendConnectionState.Connected && connectionState.r2Ready == false)
        if (r2UnboundOnWorker) {
            Spacer(modifier = Modifier.height(8.dp))
            Surface(
                color = StatusWarningContainer,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, StatusWarning.copy(alpha = 0.4f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("storage_r2_optional_notice")
            ) {
                Text(
                    text = "Cloudflare R2 is not bound on this Worker. Remote R2 uploads, downloads, temp cleanup, and R2 integrity restore are unavailable. D1 metadata, Google Drive, quarantine, and audit remain active.",
                    style = MaterialTheme.typography.labelSmall,
                    color = StatusWarning,
                    modifier = Modifier.padding(8.dp)
                )
            }
        }

        if (health != null) {
            Spacer(modifier = Modifier.height(10.dp))
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                health.buckets.forEach { bucket ->
                    Surface(
                        color = CharcoalSurface,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, CharcoalHairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = bucket.name,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onBackground
                                )
                                Text(
                                    text = when {
                                        !bucket.bound -> "Not bound on Worker"
                                        !bucket.reachable -> bucket.error ?: "Unreachable"
                                        else -> "${bucket.objectCount} objects · ${LocalFileRepository.formatBytes(bucket.totalBytes)}"
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            StatusPill(
                                label = when {
                                    !bucket.bound -> "UNBOUND"
                                    bucket.reachable -> "REACHABLE"
                                    else -> "OUTAGE"
                                },
                                dotColor = if (bucket.bound && bucket.reachable) StatusVerified else if (!bucket.bound) StatusIdle else StatusError,
                                containerColor = if (bucket.bound && bucket.reachable) StatusVerifiedContainer else if (!bucket.bound) StatusIdleContainer else StatusErrorContainer,
                                contentColor = if (bucket.bound && bucket.reachable) StatusVerified else if (!bucket.bound) MaterialTheme.colorScheme.onSurfaceVariant else StatusError
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = "D1 Files: ${health.totalFiles} · Creations: ${health.totalCreations} · Missing R2: ${health.missingR2Count} · Orphaned R2: ${health.orphanedR2Count} · Quarantined: ${health.quarantinedCount} · Expired Temp: ${health.expiredTempCount}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (health.warnings.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    health.warnings.forEach { warning ->
                        Text(
                            text = "• $warning",
                            style = MaterialTheme.typography.labelSmall,
                            color = StatusWarning
                        )
                    }
                }
            }
        }

        state.lastMaintenance?.let { maint ->
            Spacer(modifier = Modifier.height(8.dp))
            Surface(
                color = AciBlueContainer,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "Last maintenance: temp cleaned=${maint.cleanedExpiredTempCount}, recovered=${maint.recoveredCount}, rebuilt=${maint.rebuiltDerivedCount}, quarantined=${maint.quarantinedCount}, orphans preserved=${maint.orphanedPreservedCount}",
                    style = MaterialTheme.typography.labelSmall,
                    color = AciBlueBright,
                    modifier = Modifier.padding(8.dp)
                )
            }
        }

        if (state.errorMessage != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = state.errorMessage,
                style = MaterialTheme.typography.bodySmall,
                color = StatusError
            )
        }

        Spacer(modifier = Modifier.height(12.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(
                onClick = onCheckHealth,
                enabled = isConnected && !state.isCheckingHealth && !state.isMaintaining,
                border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.5f)),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = AciBlueBright),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("storage_health_check_button")
            ) {
                if (state.isCheckingHealth) {
                    CircularProgressIndicator(modifier = Modifier.size(15.dp), strokeWidth = 2.dp, color = AciBlueBright)
                } else {
                    Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(15.dp))
                }
                Spacer(modifier = Modifier.size(4.dp))
                Text("Health")
            }

            OutlinedButton(
                onClick = onRunMaintenance,
                enabled = isConnected && !state.isMaintaining,
                border = BorderStroke(1.dp, StatusVerified.copy(alpha = 0.5f)),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = StatusVerified),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("storage_run_maintain_button")
            ) {
                if (state.isMaintaining) {
                    CircularProgressIndicator(modifier = Modifier.size(15.dp), strokeWidth = 2.dp, color = StatusVerified)
                } else {
                    Icon(Icons.Outlined.AutoFixHigh, contentDescription = null, modifier = Modifier.size(15.dp))
                }
                Spacer(modifier = Modifier.size(4.dp))
                Text("Maintain")
            }

            OutlinedButton(
                onClick = {
                    onLoadAudit()
                    showAuditDialog = true
                },
                enabled = isConnected && !state.isLoadingAudit,
                modifier = Modifier
                    .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                    .minimumInteractiveComponentSize()
                    .testTag("storage_audit_button")
            ) {
                Icon(Icons.Outlined.History, contentDescription = "View storage audit trail", modifier = Modifier.size(15.dp))
            }
        }
    }

    if (showAuditDialog) {
        AlertDialog(
            onDismissRequest = { showAuditDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Autonomous Storage Audit") },
            text = {
                val audit = state.audit
                if (state.isLoadingAudit) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        Text("Loading episodic & procedural audit...")
                    }
                } else if (audit == null) {
                    Text("No audit records fetched yet.")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Procedural Policies (${audit.proceduralPolicies.size}) · Maintenance Jobs (${audit.maintenanceJobCount})",
                            style = MaterialTheme.typography.labelMedium,
                            color = AciBlueBright
                        )
                        audit.proceduralPolicies.take(3).forEach { policy ->
                            Text(
                                text = "• ${policy.title}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                        }
                        Text(
                            text = "Recent Episodic Events (${audit.episodicEvents.size})",
                            style = MaterialTheme.typography.labelMedium,
                            color = StatusVerified
                        )
                        audit.episodicEvents.take(4).forEach { ev ->
                            Text(
                                text = "• ${ev.title}: ${ev.contentSummary.take(90)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showAuditDialog = false }) {
                    Text("Close", color = AciBlueBright)
                }
            }
        )
    }
}
