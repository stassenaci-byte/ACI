package com.example.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudQueue
import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import android.widget.Toast
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.ImageSearch
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Save
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.OutlinedButton
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.example.R
import com.example.core.audio.AciTtsPlayer
import com.example.core.audio.rememberAciTtsPlayer
import com.example.core.media.ImageUrlSafety
import com.example.core.model.AiConfigInfo
import com.example.core.model.BackendConnectionState
import com.example.core.model.ConversationSummary
import com.example.core.model.ConversationTurn
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.DriveAccountSlot
import com.example.core.model.DriveFileItem
import com.example.core.model.DriveSlotStatus
import com.example.core.model.StagedFile
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import com.example.ui.AttachedDriveFile
import com.example.ui.components.AciCard
import com.example.ui.components.AciClipboard
import com.example.ui.components.AciRemoteImage
import com.example.ui.components.ClipboardCopyResult
import com.example.ui.components.EndpointSummaryRow
import com.example.ui.components.OfflineDeviceWarningBanner
import com.example.ui.components.StatusPill
import kotlinx.coroutines.delay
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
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
    modifier: Modifier = Modifier,
    aiConfig: AiConfigInfo = AiConfigInfo(),
    selectedModel: String = aiConfig.defaultModel,
    onSelectModel: (String) -> Unit = {},
    attachedDriveFiles: List<AttachedDriveFile> = emptyList(),
    onToggleAttachDriveFile: (Int, DriveFileItem) -> Unit = { _, _ -> },
    driveSlots: List<DriveAccountSlot> = emptyList(),
    saveReplyToDriveSlot: Int? = null,
    saveReplyToDriveName: String = "aci-summary.md",
    onConfigureSaveReplyToDrive: (Int?, String?) -> Unit = { _, _ -> },
    onNavigateToStorage: () -> Unit = {},
    saveReplyAsCreationTitle: String? = null,
    onConfigureSaveReplyAsCreation: (String?) -> Unit = {},
    conversations: List<ConversationSummary> = emptyList(),
    activeConversationId: String? = null,
    conversationSearchQuery: String = "",
    isLoadingConversations: Boolean = false,
    isRestoredFromCache: Boolean = false,
    onOpenConversation: (String) -> Unit = {},
    onRefreshConversations: (String?) -> Unit = {},
    onConversationSearchChange: (String) -> Unit = {},
    onRenameConversation: (String, String) -> Unit = { _, _ -> },
    onDeleteConversation: (String) -> Unit = {},
    onRetryTurn: (ConversationTurn) -> Unit = {},
    onNavigateToTasks: () -> Unit = {},
    onNavigateToIntegrations: () -> Unit = {},
    onNavigateToIncome: () -> Unit = {},
    onNavigateToImages: () -> Unit = {},
    onNavigateToMicroworker: () -> Unit = {},
    onNavigateToOpportunities: () -> Unit = {},
    onNavigateToIntelligence: () -> Unit = {},
    selectedProvider: String = "auto",
    onSelectProvider: (String) -> Unit = {},
    openaiAllowedModels: List<String> = emptyList(),
    openaiPaidEnabled: Boolean = false,
    openaiConfigured: Boolean = false,
    onCopyFeedback: ((String) -> Unit)? = null
) {
    var showAttachSheet by remember { mutableStateOf(false) }
    var showModelDialog by remember { mutableStateOf(false) }
    var showSaveDriveDialog by remember { mutableStateOf(false) }
    var showSaveCreationDialog by remember { mutableStateOf(false) }
    var showConversationsSheet by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val voiceOutput = rememberAciTtsPlayer()
    val latestAssistantReply = turns.lastOrNull { it.role == TurnRole.Assistant && it.content.isNotBlank() }?.content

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

    val context = LocalContext.current
    val ttsPlayer = rememberAciTtsPlayer()
    val voiceLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!spoken.isNullOrEmpty()) {
                val updated = if (promptDraft.isBlank()) spoken else "${promptDraft.trimEnd()} $spoken"
                onPromptChange(updated)
            }
        }
    }

    val latestTurn = turns.lastOrNull()
    LaunchedEffect(turns.size, latestTurn?.id, latestTurn?.content, latestTurn?.status) {
        if (turns.isNotEmpty()) {
            // Four stable items precede the conversation turns: network warning,
            // model bar, quick-access row, and session header. Scroll to the real
            // final LazyColumn item, not turns.lastIndex (which stops too early).
            listState.animateScrollToItem(turns.size + 3)
        }
    }

    val attachedFiles = remember(stagedFiles, attachedFileIds) {
        stagedFiles.filter { it.id in attachedFileIds }
    }
    val writableDriveSlots = remember(driveSlots) {
        driveSlots.filter { it.status == DriveSlotStatus.Linked && it.canWrite }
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
                modifier = Modifier
                    .fillMaxSize()
                    .testTag("chat_message_list")
            ) {
                item(key = "network_warning") {
                    OfflineDeviceWarningBanner(networkStatus = networkStatus)
                }

                item(key = "gemini_model_bar") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Surface(
                            color = CharcoalSurface,
                            shape = RoundedCornerShape(20.dp),
                            border = BorderStroke(1.dp, CharcoalHairline),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .clickable { showModelDialog = true }
                                .testTag("home_model_selector")
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.AutoAwesome,
                                    contentDescription = null,
                                    tint = if (aiConfig.configured) StatusVerified else AciBlueBright,
                                    modifier = Modifier.size(15.dp)
                                )
                                Text(
                                    text = when (selectedProvider) {
                                        "openai" -> "OpenAI · $selectedModel"
                                        "gemini" -> "Gemini · $selectedModel"
                                        else -> selectedModel
                                    },
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onBackground
                                )
                            }
                        }

                        Row(
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            IconButton(
                                onClick = onNavigateToImages,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_images_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.ImageSearch,
                                    contentDescription = "Image retrieval and vision",
                                    tint = AciBlueBright
                                )
                            }
                            IconButton(
                                onClick = {
                                    onRefreshConversations(null)
                                    showConversationsSheet = true
                                },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_conversations_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.History,
                                    contentDescription = "Conversation library",
                                    tint = AciBlueBright
                                )
                            }
                            Surface(
                                color = if (saveReplyAsCreationTitle != null) StatusVerifiedContainer else CharcoalSurface,
                                shape = RoundedCornerShape(20.dp),
                                border = BorderStroke(
                                    1.dp,
                                    if (saveReplyAsCreationTitle != null) StatusVerified else CharcoalHairline
                                ),
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .clickable { showSaveCreationDialog = true }
                                    .testTag("home_save_creation_chip")
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Save,
                                        contentDescription = null,
                                        tint = if (saveReplyAsCreationTitle != null) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Text(
                                        text = if (saveReplyAsCreationTitle != null) "R2 Creation ON" else "Save Creation",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (saveReplyAsCreationTitle != null) StatusVerified else MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }

                            if (writableDriveSlots.isNotEmpty()) {
                                Surface(
                                    color = if (saveReplyToDriveSlot != null) AciBlueContainer else CharcoalSurface,
                                    shape = RoundedCornerShape(20.dp),
                                    border = BorderStroke(
                                        1.dp,
                                        if (saveReplyToDriveSlot != null) AciBluePrimary else CharcoalHairline
                                    ),
                                    modifier = Modifier
                                        .minimumInteractiveComponentSize()
                                        .clickable { showSaveDriveDialog = true }
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.Save,
                                            contentDescription = null,
                                            tint = if (saveReplyToDriveSlot != null) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.size(14.dp)
                                        )
                                        Text(
                                            text = if (saveReplyToDriveSlot != null) "Save -> DRV-0$saveReplyToDriveSlot" else "Save to Drive",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = if (saveReplyToDriveSlot != null) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                item(key = "home_quick_access_bar") {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("home_quick_access_row")
                    ) {
                        item(key = "chip_intelligence") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToIntelligence,
                                label = { Text("Intelligence", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_intelligence")
                            )
                        }
                        item(key = "chip_integrations") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToIntegrations,
                                label = { Text("Integrations", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_integrations")
                            )
                        }
                        item(key = "chip_microworker") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToMicroworker,
                                label = { Text("Microworker", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_microworker")
                            )
                        }
                        item(key = "chip_opportunities") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToOpportunities,
                                label = { Text("Opportunities", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_opportunities")
                            )
                        }
                        item(key = "chip_images") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToImages,
                                label = { Text("Images", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_images")
                            )
                        }
                        item(key = "chip_tasks") {
                            FilterChip(
                                selected = false,
                                onClick = onNavigateToTasks,
                                label = { Text("Tasks", maxLines = 1) },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("home_chip_tasks")
                            )
                        }
                    }
                }

                if (turns.isEmpty()) {
                    item(key = "home_welcome_card") {
                        HomeWelcomeSurface(
                            connectionState = connectionState,
                            stagedFileCount = stagedFiles.size,
                            linkedDriveCount = driveSlots.count { it.status == DriveSlotStatus.Linked },
                            onConfigureEndpoint = onNavigateToSettings,
                            onOpenFiles = onNavigateToFiles,
                            onOpenStorage = onNavigateToStorage,
                            onOpenTasks = onNavigateToTasks,
                            onOpenIntegrations = onNavigateToIntegrations,
                            onOpenIncome = onNavigateToIncome,
                            onOpenMicroworker = onNavigateToMicroworker,
                            onOpenOpportunities = onNavigateToOpportunities
                        )
                    }
                } else {
                    item(key = "session_header") {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f)
                            ) {
                                Text(
                                    text = "ACTIVE SESSION · ${turns.size} EVENT(S)",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                if (isRestoredFromCache) {
                                    StatusPill(
                                        label = "CACHED",
                                        dotColor = StatusWarning,
                                        containerColor = StatusWarningContainer,
                                        contentColor = StatusWarning
                                    )
                                }
                            }
                            TextButton(
                                onClick = onClearConversation,
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("clear_session_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.DeleteOutline,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.size(4.dp))
                                Text("New")
                            }
                        }
                    }

                    items(turns, key = { it.id }) { turn ->
                        ConversationTurnCard(
                            turn = turn,
                            onRetryTurn = onRetryTurn,
                            ttsPlayer = ttsPlayer,
                            onCopyFeedback = onCopyFeedback
                        )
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
                if (attachedFiles.isNotEmpty() || attachedDriveFiles.isNotEmpty()) {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        items(attachedDriveFiles, key = { "${it.slotIndex}_${it.file.id}" }) { attached ->
                            InputChip(
                                selected = true,
                                onClick = { onToggleAttachDriveFile(attached.slotIndex, attached.file) },
                                label = {
                                    Text(
                                        text = "DRV-0${attached.slotIndex}: ${attached.file.name}",
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                },
                                leadingIcon = {
                                    Icon(
                                        imageVector = Icons.Outlined.CloudQueue,
                                        contentDescription = null,
                                        modifier = Modifier.size(14.dp)
                                    )
                                },
                                trailingIcon = {
                                    Icon(
                                        imageVector = Icons.Outlined.Close,
                                        contentDescription = "Remove Drive source ${attached.file.name}",
                                        modifier = Modifier.size(14.dp)
                                    )
                                },
                                colors = InputChipDefaults.inputChipColors(
                                    selectedContainerColor = StatusVerifiedContainer,
                                    selectedLabelColor = StatusVerified,
                                    selectedLeadingIconColor = StatusVerified,
                                    selectedTrailingIconColor = StatusVerified
                                )
                            )
                        }

                        items(attachedFiles, key = { it.id }) { file ->
                            Surface(
                                color = AciBlueContainer.copy(alpha = 0.55f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, AciBlueBright.copy(alpha = 0.35f)),
                                modifier = Modifier.widthIn(min = 170.dp, max = 230.dp)
                            ) {
                                Row(
                                    modifier = Modifier.padding(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp)
                                ) {
                                    if (file.mimeType.startsWith("image/")) {
                                        AsyncImage(
                                            model = Uri.parse(file.uriString),
                                            contentDescription = file.displayName,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.size(52.dp).clip(RoundedCornerShape(8.dp))
                                        )
                                    } else {
                                        Surface(
                                            color = CharcoalSurface,
                                            shape = RoundedCornerShape(8.dp),
                                            modifier = Modifier.size(52.dp)
                                        ) {
                                            Box(contentAlignment = Alignment.Center) {
                                                Icon(
                                                    imageVector = if (file.mimeType.contains("pdf") ||
                                                        file.mimeType.contains("document")) {
                                                        Icons.Outlined.Description
                                                    } else {
                                                        Icons.Outlined.AttachFile
                                                    },
                                                    contentDescription = null,
                                                    tint = AciBlueBright,
                                                    modifier = Modifier.size(25.dp)
                                                )
                                            }
                                        }
                                    }
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = file.displayName,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                        Text(
                                            text = file.mimeType.substringAfter('/').take(18),
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    IconButton(
                                        onClick = { onToggleAttachFile(file.id) },
                                        modifier = Modifier.size(32.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.Close,
                                            contentDescription = stringResource(R.string.cd_remove_file),
                                            tint = AciBlueBright,
                                            modifier = Modifier.size(16.dp)
                                        )
                                    }
                                }
                            }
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
                                    if (attachedDriveFiles.isNotEmpty()) {
                                        "Ask Gemini about attached Drive files..."
                                    } else {
                                        "Ask Gemini ($selectedModel)..."
                                    }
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

                    IconButton(
                        onClick = {
                            if (voiceOutput.isSpeaking) voiceOutput.stop()
                            else latestAssistantReply?.let { voiceOutput.speak(it) }
                        },
                        enabled = latestAssistantReply != null,
                        modifier = Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(CharcoalSurface)
                            .testTag("home_voice_output_button")
                    ) {
                        Icon(
                            imageVector = if (voiceOutput.isSpeaking) Icons.Outlined.Stop else Icons.AutoMirrored.Outlined.VolumeUp,
                            contentDescription = if (voiceOutput.isSpeaking) "Stop voice playback" else "Read latest ACI reply aloud",
                            tint = if (latestAssistantReply != null) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    IconButton(
                        onClick = {
                            val recognitionLocale = java.util.Locale.getDefault().toLanguageTag()
                            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                                putExtra(
                                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                                )
                                // Ask the device recognizer to use the phone's selected
                                // language/locale rather than guessing a different language.
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE, recognitionLocale)
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, recognitionLocale)
                                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                                putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak your prompt for ACI")
                            }
                            runCatching { voiceLauncher.launch(intent) }.onFailure {
                                Toast.makeText(
                                    context,
                                    "Speech recognition is not available on this device.",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        },
                        modifier = Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(CharcoalSurface)
                            .testTag("home_voice_input_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Mic,
                            contentDescription = stringResource(R.string.cd_voice_input),
                            tint = AciBlueBright
                        )
                    }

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

    if (showModelDialog) {
        val visibleModels = if (selectedProvider == "openai") {
            openaiAllowedModels.ifEmpty { listOf("gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o") }
        } else {
            aiConfig.allowedModels
        }
        AlertDialog(
            onDismissRequest = { showModelDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Select AI Provider & Model") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("auto" to "Auto", "gemini" to "Gemini", "openai" to "OpenAI (Paid)").forEach { (key, label) ->
                            FilterChip(
                                selected = selectedProvider == key,
                                onClick = {
                                    onSelectProvider(key)
                                    val defaultForProvider = if (key == "openai") {
                                        openaiAllowedModels.firstOrNull() ?: "gpt-4o-mini"
                                    } else {
                                        aiConfig.defaultModel
                                    }
                                    onSelectModel(defaultForProvider)
                                },
                                label = { Text(label, maxLines = 1) },
                                modifier = Modifier
                                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                    .testTag("provider_chip_$key")
                            )
                        }
                    }
                    if (selectedProvider == "openai" && (!openaiConfigured || !openaiPaidEnabled)) {
                        Text(
                            text = if (!openaiConfigured) {
                                "OPENAI_API_KEY is not configured on the Worker yet."
                            } else {
                                "Paid OpenAI usage is OFF. Enable it in Integrations before sending OpenAI turns."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusWarning
                        )
                    }
                    visibleModels.forEach { model ->
                        val isSelected = model == selectedModel
                        Surface(
                            color = if (isSelected) AciBlueContainer else CharcoalSurface,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .minimumInteractiveComponentSize()
                                .clickable {
                                    onSelectModel(model)
                                    showModelDialog = false
                                }
                        ) {
                            Text(
                                text = model,
                                style = MaterialTheme.typography.bodyLarge,
                                color = if (isSelected) AciBlueBright else MaterialTheme.colorScheme.onBackground,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showModelDialog = false }) {
                    Text("Close", color = AciBlueBright)
                }
            }
        )
    }

    if (showSaveDriveDialog) {
        var enabled by remember(saveReplyToDriveSlot) { mutableStateOf(saveReplyToDriveSlot != null) }
        var chosenSlot by remember(saveReplyToDriveSlot) {
            mutableStateOf(saveReplyToDriveSlot ?: writableDriveSlots.firstOrNull()?.slotIndex)
        }
        var targetName by remember(saveReplyToDriveName) { mutableStateOf(saveReplyToDriveName) }

        AlertDialog(
            onDismissRequest = { showSaveDriveDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Save Reply to Google Drive") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clickable { enabled = !enabled }
                    ) {
                        Checkbox(checked = enabled, onCheckedChange = { enabled = it })
                        Text("Upload next Gemini reply as Markdown")
                    }
                    if (enabled) {
                        writableDriveSlots.forEach { slot ->
                            Surface(
                                color = if (chosenSlot == slot.slotIndex) AciBlueContainer else CharcoalSurface,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .minimumInteractiveComponentSize()
                                    .clickable { chosenSlot = slot.slotIndex }
                            ) {
                                Text(
                                    text = "${slot.slotCode} · ${slot.linkedEmail ?: "Writable Slot"}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.padding(10.dp)
                                )
                            }
                        }
                        OutlinedTextField(
                            value = targetName,
                            onValueChange = { targetName = it },
                            label = { Text("File name") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onConfigureSaveReplyToDrive(
                            if (enabled) chosenSlot else null,
                            targetName
                        )
                        showSaveDriveDialog = false
                    }
                ) {
                    Text("Apply", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showSaveDriveDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (showSaveCreationDialog) {
        var enabled by remember(saveReplyAsCreationTitle) { mutableStateOf(saveReplyAsCreationTitle != null) }
        var titleText by remember(saveReplyAsCreationTitle) {
            mutableStateOf(saveReplyAsCreationTitle ?: "Gemini Research Brief")
        }

        AlertDialog(
            onDismissRequest = { showSaveCreationDialog = false },
            containerColor = CharcoalElevated,
            title = { Text("Save Reply as R2 Creation") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clickable { enabled = !enabled }
                    ) {
                        Checkbox(checked = enabled, onCheckedChange = { enabled = it })
                        Text("Persist next reply in D1 & Cloudflare R2")
                    }
                    if (enabled) {
                        OutlinedTextField(
                            value = titleText,
                            onValueChange = { titleText = it },
                            label = { Text("Creation title") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onConfigureSaveReplyAsCreation(if (enabled) titleText else null)
                        showSaveCreationDialog = false
                    }
                ) {
                    Text("Apply", color = AciBlueBright)
                }
            },
            dismissButton = {
                TextButton(onClick = { showSaveCreationDialog = false }) {
                    Text("Cancel")
                }
            }
        )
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
                    headlineContent = { Text("Attach Google Drive Files") },
                    supportingContent = { Text("Browse & attach files from connected Drive slots in Storage") },
                    leadingContent = {
                        Icon(Icons.Outlined.CloudQueue, contentDescription = null, tint = StatusVerified)
                    },
                    colors = ListItemDefaults.colors(containerColor = CharcoalSurface),
                    modifier = Modifier
                        .clickable {
                            showAttachSheet = false
                            onNavigateToStorage()
                        }
                        .testTag("sheet_pick_drive")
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

    if (showConversationsSheet) {
        ConversationLibrarySheet(
            conversations = conversations,
            activeConversationId = activeConversationId,
            searchQuery = conversationSearchQuery,
            isLoading = isLoadingConversations,
            onDismiss = { showConversationsSheet = false },
            onSearchQueryChange = onConversationSearchChange,
            onRefresh = onRefreshConversations,
            onNewChat = onClearConversation,
            onOpenConversation = onOpenConversation,
            onRenameConversation = onRenameConversation,
            onDeleteConversation = onDeleteConversation
        )
    }
}

@Composable
private fun HomeWelcomeSurface(
    connectionState: BackendConnectionState,
    stagedFileCount: Int,
    linkedDriveCount: Int,
    onConfigureEndpoint: () -> Unit,
    onOpenFiles: () -> Unit,
    onOpenStorage: () -> Unit,
    onOpenTasks: () -> Unit = {},
    onOpenIntegrations: () -> Unit = {},
    onOpenIncome: () -> Unit = {},
    onOpenMicroworker: () -> Unit = {},
    onOpenOpportunities: () -> Unit = {}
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
                text = "Persistent cognitive workspace architected for Cloudflare Workers, D1 memory, Gemini inference, and 5-slot Google Drive grounding.",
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
                        .clickable(onClick = onOpenStorage)
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(
                            text = "GOOGLE DRIVE",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "$linkedDriveCount / 5 linked",
                            style = MaterialTheme.typography.titleMedium,
                            color = if (linkedDriveCount > 0) StatusVerified else MaterialTheme.colorScheme.onBackground
                        )
                    }
                }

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
                            text = "WORKER",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = when (connectionState) {
                                is BackendConnectionState.Connected -> "Ready"
                                is BackendConnectionState.SavedUnverified -> "Saved"
                                is BackendConnectionState.Checking -> "Probing"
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
                    .minimumInteractiveComponentSize()
                    .clickable(onClick = onOpenTasks)
                    .testTag("home_open_tasks")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "TASKS",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = "Approvals",
                        style = MaterialTheme.typography.labelLarge,
                        color = AciBlueBright
                    )
                }
            }
            Surface(
                color = CharcoalSurface,
                shape = MaterialTheme.shapes.small,
                border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                modifier = Modifier
                    .weight(1f)
                    .minimumInteractiveComponentSize()
                    .clickable(onClick = onOpenIntegrations)
                    .testTag("home_open_integrations")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "AI ROUTER",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = "Services",
                        style = MaterialTheme.typography.labelLarge,
                        color = AciBlueBright
                    )
                }
            }
            Surface(
                color = CharcoalSurface,
                shape = MaterialTheme.shapes.small,
                border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                modifier = Modifier
                    .weight(1f)
                    .minimumInteractiveComponentSize()
                    .clickable(onClick = onOpenIncome)
                    .testTag("home_open_income")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "NAMIBIA",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = "Income",
                        style = MaterialTheme.typography.labelLarge,
                        color = AciBlueBright
                    )
                }
            }
        }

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
                    .minimumInteractiveComponentSize()
                    .clickable(onClick = onOpenMicroworker)
                    .testTag("home_open_microworker")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "EMPLOYER & ASSIST",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = "Microworker",
                        style = MaterialTheme.typography.labelLarge,
                        color = AciBlueBright
                    )
                }
            }
            Surface(
                color = CharcoalSurface,
                shape = MaterialTheme.shapes.small,
                border = BorderStroke(1.dp, CharcoalHairlineSubtle),
                modifier = Modifier
                    .weight(1f)
                    .minimumInteractiveComponentSize()
                    .clickable(onClick = onOpenOpportunities)
                    .testTag("home_open_opportunities")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "WORKER-SIDE FEED",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = "Opportunities",
                        style = MaterialTheme.typography.labelLarge,
                        color = AciBlueBright
                    )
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
private fun RichAssistantContent(
    content: String,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null
) {
    val imagePattern = remember { Regex("""!\[([^\]]*)\]\((https://[^\s)]+)(?:\s+[^)]*)?\)""") }
    val blocks = remember(content) {
        val result = mutableListOf<Pair<String, String?>>()
        var cursor = 0
        imagePattern.findAll(content).forEach { match ->
            if (match.range.first > cursor) result += content.substring(cursor, match.range.first) to null
            result += (match.groupValues[1].ifBlank { "Attached image" }) to match.groupValues[2]
            cursor = match.range.last + 1
        }
        if (cursor < content.length || result.isEmpty()) result += content.substring(cursor) to null
        result
    }
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { (text, imageUrl) ->
            if (imageUrl != null) {
                val safeUrl = ImageUrlSafety.normalizeSafeHttpsUrl(imageUrl)
                if (safeUrl != null) {
                    AciRemoteImage(
                        thumbnailUrl = safeUrl,
                        originalUrl = safeUrl,
                        contentDescription = text,
                        contentScale = ContentScale.Fit,
                        testTagPrefix = "assistant_inline_media",
                        modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp).clip(RoundedCornerShape(12.dp))
                    )
                    if (text.isNotBlank() && text != "Attached image") {
                        Text(text = text, style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                } else {
                    Text("Image omitted: unsafe or unsupported image URL.",
                        style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                }
            } else if (text.isNotBlank()) {
                Text(
                    text = text.trim(),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier
                        .fillMaxWidth()
                        .combinedClickable(
                            enabled = onLongClick != null,
                            onClick = {},
                            onLongClick = { onLongClick?.invoke() }
                        )
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
private fun ConversationTurnCard(
    turn: ConversationTurn,
    onRetryTurn: (ConversationTurn) -> Unit,
    ttsPlayer: AciTtsPlayer,
    onCopyFeedback: ((String) -> Unit)? = null
) {
    val context = LocalContext.current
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
                        SelectionContainer {
                            Text(
                                text = turn.content,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                        }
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
                                TextButton(
                                    onClick = { onRetryTurn(turn) },
                                    modifier = Modifier
                                        .minimumInteractiveComponentSize()
                                        .testTag("retry_turn_button")
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Refresh,
                                        contentDescription = null,
                                        tint = AciBlueBright,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(modifier = Modifier.size(4.dp))
                                    Text("Retry", color = AciBlueBright)
                                }
                            }
                        }
                    }
                }
            }
        }
        TurnRole.Assistant -> {
            var copyState by remember(turn.id, turn.content) { mutableStateOf<ClipboardCopyResult?>(null) }
            LaunchedEffect(copyState) {
                if (copyState != null) {
                    delay(2200)
                    copyState = null
                }
            }

            AciCard(elevated = false) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(
                            text = "ACI",
                            style = MaterialTheme.typography.labelMedium,
                            color = AciBlueBright
                        )
                        turn.model?.let { modelName ->
                            StatusPill(
                                label = modelName,
                                dotColor = StatusVerified,
                                containerColor = StatusVerifiedContainer,
                                contentColor = StatusVerified
                            )
                        }
                        if (turn.evaluation?.verdict == "needs_review" || turn.evaluation?.verdict == "weak") {
                            StatusPill(
                                label = if (turn.evaluation.verdict == "weak") "NEEDS WORK" else "REVIEW",
                                dotColor = StatusWarning,
                                containerColor = StatusWarningContainer,
                                contentColor = StatusWarning
                            )
                        }
                    }
                    val usageText = turn.usage?.let {
                        "${it.totalTokens} tok" + (turn.latencyMs?.let { ms -> " · ${ms}ms" } ?: "")
                    }
                    Text(
                        text = if (usageText != null) "$usageText · $timeText" else timeText,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Spacer(modifier = Modifier.height(6.dp))
                // Keep the long-press handler as the direct text gesture target.
                // Wrapping this Text in SelectionContainer competes for the same
                // long-press gesture and can prevent the explicit copy action firing.
                val copyResponse = {
                    val result = AciClipboard.copyPlainText(
                        context = context,
                        label = "ACI Response",
                        text = turn.content
                    )
                    copyState = result
                    val message = when (result) {
                        is ClipboardCopyResult.Success -> "Response copied"
                        is ClipboardCopyResult.Failure -> "Copy failed: ${result.reason}"
                    }
                    if (onCopyFeedback != null) {
                        onCopyFeedback(message)
                    } else {
                        Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                    }
                }
                RichAssistantContent(
                    content = turn.content,
                    modifier = Modifier.fillMaxWidth().testTag("response_text"),
                    onLongClick = copyResponse
                )

                Spacer(modifier = Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    val isCopySuccess = copyState is ClipboardCopyResult.Success
                    val isCopyFailure = copyState is ClipboardCopyResult.Failure
                    OutlinedButton(
                        onClick = copyResponse,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        border = BorderStroke(
                            1.dp,
                            when {
                                isCopySuccess -> StatusVerified
                                isCopyFailure -> StatusError
                                else -> CharcoalHairline
                            }
                        ),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .heightIn(min = 48.dp)
                            .testTag("copy_response_button")
                    ) {
                        Icon(
                            imageVector = when {
                                isCopySuccess -> Icons.Outlined.Check
                                isCopyFailure -> Icons.Outlined.ErrorOutline
                                else -> Icons.Outlined.ContentCopy
                            },
                            contentDescription = "Copy response",
                            tint = when {
                                isCopySuccess -> StatusVerified
                                isCopyFailure -> StatusError
                                else -> MaterialTheme.colorScheme.onSurfaceVariant
                            },
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = when {
                                isCopySuccess -> "Copied"
                                isCopyFailure -> "Copy failed"
                                else -> "Copy"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = when {
                                isCopySuccess -> StatusVerified
                                isCopyFailure -> StatusError
                                else -> MaterialTheme.colorScheme.onSurface
                            }
                        )
                    }

                    val isSpeakingThisTurn = ttsPlayer.activeUtteranceId == turn.id && ttsPlayer.isSpeaking
                    OutlinedButton(
                        onClick = {
                            if (isSpeakingThisTurn) {
                                ttsPlayer.stop()
                            } else {
                                ttsPlayer.speak(turn.content, turn.id)
                            }
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        border = BorderStroke(1.dp, if (isSpeakingThisTurn) AciBlueBright else CharcoalHairline),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .heightIn(min = 48.dp)
                            .testTag("read_aloud_button")
                    ) {
                        Icon(
                            imageVector = if (isSpeakingThisTurn) {
                                Icons.Outlined.Stop
                            } else {
                                Icons.AutoMirrored.Outlined.VolumeUp
                            },
                            contentDescription = stringResource(
                                if (isSpeakingThisTurn) R.string.cd_stop_aloud else R.string.cd_read_aloud
                            ),
                            tint = if (isSpeakingThisTurn) AciBlueBright else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = if (isSpeakingThisTurn) "Stop" else "Read aloud",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (isSpeakingThisTurn) AciBlueBright else MaterialTheme.colorScheme.onSurface
                        )
                    }
                }

                if (turn.retrievedMemoryCount > 0) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "${turn.retrievedMemoryCount} memory item(s) retrieved for context",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                if (turn.retrievedImages.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("chat_retrieved_images_row")
                    ) {
                        items(turn.retrievedImages, key = { it.id }) { img ->
                            val safeSourceUrl = ImageUrlSafety.normalizeSafeHttpsUrl(img.sourcePageUrl)
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                                modifier = Modifier
                                    .widthIn(min = 160.dp, max = 180.dp)
                                    .clickable(enabled = safeSourceUrl != null) {
                                        if (safeSourceUrl != null) {
                                            runCatching {
                                                context.startActivity(
                                                    Intent(Intent.ACTION_VIEW, Uri.parse(safeSourceUrl))
                                                )
                                            }
                                        }
                                    }
                                    .testTag("chat_retrieved_image_card")
                            ) {
                                Column {
                                    AciRemoteImage(
                                        thumbnailUrl = img.thumbnailUrl,
                                        originalUrl = img.originalUrl,
                                        contentDescription = img.title,
                                        contentScale = ContentScale.Crop,
                                        testTagPrefix = "chat_image_${img.id}",
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(104.dp)
                                    )
                                    Column(modifier = Modifier.padding(8.dp)) {
                                        Text(
                                            text = img.title,
                                            style = MaterialTheme.typography.labelMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                        Text(
                                            text = "${img.provider.uppercase()} · ${img.license}".trim(),
                                            style = MaterialTheme.typography.labelSmall,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                        if (img.attribution.isNotBlank()) {
                                            Text(
                                                text = img.attribution,
                                                style = MaterialTheme.typography.labelSmall,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (turn.toolInvocations.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(8.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.testTag("chat_tool_invocations_row")
                    ) {
                        turn.toolInvocations.forEach { inv ->
                            val isWarning = inv.status != "ok"
                            StatusPill(
                                label = "${inv.tool} · ${inv.status}",
                                dotColor = if (isWarning) StatusWarning else AciBlueBright,
                                containerColor = if (isWarning) StatusWarningContainer else AciBlueContainer,
                                contentColor = if (isWarning) StatusWarning else AciBlueBright
                            )
                        }
                    }
                }

                if (turn.sources.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        turn.sources.forEach { src ->
                            StatusPill(
                                label = if (src.driveSlotIndex != null) {
                                    "DRV-0${src.driveSlotIndex}: ${src.fileName} (${src.groundingMode})"
                                } else {
                                    src.fileName
                                },
                                dotColor = AciBlueBright,
                                containerColor = AciBlueContainer,
                                contentColor = AciBlueBright
                            )
                        }
                    }
                }

                if (turn.warnings.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Surface(
                        color = StatusWarningContainer,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = turn.warnings.joinToString("\n"),
                            style = MaterialTheme.typography.bodySmall,
                            color = StatusWarning,
                            modifier = Modifier.padding(8.dp)
                        )
                    }
                }

                turn.savedToDriveFileName?.let { savedName ->
                    Spacer(modifier = Modifier.height(8.dp))
                    StatusPill(
                        label = "SAVED TO DRIVE: $savedName",
                        dotColor = StatusVerified,
                        containerColor = StatusVerifiedContainer,
                        contentColor = StatusVerified
                    )
                }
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
