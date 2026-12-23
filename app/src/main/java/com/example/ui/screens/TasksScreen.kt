package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import com.example.core.model.AciTaskEventItem
import com.example.core.model.AciTaskItem
import com.example.core.model.BackendConnectionState
import com.example.core.model.WorkspaceTaskStatus
import com.example.ui.WorkspaceUiState
import com.example.ui.components.AciCard
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TasksScreen(
    connectionState: BackendConnectionState,
    state: WorkspaceUiState,
    onRefresh: () -> Unit,
    onCreateTask: (title: String, description: String, taskType: String, requiresApproval: Boolean, reason: String?) -> Unit,
    onApproveTask: (String) -> Unit,
    onCancelTask: (String) -> Unit,
    onRetryTask: (String) -> Unit,
    onRunTask: (String) -> Unit = {},
    onRunDueTasks: () -> Unit = {},
    onOpenHistory: (AciTaskItem) -> Unit,
    onDismissHistory: () -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    var showCreateDialog by remember { mutableStateOf(false) }
    val isConfigured = connectionState !is BackendConnectionState.NotConfigured

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxSize()
        ) {
            item(key = "tasks_header") {
                AciCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Autonomous Tasks & Approvals",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Persistent D1 task queue with explicit owner approval gates, retry limits, and immutable event history.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(
                            onClick = onRefresh,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("tasks_refresh_button")
                        ) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh tasks", tint = AciBlueBright)
                        }
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Button(
                            onClick = { showCreateDialog = true },
                            enabled = isConfigured,
                            colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("tasks_create_button")
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(6.dp))
                            Text("New Task")
                        }
                        OutlinedButton(
                            onClick = onRunDueTasks,
                            enabled = isConfigured && !state.isRunningTasks,
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("tasks_run_due_button")
                        ) {
                            if (state.isRunningTasks) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = AciBlueBright)
                            } else {
                                Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.size(4.dp))
                                Text("Run Due Queue")
                            }
                        }
                    }
                }
            }

            if (!isConfigured) {
                item(key = "tasks_unlinked") {
                    HonestStateCard(
                        icon = Icons.Outlined.TaskAlt,
                        title = "Backend Not Configured",
                        body = "Connect your Cloudflare Worker URL in Settings to manage persistent autonomous tasks and approval checkpoints.",
                        badgeLabel = "UNLINKED",
                        actionLabel = "Open Settings",
                        onActionClick = onNavigateToSettings,
                        actionTestTag = "tasks_open_settings"
                    )
                }
            } else if (state.isLoadingTasks) {
                item(key = "tasks_loading") {
                    AciCard {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = AciBluePrimary)
                            Text("Loading tasks from D1...", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            } else if (state.tasksError != null) {
                item(key = "tasks_error") {
                    HonestStateCard(
                        icon = Icons.Outlined.Close,
                        title = "Could Not Load Tasks",
                        body = state.tasksError,
                        badgeLabel = "ERROR",
                        actionLabel = "Retry",
                        onActionClick = onRefresh,
                        actionTestTag = "tasks_retry_load",
                        isError = true
                    )
                }
            } else if (state.tasks.isEmpty()) {
                item(key = "tasks_empty") {
                    HonestStateCard(
                        icon = Icons.Outlined.TaskAlt,
                        title = "No Tasks Yet",
                        body = "Create your first task above to track research, creation, Drive ingestion, or approval-gated actions.",
                        badgeLabel = "0 TASKS",
                        actionLabel = "Refresh",
                        onActionClick = onRefresh,
                        actionTestTag = "tasks_empty_refresh"
                    )
                }
            } else {
                items(state.tasks, key = { it.id }) { task ->
                    TaskItemCard(
                        task = task,
                        isRunning = state.isRunningTasks,
                        onApprove = { onApproveTask(task.id) },
                        onCancel = { onCancelTask(task.id) },
                        onRetry = { onRetryTask(task.id) },
                        onRun = { onRunTask(task.id) },
                        onHistory = { onOpenHistory(task) }
                    )
                }
            }
        }
    }

    if (showCreateDialog) {
        var title by remember { mutableStateOf("") }
        var description by remember { mutableStateOf("") }
        var taskType by remember { mutableStateOf("general") }
        var requiresApproval by remember { mutableStateOf(true) }
        var approvalReason by remember { mutableStateOf("") }
        val types = listOf("general", "research", "creation", "drive_ingestion", "income_research")

        AlertDialog(
            onDismissRequest = { showCreateDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Create Persistent Task") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text("Title") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("task_dialog_title")
                    )
                    OutlinedTextField(
                        value = description,
                        onValueChange = { description = it },
                        label = { Text("Details") },
                        maxLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        types.forEach { t ->
                            FilterChip(
                                selected = taskType == t,
                                onClick = { taskType = t },
                                label = { Text(t.replace("_", " ")) }
                            )
                        }
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Checkbox(checked = requiresApproval, onCheckedChange = { requiresApproval = it })
                        Text("Require owner approval before running", style = MaterialTheme.typography.bodySmall)
                    }
                    if (requiresApproval) {
                        OutlinedTextField(
                            value = approvalReason,
                            onValueChange = { approvalReason = it },
                            label = { Text("Approval reason (optional)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onCreateTask(title, description, taskType, requiresApproval, approvalReason)
                        showCreateDialog = false
                    },
                    modifier = Modifier.testTag("task_dialog_save")
                ) {
                    Text("Save Task", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCreateDialog = false }) { Text("Cancel") }
            }
        )
    }

    state.selectedTaskHistory?.let { (task, events) ->
        TaskHistoryDialog(task = task, events = events, onDismiss = onDismissHistory)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskItemCard(
    task: AciTaskItem,
    isRunning: Boolean,
    onApprove: () -> Unit,
    onCancel: () -> Unit,
    onRetry: () -> Unit,
    onRun: () -> Unit,
    onHistory: () -> Unit
) {
    val (dot, bg, fg) = when (task.status) {
        WorkspaceTaskStatus.Completed -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
        WorkspaceTaskStatus.AwaitingApproval -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
        WorkspaceTaskStatus.Failed -> Triple(StatusError, StatusErrorContainer, StatusError)
        WorkspaceTaskStatus.Running, WorkspaceTaskStatus.Pending -> Triple(AciBlueBright, AciBlueContainer, AciBlueBright)
        else -> Triple(StatusIdle, StatusIdleContainer, MaterialTheme.colorScheme.onSurfaceVariant)
    }

    AciCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = task.title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f)
            )
            StatusPill(label = task.status.label.uppercase(), dotColor = dot, containerColor = bg, contentColor = fg)
        }
        if (task.description.isNotBlank()) {
            Spacer(modifier = Modifier.height(6.dp))
            Text(task.description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        task.approvalReason?.let {
            Spacer(modifier = Modifier.height(6.dp))
            Text("Approval checkpoint: $it", style = MaterialTheme.typography.labelSmall, color = StatusWarning)
        }
        task.lastError?.let {
            Spacer(modifier = Modifier.height(6.dp))
            Text("Last error: $it", style = MaterialTheme.typography.labelSmall, color = StatusError)
        }
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "${task.taskType} · retries ${task.retryCount}/${task.maxRetries}" +
                (task.approvedBy?.let { " · approved by $it" } ?: ""),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(10.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (task.status == WorkspaceTaskStatus.AwaitingApproval) {
                Button(
                    onClick = onApprove,
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("approve_task_${task.id}")
                ) {
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Approve")
                }
            }
            if (task.status == WorkspaceTaskStatus.Pending) {
                Button(
                    onClick = onRun,
                    enabled = !isRunning,
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("run_task_${task.id}")
                ) {
                    Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Run Now")
                }
            }
            if (task.status == WorkspaceTaskStatus.Failed || task.status == WorkspaceTaskStatus.Paused) {
                OutlinedButton(
                    onClick = onRetry,
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) { Text("Retry") }
            }
            if (task.status != WorkspaceTaskStatus.Completed && task.status != WorkspaceTaskStatus.Cancelled) {
                OutlinedButton(
                    onClick = onCancel,
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) { Text("Cancel") }
            }
            TextButton(
                onClick = onHistory,
                modifier = Modifier.minimumInteractiveComponentSize()
            ) {
                Icon(Icons.Outlined.History, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.size(4.dp))
                Text("History", color = AciBlueBright)
            }
        }
    }
}

@Composable
private fun TaskHistoryDialog(
    task: AciTaskItem,
    events: List<AciTaskEventItem>,
    onDismiss: () -> Unit
) {
    val fmt = remember { SimpleDateFormat("MMM d HH:mm", Locale.getDefault()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = CharcoalElevated,
        title = { Text("History · ${task.title}") },
        text = {
            if (events.isEmpty()) {
                Text("No events recorded.")
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    events.take(12).forEach { ev ->
                        Text(
                            text = "${fmt.format(Date(ev.createdAtMillis))} · ${ev.eventType.uppercase()} (${ev.actor})" +
                                (ev.detail?.let { "\n$it" } ?: ""),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close", color = AciBlueBright) }
        }
    )
}
