package com.example.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.model.BackendConnectionState
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.ui.components.AciCard
import com.example.ui.components.EndpointSummaryRow
import com.example.ui.components.OfflineDeviceWarningBanner
import com.example.ui.components.StatusPill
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
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    connectionState: BackendConnectionState,
    networkStatus: DeviceNetworkStatus,
    turns: List<ConversationTurn>,
    promptDraft: String,
    stagedFiles: List<StagedFile>,
    attachedFileIds: Set<String>,
    isSendingTurn: Boolean,
    onPromptChange: (String) -> Unit,
    onSendPrompt: () -> Unit,
    onStageUris: (List<Uri>) -> Unit,
    onToggleAttachFile: (String) -> Unit,
    onClearConversation: () -> Unit,
    onNavigateToSettings: () -> Unit,
    onNavigateToFiles: () -> Unit,
    modifier: Modifier = Modifier
) {
    var showAttachSheet by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()

    val documentPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            onStageUris(uris)
        }
    }

    val mediaPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia()
    ) { uris ->
        if (uris.isNotEmpty()) {
            onStageUris(uris)
        }
    }

    LaunchedEffect(turns.size) {
        if (turns.isNotEmpty()) {
            listState.animateScrollToItem(turns.lastIndex)
        }
    }

    val attachedFiles = remember(stagedFiles, attachedFileIds) {
        stagedFiles.filter { it.id in attachedFileIds }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .imePadding()
            .drawBehind {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            AciBluePrimary.copy(alpha = 0.08f),
                            Color.Transparent
                        ),
                        center = Offset(size.width * 0.5f, size.height * 0.14f),
                        radius = size.maxDimension * 0.55f
                    ),
                    radius = size.maxDimension * 0.55f,
                    center = Offset(size.width * 0.5f, size.height * 0.14f)
                )
            },
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = Modifier
                .weight(1f)
                .widthIn(max = 720.dp)
                .fillMaxWidth()
        ) {
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                item(key = "network_warning") {
                    OfflineDeviceWarningBanner(networkStatus = networkStatus)
                }

                if (turns.isEmpty()) {
                    item(key = "home_welcome_card") {
                        HomeWelcomeSurface(
                            connectionState = connectionState,
                            stagedFileCount = stagedFiles.size,
                            onConfigureEndpoint = onNavigateToSettings,
                            onOpenFiles = onNavigateToFiles
                        )
                    }
                } else {
                    item(key = "session_header") {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "ACTIVE SESSION · ${turns.size} EVENT(S)",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            TextButton(
                                onClick = onClearConversation,
                                modifier = Modifier.testTag("clear_session_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.DeleteOutline,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.size(4.dp))
                                Text("Clear")
                            }
                        }
                    }

                    items(turns, key = { it.id }) { turn ->
                        ConversationTurnCard(turn = turn)
                    }
                }
            }
        }

        // Composer Bar
        Surface(
            color = CharcoalBase,
            border = BorderStroke(1.dp, CharcoalHairlineSubtle),
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 720.dp)
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (attachedFiles.isNotEmpty()) {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        items(attachedFiles, key = { it.id }) { file ->
                            InputChip(
                                selected = true,
                                onClick = { onToggleAttachFile(file.id) },
                                label = {
                                    Text(
                                        text = file.displayName,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                },
                                leadingIcon = {
                                    Icon(
                                        imageVector = Icons.Outlined.AttachFile,
                                        contentDescription = null,
                                        modifier = Modifier.size(14.dp)
                                    )
                                },
                                trailingIcon = {
                                    Icon(
                                        imageVector = Icons.Outlined.Close,
                                        contentDescription = stringResource(R.string.cd_remove_file),
                                        modifier = Modifier.size(14.dp)
                                    )
                                },
                                colors = InputChipDefaults.inputChipColors(
                                    selectedContainerColor = AciBlueContainer,
                                    selectedLabelColor = AciBlueBright,
                                    selectedLeadingIconColor = AciBlueBright,
                                    selectedTrailingIconColor = AciBlueBright
                                )
                            )
                        }
                    }
                }

                Row(
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    IconButton(
                        onClick = { showAttachSheet = true },
                        modifier = Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(CharcoalSurface)
                            .testTag("home_attach_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Add,
                            contentDescription = stringResource(R.string.cd_attach_file),
                            tint = AciBlueBright
                        )
                    }

                    OutlinedTextField(
                        value = promptDraft,
                        onValueChange = onPromptChange,
                        placeholder = {
                            Text(
                                text = if (connectionState is BackendConnectionState.Connected) {
                                    "Direct ACI..."
                                } else {
                                    "Draft prompt (connect Worker to run)..."
                                },
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        },
                        maxLines = 4,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { onSendPrompt() }),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = CharcoalSurface,
                            unfocusedContainerColor = CharcoalSurface,
                            focusedBorderColor = AciBluePrimary,
                            unfocusedBorderColor = CharcoalHairline,
                            focusedTextColor = MaterialTheme.colorScheme.onBackground,
                            unfocusedTextColor = MaterialTheme.colorScheme.onBackground
                        ),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .weight(1f)
                            .testTag("home_prompt_input")
                    )

                    val canSend = promptDraft.isNotBlank() && !isSendingTurn
                    Surface(
                        color = if (canSend) AciBluePrimary else CharcoalElevated,
                        shape = CircleShape,
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .clickable(enabled = canSend, onClick = onSendPrompt)
                            .testTag("home_send_button")
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            if (isSendingTurn) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = AciBlueBright
                                )
                            } else {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.Send,
                                    contentDescription = stringResource(R.string.cd_send_prompt),
                                    tint = if (canSend) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAttachSheet) {
        ModalBottomSheet(
            onDismissRequest = { showAttachSheet = false },
            containerColor = CharcoalSurface,
            contentColor = MaterialTheme.colorScheme.onBackground
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 24.dp)
            ) {
                Text(
                    text = "Attach Context to Turn",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)
                )

                ListItem(
                    headlineContent = { Text("Stage Document from Device") },
                    supportingContent = { Text("PDF, Markdown, code, text, or archives via system picker") },
                    leadingContent = {
                        Icon(Icons.Outlined.Description, contentDescription = null, tint = AciBlueBright)
                    },
                    colors = ListItemDefaults.colors(containerColor = CharcoalSurface),
                    modifier = Modifier
                        .clickable {
                            showAttachSheet = false
                            documentPicker.launch(arrayOf("*/*"))
                        }
                        .testTag("sheet_pick_document")
                )

                ListItem(
                    headlineContent = { Text("Stage Photo or Video") },
                    supportingContent = { Text("Zero-permission Android Photo Picker") },
                    leadingContent = {
                        Icon(Icons.Outlined.PhotoLibrary, contentDescription = null, tint = AciBlueBright)
                    },
                    colors = ListItemDefaults.colors(containerColor = CharcoalSurface),
                    modifier = Modifier
                        .clickable {
                            showAttachSheet = false
                            mediaPicker.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                            )
                        }
                        .testTag("sheet_pick_media")
                )

                if (stagedFiles.isNotEmpty()) {
                    HorizontalDivider(
                        color = CharcoalHairlineSubtle,
                        modifier = Modifier.padding(vertical = 8.dp)
                    )
                    Text(
                        text = "STAGED LIBRARY (${stagedFiles.size})",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp)
                    )
                    stagedFiles.take(5).forEach { file ->
                        val attached = file.id in attachedFileIds
                        ListItem(
                            headlineContent = {
                                Text(
                                    text = file.displayName,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            },
                            supportingContent = {
                                Text(if (attached) "Attached to prompt" else "Tap to attach")
                            },
                            leadingContent = {
                                Icon(
                                    imageVector = Icons.Outlined.FolderOpen,
                                    contentDescription = null,
                                    tint = if (attached) AciBluePrimary else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            },
                            colors = ListItemDefaults.colors(containerColor = CharcoalSurface),
                            modifier = Modifier.clickable {
                                onToggleAttachFile(file.id)
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HomeWelcomeSurface(
    connectionState: BackendConnectionState,
    stagedFileCount: Int,
    onConfigureEndpoint: () -> Unit,
    onOpenFiles: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        AciCard(elevated = true) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(AciBlueContainer),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Hub,
                        contentDescription = null,
                        tint = AciBlueBright,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "ACI Workspace",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = "Artificial Cognitive Intelligence",
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBlueBright
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            Text(
                text = "Persistent cognitive workspace architected for Cloudflare Workers, D1 memory, R2 object storage, and 5-slot Google Drive OAuth.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Surface(
                    color = CharcoalSurface,
                    shape = MaterialTheme.shapes.small,
                    border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                    modifier = Modifier
                        .weight(1f)
                        .clickable(onClick = onOpenFiles)
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(
                            text = "STAGED FILES",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "$stagedFileCount local",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                    }
                }

                Surface(
                    color = CharcoalSurface,
                    shape = MaterialTheme.shapes.small,
                    border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                    modifier = Modifier
                        .weight(1f)
                        .clickable(onClick = onConfigureEndpoint)
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(
                            text = "WORKER STATUS",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = when (connectionState) {
                                is BackendConnectionState.Connected -> "Connected"
                                is BackendConnectionState.SavedUnverified -> "Saved (Unprobed)"
                                is BackendConnectionState.Checking -> "Probing..."
                                is BackendConnectionState.Error -> "Error"
                                is BackendConnectionState.NotConfigured -> "Unlinked"
                            },
                            style = MaterialTheme.typography.titleMedium,
                            color = when (connectionState) {
                                is BackendConnectionState.Connected -> AciBlueBright
                                is BackendConnectionState.Error -> StatusError
                                else -> MaterialTheme.colorScheme.onBackground
                            }
                        )
                    }
                }
            }
        }

        EndpointSummaryRow(
            connectionState = connectionState,
            onConfigureClick = onConfigureEndpoint
        )
    }
}

@Composable
private fun ConversationTurnCard(turn: ConversationTurn) {
    val timeText = remember(turn.timestampMillis) {
        SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(turn.timestampMillis))
    }

    when (turn.role) {
        TurnRole.User -> {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                Surface(
                    color = AciBlueContainer,
                    shape = RoundedCornerShape(
                        topStart = 16.dp,
                        topEnd = 16.dp,
                        bottomStart = 16.dp,
                        bottomEnd = 4.dp
                    ),
                    border = BorderStroke(1.dp, AciBluePrimary.copy(alpha = 0.35f)),
                    modifier = Modifier.widthIn(max = 520.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = turn.content,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        if (turn.attachedFileNames.isNotEmpty()) {
                            Text(
                                text = "Attached: ${turn.attachedFileNames.joinToString()}",
                                style = MaterialTheme.typography.labelSmall,
                                color = AciBlueBright
                            )
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = timeText,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (turn.status == TurnStatus.BlockedNotConfigured) {
                                StatusPill(
                                    label = "NOT SENT · UNLINKED",
                                    dotColor = StatusWarning,
                                    containerColor = StatusWarningContainer,
                                    contentColor = StatusWarning
                                )
                            } else if (turn.status == TurnStatus.Failed) {
                                StatusPill(
                                    label = "FAILED",
                                    dotColor = StatusError,
                                    containerColor = StatusErrorContainer,
                                    contentColor = StatusError
                                )
                            }
                        }
                    }
                }
            }
        }
        TurnRole.Assistant -> {
            AciCard(elevated = false) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "ACI",
                        style = MaterialTheme.typography.labelMedium,
                        color = AciBlueBright
                    )
                    Text(
                        text = timeText,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = turn.content,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
            }
        }
        TurnRole.SystemNotice -> {
            Surface(
                color = if (turn.status == TurnStatus.Failed) StatusErrorContainer else StatusIdleContainer,
                shape = MaterialTheme.shapes.medium,
                border = BorderStroke(
                    1.dp,
                    if (turn.status == TurnStatus.Failed) StatusError.copy(alpha = 0.35f) else CharcoalHairline
                ),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.Top
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Info,
                        contentDescription = null,
                        tint = if (turn.status == TurnStatus.Failed) StatusError else StatusIdle,
                        modifier = Modifier.size(18.dp)
                    )
                    Text(
                        text = turn.content,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}
