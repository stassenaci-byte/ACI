package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.example.core.model.KnowledgeFreshnessState
import com.example.core.model.KnowledgeFreshnessUiState
import com.example.core.model.KnowledgeVersionItem
import com.example.ui.components.AciCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal fun formatUtcTimestamp(millis: Long?): String {
    if (millis == null || millis <= 0L) return "Unknown"
    val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm 'UTC'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date(millis))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun KnowledgeIntelligenceCard(
    state: KnowledgeFreshnessUiState,
    onRefreshStatus: () -> Unit,
    onLiveQueryChange: (String) -> Unit,
    onRunLiveRetrieval: () -> Unit,
    onRefreshOutdated: () -> Unit,
    modifier: Modifier = Modifier
) {
    val status = state.status
    val localClockLabel = remember(status?.currentEpochMs) {
        val ms = status?.currentEpochMs?.takeIf { it > 0L } ?: System.currentTimeMillis()
        SimpleDateFormat("MMM d, HH:mm z", Locale.getDefault()).format(Date(ms))
    }
    val utcLabel = status?.currentUtcTime?.takeIf { it.isNotBlank() }
        ?: formatUtcTimestamp(System.currentTimeMillis())

    AciCard(elevated = true, modifier = modifier.testTag("knowledge_intelligence_card")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Knowledge Intelligence",
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.height(2.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Schedule,
                        contentDescription = null,
                        tint = AciBlueBright,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = utcLabel,
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = AciBlueBright,
                        modifier = Modifier.testTag("knowledge_utc_clock")
                    )
                }
                Text(
                    text = "Local: $localClockLabel · Dynamic clock (no fixed cutoff)",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            val liveOk = status?.liveRetrievalAvailable != false
            StatusPill(
                label = if (status == null) "NOT SYNCED" else if (liveOk) "LIVE FREE APIS" else "LIVE OFFLINE",
                dotColor = when {
                    status == null -> StatusIdle
                    liveOk -> StatusVerified
                    else -> StatusWarning
                },
                containerColor = when {
                    status == null -> StatusIdleContainer
                    liveOk -> StatusVerifiedContainer
                    else -> StatusWarningContainer
                },
                contentColor = when {
                    status == null -> MaterialTheme.colorScheme.onSurfaceVariant
                    liveOk -> StatusVerified
                    else -> StatusWarning
                }
            )
        }

        if (status != null) {
            Spacer(modifier = Modifier.height(8.dp))
            val c = status.counts
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                StatusPill(
                    label = "CURRENT ${c.currentVerified}",
                    dotColor = StatusVerified,
                    containerColor = StatusVerifiedContainer,
                    contentColor = StatusVerified
                )
                StatusPill(
                    label = "VALID OLDER ${c.validOlder}",
                    dotColor = AciBlueBright,
                    containerColor = AciBlueContainer,
                    contentColor = AciBlueBright
                )
                StatusPill(
                    label = "OUTDATED ${c.potentiallyOutdated}",
                    dotColor = StatusWarning,
                    containerColor = StatusWarningContainer,
                    contentColor = StatusWarning
                )
                if (c.contradicted > 0) {
                    StatusPill(
                        label = "CONFLICT ${c.contradicted}",
                        dotColor = StatusError,
                        containerColor = StatusErrorContainer,
                        contentColor = StatusError
                    )
                }
                StatusPill(
                    label = "UNVERIFIED ${c.unverified}",
                    dotColor = StatusIdle,
                    containerColor = StatusIdleContainer,
                    contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            status.lastSuccessfulRetrieval?.let { last ->
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Last live hit: ${last.sourceId} (${last.resultCount} item(s)) · ${formatUtcTimestamp(last.retrievedAtMillis)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        Spacer(modifier = Modifier.height(10.dp))
        OutlinedTextField(
            value = state.liveQuery,
            onValueChange = onLiveQueryChange,
            placeholder = { Text("Query free live sources (e.g., Kotlin release, EUR USD rate)") },
            singleLine = true,
            leadingIcon = {
                Icon(
                    imageVector = Icons.Outlined.Public,
                    contentDescription = null,
                    tint = AciBlueBright
                )
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onRunLiveRetrieval() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = CharcoalSurface,
                unfocusedContainerColor = CharcoalSurface,
                focusedBorderColor = AciBluePrimary,
                unfocusedBorderColor = CharcoalHairline
            ),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("knowledge_live_query_input")
        )

        Spacer(modifier = Modifier.height(8.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Button(
                onClick = onRunLiveRetrieval,
                enabled = !state.isRetrieving,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("knowledge_live_retrieve_button")
            ) {
                if (state.isRetrieving) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Outlined.Search, contentDescription = null, modifier = Modifier.size(16.dp))
                }
                Spacer(modifier = Modifier.size(4.dp))
                Text("Retrieve Live")
            }
            OutlinedButton(
                onClick = onRefreshOutdated,
                enabled = !state.isRefreshingOutdated,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("knowledge_refresh_outdated_button")
            ) {
                if (state.isRefreshingOutdated) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                }
                Spacer(modifier = Modifier.size(4.dp))
                Text("Refresh Outdated")
            }
            TextButton(
                onClick = onRefreshStatus,
                enabled = !state.isLoadingStatus,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("knowledge_freshness_sync_button")
            ) {
                Text("Sync Status")
            }
        }

        state.errorMessage?.let { err ->
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = err,
                style = MaterialTheme.typography.bodySmall,
                color = StatusWarning,
                modifier = Modifier.testTag("knowledge_freshness_error")
            )
        }

        state.lastRefreshSummary?.let { summary ->
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Outdated refresh: ${summary.checkedCount} checked · ${summary.updatedCount} updated · " +
                    "${summary.keptCount} kept · ${summary.conflictCount} conflict · ${summary.failedCount} failed",
                style = MaterialTheme.typography.labelSmall,
                color = AciBlueBright,
                modifier = Modifier.testTag("knowledge_refresh_summary")
            )
        }

        state.lastRetrieval?.let { outcome ->
            Spacer(modifier = Modifier.height(8.dp))
            HorizontalDivider(color = CharcoalHairlineSubtle)
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Live Retrieval (${outcome.succeededCount} ok, ${outcome.failedCount} failed" +
                    (if (outcome.quarantinedCount > 0) ", ${outcome.quarantinedCount} blocked" else "") + ")",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onBackground
            )
            if (outcome.disclosure.isNotBlank()) {
                Text(
                    text = outcome.disclosure,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            outcome.items.take(4).forEach { item ->
                Column(modifier = Modifier.padding(top = 6.dp)) {
                    Text(
                        text = "${item.title} [${item.sourceName}]",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = item.summary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (item.contentExtracted && !item.articleText.isNullOrBlank()) {
                        Text(
                            text = "Extracted publisher article · ${item.articleWordCount ?: 0} words",
                            style = MaterialTheme.typography.labelSmall,
                            color = AciBlueBright
                        )
                        Text(
                            text = item.articleText.take(1_800) + if ((item.articleText.length) > 1_800) " …" else "",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Text(
                        text = "${item.sourceUrl} · Retrieved ${formatUtcTimestamp(item.retrievedAtMillis)}" +
                            (item.publishedAtMillis?.let { " · Published ${formatUtcTimestamp(it)}" } ?: ""),
                        style = MaterialTheme.typography.labelSmall,
                        color = AciBlueBright
                    )
                }
            }
        }

        val failedLogs = status?.recentLogs?.filter { it.status == "failed" || it.status == "blocked_injection" }.orEmpty()
        if (failedLogs.isNotEmpty()) {
            Spacer(modifier = Modifier.height(8.dp))
            HorizontalDivider(color = CharcoalHairlineSubtle)
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Recent Retrieval Warnings (${failedLogs.size})",
                style = MaterialTheme.typography.labelMedium,
                color = StatusWarning
            )
            failedLogs.take(3).forEach { log ->
                Text(
                    text = "• ${log.sourceId} [${log.status}]: ${log.errorMessage ?: "Unavailable"}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
internal fun KnowledgeVersionHistoryDialog(
    title: String,
    isLoading: Boolean,
    versions: List<KnowledgeVersionItem>?,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = CharcoalElevated,
        title = { Text("Revision History: $title") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                when {
                    isLoading -> CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    versions.isNullOrEmpty() -> Text(
                        "No prior revisions archived yet. Updates to this record will preserve previous versions here.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    else -> versions.forEach { v ->
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = "Rev ${v.revisionNumber} · ${v.freshnessStatus.label.uppercase()} · ${v.confidence}%",
                                style = MaterialTheme.typography.labelLarge,
                                color = AciBlueBright
                            )
                            Text(
                                text = v.content,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            Text(
                                text = "${v.changeReason} · ${formatUtcTimestamp(v.createdAtMillis)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            v.sourceUrl?.takeIf { it.isNotBlank() }?.let { url ->
                                Text(text = url, style = MaterialTheme.typography.labelSmall, color = AciBlueBright)
                            }
                            HorizontalDivider(color = CharcoalHairlineSubtle)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.minimumInteractiveComponentSize()) {
                Text("Close")
            }
        }
    )
}

internal fun freshnessBadgeColors(status: KnowledgeFreshnessState) = when (status) {
    KnowledgeFreshnessState.CurrentVerified -> Triple(StatusVerified, StatusVerifiedContainer, StatusVerified)
    KnowledgeFreshnessState.ValidOlder -> Triple(AciBlueBright, AciBlueContainer, AciBlueBright)
    KnowledgeFreshnessState.PotentiallyOutdated -> Triple(StatusWarning, StatusWarningContainer, StatusWarning)
    KnowledgeFreshnessState.Contradicted -> Triple(StatusError, StatusErrorContainer, StatusError)
    KnowledgeFreshnessState.Superseded -> Triple(StatusIdle, StatusIdleContainer, StatusIdle)
    KnowledgeFreshnessState.Unverified -> Triple(StatusIdle, StatusIdleContainer, StatusIdle)
}
