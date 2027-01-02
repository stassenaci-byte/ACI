package com.example.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesomeMosaic
import androidx.compose.material.icons.filled.ChatBubble
import androidx.compose.material.icons.filled.CloudQueue
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.outlined.AutoAwesomeMosaic
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CloudQueue
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.example.R
import com.example.core.model.DriveSlotStatus
import com.example.core.model.OwnerAuthState
import com.example.ui.components.AciTopBar
import com.example.ui.components.ActiveTaskBanner
import com.example.ui.screens.ComposioScreen
import com.example.ui.screens.CreationsScreen
import com.example.ui.screens.DrawingStudioScreen
import com.example.ui.screens.FilesScreen
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.ImageStudioScreen
import com.example.ui.screens.IncomeScreen
import com.example.ui.screens.IntegrationsScreen
import com.example.ui.screens.IntelligenceHubScreen
import com.example.ui.screens.KnowledgeScreen
import com.example.ui.screens.MicroworkerScreen
import com.example.ui.screens.OpportunityDashboardScreen
import com.example.ui.screens.SelfImprovementScreen
import com.example.ui.screens.SettingsScreen
import com.example.ui.screens.StorageScreen
import com.example.ui.screens.TasksScreen
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.CharcoalBase
import com.example.ui.theme.CharcoalHairlineSubtle
import kotlinx.coroutines.launch

object AciRoutes {
    const val ROUTE_HOME = "home"
    const val ROUTE_FILES = "files"
    const val ROUTE_CREATIONS = "creations"
    const val ROUTE_MEMORY = "memory"
    const val ROUTE_STORAGE = "storage"
    const val ROUTE_SETTINGS = "settings"
    const val ROUTE_IMPROVEMENTS = "improvements"
    const val ROUTE_TASKS = "tasks"
    const val ROUTE_INTEGRATIONS = "integrations"
    const val ROUTE_INCOME = "income"
    const val ROUTE_MICROWORKER = "microworker"
    const val ROUTE_DRAWING = "drawing"
    const val ROUTE_IMAGES = "images"
    const val ROUTE_OPPORTUNITIES = "opportunities"
    const val ROUTE_INTELLIGENCE = "intelligence"
    const val ROUTE_COMPOSIO = "composio"
}

private data class TopLevelDestination(
    val route: String,
    val labelRes: Int,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val testTag: String
)

private val topLevelDestinations = listOf(
    TopLevelDestination(
        route = AciRoutes.ROUTE_HOME,
        labelRes = R.string.nav_home,
        selectedIcon = Icons.Filled.ChatBubble,
        unselectedIcon = Icons.Outlined.ChatBubbleOutline,
        testTag = "nav_tab_home"
    ),
    TopLevelDestination(
        route = AciRoutes.ROUTE_FILES,
        labelRes = R.string.nav_files,
        selectedIcon = Icons.Filled.Folder,
        unselectedIcon = Icons.Outlined.FolderOpen,
        testTag = "nav_tab_files"
    ),
    TopLevelDestination(
        route = AciRoutes.ROUTE_CREATIONS,
        labelRes = R.string.nav_creations,
        selectedIcon = Icons.Filled.AutoAwesomeMosaic,
        unselectedIcon = Icons.Outlined.AutoAwesomeMosaic,
        testTag = "nav_tab_creations"
    ),
    TopLevelDestination(
        route = AciRoutes.ROUTE_MEMORY,
        labelRes = R.string.nav_memory,
        selectedIcon = Icons.Filled.Memory,
        unselectedIcon = Icons.Outlined.Memory,
        testTag = "nav_tab_memory"
    ),
    TopLevelDestination(
        route = AciRoutes.ROUTE_STORAGE,
        labelRes = R.string.nav_storage,
        selectedIcon = Icons.Filled.CloudQueue,
        unselectedIcon = Icons.Outlined.CloudQueue,
        testTag = "nav_tab_storage"
    )
)

@Composable
fun AciAppShell(viewModel: AciViewModel) {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = backStackEntry?.destination
    val currentRoute = currentDestination?.route ?: AciRoutes.ROUTE_HOME
    val isSettingsRoute = currentRoute == AciRoutes.ROUTE_SETTINGS
    val isSecondaryRoute = isSettingsRoute ||
        currentRoute == AciRoutes.ROUTE_IMPROVEMENTS ||
        currentRoute == AciRoutes.ROUTE_TASKS ||
        currentRoute == AciRoutes.ROUTE_INTEGRATIONS ||
        currentRoute == AciRoutes.ROUTE_INCOME ||
        currentRoute == AciRoutes.ROUTE_MICROWORKER ||
        currentRoute == AciRoutes.ROUTE_DRAWING ||
        currentRoute == AciRoutes.ROUTE_IMAGES ||
        currentRoute == AciRoutes.ROUTE_OPPORTUNITIES ||
        currentRoute == AciRoutes.ROUTE_INTELLIGENCE ||
        currentRoute == AciRoutes.ROUTE_COMPOSIO

    val context = LocalContext.current
    val snackbarHostState = remember { SnackbarHostState() }
    val uiScope = rememberCoroutineScope()

    val deviceNetworkStatus by viewModel.deviceNetworkStatus.collectAsStateWithLifecycle()
    val settings by viewModel.settings.collectAsStateWithLifecycle()
    val connectionState by viewModel.connectionState.collectAsStateWithLifecycle()
    val ownerAuthState by viewModel.ownerAuthState.collectAsStateWithLifecycle()
    val backgroundTasks by viewModel.backgroundTasks.collectAsStateWithLifecycle()
    val stagedFiles by viewModel.stagedFiles.collectAsStateWithLifecycle()
    val movieAnalysisState by viewModel.movieAnalysisState.collectAsStateWithLifecycle()
    val turns by viewModel.conversationTurns.collectAsStateWithLifecycle()
    val promptDraft by viewModel.promptDraft.collectAsStateWithLifecycle()
    val attachedFileIds by viewModel.attachedFileIds.collectAsStateWithLifecycle()
    val isSendingTurn by viewModel.isSendingTurn.collectAsStateWithLifecycle()
    val creationsState by viewModel.creationsState.collectAsStateWithLifecycle()
    val selectedCategory by viewModel.selectedCreationCategory.collectAsStateWithLifecycle()
    val memoryState by viewModel.memoryState.collectAsStateWithLifecycle()
    val driveSlots by viewModel.driveSlots.collectAsStateWithLifecycle()
    val driveBrowserState by viewModel.driveBrowserState.collectAsStateWithLifecycle()
    val aiConfig by viewModel.aiConfig.collectAsStateWithLifecycle()
    val selectedGeminiModel by viewModel.selectedGeminiModel.collectAsStateWithLifecycle()
    val attachedDriveFiles by viewModel.attachedDriveFiles.collectAsStateWithLifecycle()
    val saveReplyToDriveSlot by viewModel.saveReplyToDriveSlot.collectAsStateWithLifecycle()
    val saveReplyToDriveName by viewModel.saveReplyToDriveName.collectAsStateWithLifecycle()
    val remoteFilesState by viewModel.remoteFilesState.collectAsStateWithLifecycle()
    val storageManagerState by viewModel.storageManagerState.collectAsStateWithLifecycle()
    val githubKnowledgeState by viewModel.githubKnowledgeState.collectAsStateWithLifecycle()
    val saveReplyAsCreationTitle by viewModel.saveReplyAsCreationTitle.collectAsStateWithLifecycle()
    val selfImprovementState by viewModel.selfImprovementState.collectAsStateWithLifecycle()
    val workspaceState by viewModel.workspaceState.collectAsStateWithLifecycle()
    val appUpdateState by viewModel.appUpdateState.collectAsStateWithLifecycle()
    val conversations by viewModel.conversations.collectAsStateWithLifecycle()
    val conversationSearchQuery by viewModel.conversationSearchQuery.collectAsStateWithLifecycle()
    val isLoadingConversations by viewModel.isLoadingConversations.collectAsStateWithLifecycle()
    val persistentMemoryState by viewModel.persistentMemoryState.collectAsStateWithLifecycle()
    val knowledgeFreshnessState by viewModel.knowledgeFreshnessState.collectAsStateWithLifecycle()
    val microworkerState by viewModel.microworkerState.collectAsStateWithLifecycle()
    val microworkerMcpState by viewModel.microworkerMcpState.collectAsStateWithLifecycle()
    val imageStudioState by viewModel.imageStudioState.collectAsStateWithLifecycle()
    val opportunityState by viewModel.opportunityState.collectAsStateWithLifecycle()
    val intelligenceHubState by viewModel.intelligenceHubState.collectAsStateWithLifecycle()
    val composioState by viewModel.composioState.collectAsStateWithLifecycle()
    androidx.compose.runtime.LaunchedEffect(opportunityState.alerts) {
        if (opportunityState.alerts.any { !it.isRead }) {
            com.example.core.notifications.OpportunityNotifier.dispatchNewAlerts(context, opportunityState.alerts)
        }
    }
    val aiUsage by viewModel.aiUsage.collectAsStateWithLifecycle()
    val isLoadingAiUsage by viewModel.isLoadingAiUsage.collectAsStateWithLifecycle()
    val isSavingAiSettings by viewModel.isSavingAiSettings.collectAsStateWithLifecycle()
    val aiUsageError by viewModel.aiUsageError.collectAsStateWithLifecycle()
    val selectedChatProvider by viewModel.selectedChatProvider.collectAsStateWithLifecycle()
    val isRestoredFromCache by viewModel.isRestoredFromCache.collectAsStateWithLifecycle()
    val activeConversationId by viewModel.activeConversationId.collectAsStateWithLifecycle()
    val pendingOAuthUrl by viewModel.pendingOAuthUrl.collectAsStateWithLifecycle()
    val uiNotice by viewModel.uiNotice.collectAsStateWithLifecycle()

    LaunchedEffect(uiNotice) {
        val message = uiNotice
        if (message != null) {
            snackbarHostState.showSnackbar(message)
            viewModel.dismissNotice()
        }
    }

    LaunchedEffect(pendingOAuthUrl) {
        val url = pendingOAuthUrl
        if (url != null) {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }.onFailure {
                snackbarHostState.showSnackbar("No browser available to open OAuth URL.")
            }
            viewModel.consumePendingOAuthUrl()
        }
    }

    fun navigateTopLevel(route: String) {
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    fun openSettings() {
        navController.navigate(AciRoutes.ROUTE_SETTINGS) {
            launchSingleTop = true
        }
    }

    fun openIntegrations() {
        navController.navigate(AciRoutes.ROUTE_INTEGRATIONS) { launchSingleTop = true }
        viewModel.refreshIntegrations()
        viewModel.refreshAiUsage()
    }

    fun openMicroworker() {
        navController.navigate(AciRoutes.ROUTE_MICROWORKER) { launchSingleTop = true }
        viewModel.refreshMicroworker()
        viewModel.refreshMicroworkerMcpStatus()
    }

    fun openOpportunities() {
        navController.navigate(AciRoutes.ROUTE_OPPORTUNITIES) { launchSingleTop = true }
        viewModel.refreshOpportunities()
    }

    fun openIntelligenceHub() {
        navController.navigate(AciRoutes.ROUTE_INTELLIGENCE) { launchSingleTop = true }
        viewModel.refreshIntelligenceSources()
        viewModel.refreshHubSpecialists()
    }

    fun openComposio() {
        navController.navigate(AciRoutes.ROUTE_COMPOSIO) { launchSingleTop = true }
        viewModel.refreshComposioAll()
    }

    val topTitle = when (currentRoute) {
        AciRoutes.ROUTE_HOME -> "ACI"
        AciRoutes.ROUTE_FILES -> stringResource(R.string.nav_files)
        AciRoutes.ROUTE_CREATIONS -> stringResource(R.string.nav_creations)
        AciRoutes.ROUTE_MEMORY -> stringResource(R.string.nav_memory)
        AciRoutes.ROUTE_STORAGE -> stringResource(R.string.nav_storage)
        AciRoutes.ROUTE_SETTINGS -> stringResource(R.string.nav_settings)
        AciRoutes.ROUTE_IMPROVEMENTS -> stringResource(R.string.nav_improvements)
        AciRoutes.ROUTE_TASKS -> stringResource(R.string.nav_tasks)
        AciRoutes.ROUTE_INTEGRATIONS -> stringResource(R.string.nav_integrations)
        AciRoutes.ROUTE_INCOME -> stringResource(R.string.nav_income)
        AciRoutes.ROUTE_MICROWORKER -> stringResource(R.string.nav_microworker)
        AciRoutes.ROUTE_DRAWING -> stringResource(R.string.nav_drawing)
        AciRoutes.ROUTE_IMAGES -> stringResource(R.string.nav_images)
        AciRoutes.ROUTE_OPPORTUNITIES -> stringResource(R.string.nav_opportunities)
        AciRoutes.ROUTE_INTELLIGENCE -> stringResource(R.string.nav_intelligence)
        AciRoutes.ROUTE_COMPOSIO -> stringResource(R.string.nav_composio)
        else -> "ACI"
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val useNavigationRail = maxWidth >= 600.dp

        Scaffold(
            containerColor = MaterialTheme.colorScheme.background,
            contentWindowInsets = WindowInsets.safeDrawing,
            snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
            topBar = {
                Column {
                    AciTopBar(
                        title = topTitle,
                        connectionState = connectionState,
                        networkStatus = deviceNetworkStatus,
                        onStatusClick = {
                            if (settings.workerBaseUrl.isNotBlank()) {
                                viewModel.probeBackendHealth()
                            } else {
                                openSettings()
                            }
                        },
                        onSettingsClick = { openSettings() },
                        showSettingsButton = !isSettingsRoute,
                        navigationIcon = if (isSecondaryRoute) {
                            {
                                IconButton(
                                    onClick = { navController.popBackStack() },
                                    modifier = Modifier
                                        .minimumInteractiveComponentSize()
                                        .testTag("settings_back_button")
                                ) {
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                        contentDescription = stringResource(R.string.cd_back),
                                        tint = MaterialTheme.colorScheme.onBackground
                                    )
                                }
                            }
                        } else null
                    )
                    HorizontalDivider(color = CharcoalHairlineSubtle)
                    ActiveTaskBanner(tasks = backgroundTasks)
                }
            },
            bottomBar = {
                if (!useNavigationRail && !isSecondaryRoute) {
                    Column {
                        HorizontalDivider(color = CharcoalHairlineSubtle)
                        NavigationBar(
                            containerColor = CharcoalBase,
                            tonalElevation = 0.dp
                        ) {
                            topLevelDestinations.forEach { dest ->
                                val selected = currentDestination?.hierarchy?.any {
                                    it.route == dest.route
                                } == true
                                val label = stringResource(dest.labelRes)
                                NavigationBarItem(
                                    selected = selected,
                                    onClick = { navigateTopLevel(dest.route) },
                                    icon = {
                                        Icon(
                                            imageVector = if (selected) dest.selectedIcon else dest.unselectedIcon,
                                            contentDescription = label
                                        )
                                    },
                                    label = {
                                        Text(
                                            text = label,
                                            maxLines = 1
                                        )
                                    },
                                    colors = NavigationBarItemDefaults.colors(
                                        selectedIconColor = AciBlueBright,
                                        selectedTextColor = AciBlueBright,
                                        indicatorColor = AciBlueContainer,
                                        unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                        unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                                    ),
                                    modifier = Modifier.testTag(dest.testTag)
                                )
                            }
                        }
                    }
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (useNavigationRail && !isSecondaryRoute) {
                    NavigationRail(
                        containerColor = CharcoalBase,
                        modifier = Modifier.fillMaxHeight()
                    ) {
                        topLevelDestinations.forEach { dest ->
                            val selected = currentDestination?.hierarchy?.any {
                                it.route == dest.route
                            } == true
                            val label = stringResource(dest.labelRes)
                            NavigationRailItem(
                                selected = selected,
                                onClick = { navigateTopLevel(dest.route) },
                                icon = {
                                    Icon(
                                        imageVector = if (selected) dest.selectedIcon else dest.unselectedIcon,
                                        contentDescription = label
                                    )
                                },
                                label = { Text(label) },
                                colors = NavigationRailItemDefaults.colors(
                                    selectedIconColor = AciBlueBright,
                                    selectedTextColor = AciBlueBright,
                                    indicatorColor = AciBlueContainer,
                                    unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                    unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                                ),
                                modifier = Modifier.testTag(dest.testTag)
                            )
                        }
                    }
                    VerticalDivider(color = CharcoalHairlineSubtle)
                }

                Box(modifier = Modifier.weight(1f).fillMaxSize()) {
                    NavHost(
                        navController = navController,
                        startDestination = AciRoutes.ROUTE_HOME
                    ) {
                        composable(AciRoutes.ROUTE_HOME) {
                            HomeScreen(
                                connectionState = connectionState,
                                networkStatus = deviceNetworkStatus,
                                turns = turns,
                                promptDraft = promptDraft,
                                stagedFiles = stagedFiles,
                                attachedFileIds = attachedFileIds,
                                isSendingTurn = isSendingTurn,
                                onPromptChange = viewModel::updatePromptDraft,
                                onSendPrompt = viewModel::submitPrompt,
                                onStageUris = { uris -> viewModel.stagePickedFiles(uris, attachToPrompt = true) },
                                onToggleAttachFile = viewModel::toggleAttachFile,
                                onClearConversation = viewModel::clearConversation,
                                onNavigateToSettings = { openSettings() },
                                onNavigateToFiles = { navigateTopLevel(AciRoutes.ROUTE_FILES) },
                                aiConfig = aiConfig,
                                selectedModel = selectedGeminiModel,
                                onSelectModel = viewModel::selectGeminiModel,
                                attachedDriveFiles = attachedDriveFiles,
                                onToggleAttachDriveFile = viewModel::toggleAttachDriveFile,
                                driveSlots = driveSlots,
                                saveReplyToDriveSlot = saveReplyToDriveSlot,
                                saveReplyToDriveName = saveReplyToDriveName,
                                onConfigureSaveReplyToDrive = viewModel::configureSaveReplyToDrive,
                                onNavigateToStorage = { navigateTopLevel(AciRoutes.ROUTE_STORAGE) },
                                saveReplyAsCreationTitle = saveReplyAsCreationTitle,
                                onConfigureSaveReplyAsCreation = viewModel::configureSaveReplyAsCreation,
                                conversations = conversations,
                                activeConversationId = activeConversationId,
                                conversationSearchQuery = conversationSearchQuery,
                                isLoadingConversations = isLoadingConversations,
                                isRestoredFromCache = isRestoredFromCache,
                                onOpenConversation = viewModel::openConversation,
                                onRefreshConversations = viewModel::refreshConversations,
                                onConversationSearchChange = viewModel::updateConversationSearchQuery,
                                onRenameConversation = viewModel::renameConversation,
                                onDeleteConversation = viewModel::deleteConversation,
                                onRetryTurn = viewModel::retryTurn,
                                onNavigateToTasks = {
                                    navController.navigate(AciRoutes.ROUTE_TASKS) { launchSingleTop = true }
                                    viewModel.refreshWorkspaceTasks()
                                },
                                onNavigateToIntegrations = { openIntegrations() },
                                onNavigateToIncome = {
                                    navController.navigate(AciRoutes.ROUTE_INCOME) { launchSingleTop = true }
                                    viewModel.refreshIncomeOpportunities()
                                },
                                onNavigateToImages = {
                                    navController.navigate(AciRoutes.ROUTE_IMAGES) { launchSingleTop = true }
                                    viewModel.refreshAiUsage()
                                },
                                onNavigateToMicroworker = { openMicroworker() },
                                onNavigateToOpportunities = { openOpportunities() },
                                onNavigateToIntelligence = { openIntelligenceHub() },
                                selectedProvider = selectedChatProvider,
                                onSelectProvider = viewModel::selectChatProvider,
                                openaiAllowedModels = aiUsage.openaiAllowedModels,
                                openaiPaidEnabled = aiUsage.settings.openaiPaidEnabled,
                                openaiConfigured = aiUsage.openaiConfigured,
                                onCopyFeedback = { message ->
                                    uiScope.launch { snackbarHostState.showSnackbar(message) }
                                }
                            )
                        }

                        composable(AciRoutes.ROUTE_FILES) {
                            FilesScreen(
                                stagedFiles = stagedFiles,
                                attachedFileIds = attachedFileIds,
                                connectionState = connectionState,
                                onStageUris = { uris -> viewModel.stagePickedFiles(uris, attachToPrompt = false) },
                                onToggleAttachToPrompt = viewModel::toggleAttachFile,
                                onRemoveFile = viewModel::removeStagedFile,
                                onNavigateToSettings = { openSettings() },
                                remoteFilesState = remoteFilesState,
                                onUploadToR2 = viewModel::uploadStagedFileToR2,
                                onRefreshRemoteFiles = viewModel::refreshRemoteFiles,
                                onDownloadRemoteFile = viewModel::downloadRemoteFileToStage,
                                onDeleteRemoteFile = viewModel::deleteRemoteFile,
                                movieAnalysisState = movieAnalysisState,
                                onAnalyseMovie = viewModel::analyseMovie
                            )
                        }

                        composable(AciRoutes.ROUTE_CREATIONS) {
                            val writableSlots = remember(driveSlots) {
                                driveSlots.filter { it.status == DriveSlotStatus.Linked && it.canWrite }.map { it.slotIndex }
                            }
                            CreationsScreen(
                                creationsState = creationsState,
                                selectedCategory = selectedCategory,
                                connectionState = connectionState,
                                onSelectCategory = viewModel::selectCreationCategory,
                                onRefreshCreations = viewModel::refreshCreations,
                                onNavigateToSettings = { openSettings() },
                                onDownloadCreation = viewModel::downloadCreationArtifact,
                                onCreateCreation = viewModel::createNewCreation,
                                onPublishToDrive = viewModel::publishCreationToDrive,
                                onOpenDrawingStudio = {
                                    navController.navigate(AciRoutes.ROUTE_DRAWING) { launchSingleTop = true }
                                },
                                writableDriveSlotIndexes = writableSlots
                            )
                        }

                        composable(AciRoutes.ROUTE_DRAWING) {
                            DrawingStudioScreen()
                        }

                        composable(AciRoutes.ROUTE_MEMORY) {
                            KnowledgeScreen(
                                connectionState = connectionState,
                                memoryState = memoryState,
                                persistentMemoryState = persistentMemoryState,
                                stagedFileCount = stagedFiles.size,
                                sessionTurnCount = turns.size,
                                onRefreshMemory = {
                                    viewModel.refreshMemorySummary()
                                    viewModel.refreshMemoryItems()
                                    viewModel.refreshKnowledgeFreshness()
                                },
                                onNavigateToSettings = { openSettings() },
                                onNavigateToImprovements = {
                                    navController.navigate(AciRoutes.ROUTE_IMPROVEMENTS) {
                                        launchSingleTop = true
                                    }
                                    viewModel.refreshSelfImprovements()
                                },
                                onSelectMemoryFilter = viewModel::selectMemoryTypeFilter,
                                onMemorySearchChange = viewModel::updateMemorySearchQuery,
                                onRefreshMemoryItems = viewModel::refreshMemoryItems,
                                onCreateMemoryItem = viewModel::createMemoryItem,
                                onUpdateMemoryVerification = viewModel::updateMemoryVerification,
                                onArchiveMemoryItem = viewModel::archiveMemoryItem,
                                knowledgeFreshnessState = knowledgeFreshnessState,
                                onRefreshFreshnessStatus = viewModel::refreshKnowledgeFreshness,
                                onKnowledgeLiveQueryChange = viewModel::updateKnowledgeLiveQuery,
                                onRunLiveRetrieval = { viewModel.runKnowledgeLiveRetrieval() },
                                onRefreshOutdatedKnowledge = viewModel::refreshOutdatedKnowledge,
                                onOpenMemoryVersions = { item ->
                                    viewModel.loadKnowledgeItemVersions(item.id, item.title)
                                },
                                onDismissMemoryVersions = viewModel::dismissKnowledgeItemVersions
                            )
                        }

                        composable(AciRoutes.ROUTE_IMPROVEMENTS) {
                            SelfImprovementScreen(
                                connectionState = connectionState,
                                state = selfImprovementState,
                                onRefresh = viewModel::refreshSelfImprovements,
                                onRunAnalysis = viewModel::runSelfImprovementAnalysis,
                                onRunCycle = { viewModel.runSelfImprovementCycle(force = true) },
                                onCheckGitHub = viewModel::checkImprovementGitHub,
                                onRefreshMetrics = viewModel::refreshImprovementMetrics,
                                onOpenProposal = viewModel::loadImprovementProposalDetail,
                                onDismissProposal = viewModel::dismissImprovementProposalDetail,
                                onPlanProposal = viewModel::planImprovementProposal,
                                onGenerateCode = viewModel::generateImprovementCode,
                                onSubmitPr = viewModel::submitImprovementPr,
                                onCheckCi = viewModel::checkImprovementCi,
                                onRepairProposal = viewModel::repairImprovementProposal,
                                onRunPipeline = viewModel::runImprovementProposalPipeline,
                                onDecideProposal = viewModel::decideImprovementProposal,
                                onCreateMission = { title, obj, taskType ->
                                    viewModel.createImprovementMission(title, obj, null, taskType)
                                },
                                onCreateMissionForProposal = { title, obj, proposalId, taskType ->
                                    viewModel.createImprovementMission(title, obj, proposalId, taskType)
                                },
                                onPauseMission = viewModel::pauseImprovementMission,
                                onResumeMission = viewModel::resumeImprovementMission,
                                onStepMission = viewModel::stepImprovementMission,
                                onCancelMission = { missionId ->
                                    viewModel.cancelImprovementMission(missionId, "Cancelled from Android owner console")
                                },
                                onLearningQueryChange = viewModel::updateImprovementLearningQuery,
                                onSearchLearning = viewModel::searchImprovementLearning,
                                onNavigateToSettings = { openSettings() },
                                onStageFile = viewModel::stageComposioFile,
                                onDownloadReturnedFile = viewModel::downloadComposioFile
                            )
                        }

                        composable(AciRoutes.ROUTE_STORAGE) {
                            val lifecycleOwner = LocalLifecycleOwner.current
                            LaunchedEffect(ownerAuthState, settings.workerBaseUrl) {
                                if (ownerAuthState is OwnerAuthState.Authenticated &&
                                    settings.workerBaseUrl.isNotBlank()
                                ) {
                                    // Load slot status when Drive Hub opens.
                                    viewModel.refreshComposioAccounts(syncRemote = true)
                                    if (!githubKnowledgeState.hasLoadedOnce &&
                                        !githubKnowledgeState.isLoading
                                    ) {
                                        viewModel.refreshGitHubKnowledge()
                                    }
                                }
                            }
                            // Composio-hosted authorization completes in the external browser.
                            // Refresh the owner-scoped Composio account list when ACI resumes.
                            DisposableEffect(lifecycleOwner, ownerAuthState, settings.workerBaseUrl) {
                                val observer = LifecycleEventObserver { _, event ->
                                    if (event == Lifecycle.Event.ON_RESUME &&
                                        ownerAuthState is OwnerAuthState.Authenticated &&
                                        settings.workerBaseUrl.isNotBlank()
                                    ) {
                                        viewModel.refreshComposioAccounts(syncRemote = true)
                                    }
                                }
                                lifecycleOwner.lifecycle.addObserver(observer)
                                onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
                            }
                            StorageScreen(
                                driveSlots = driveSlots,
                                connectionState = connectionState,
                                onInitiateSlotLink = { idx -> viewModel.initiateDriveSlotLink(idx) },
                                onNavigateToSettings = { openSettings() },
                                onInitiateSlotLinkWithMode = viewModel::initiateDriveSlotLink,
                                onDisconnectSlot = viewModel::disconnectDriveSlot,
                                onRefreshSlotToken = viewModel::refreshDriveSlotToken,
                                onBrowseSlot = viewModel::openDriveSlotBrowser,
                                onSyncSlot = { idx -> viewModel.syncDriveSlot(idx) },
                                browserState = driveBrowserState,
                                attachedDriveFiles = attachedDriveFiles,
                                onSearchQueryChange = viewModel::updateDriveSearchQuery,
                                onSearchSubmit = viewModel::searchActiveDriveSlot,
                                onNavigateBreadcrumb = viewModel::navigateDriveBreadcrumb,
                                onOpenFolder = viewModel::openDriveFolder,
                                onLoadMore = viewModel::loadMoreDriveFiles,
                                onCreateFolder = viewModel::createDriveFolder,
                                onUploadUri = viewModel::uploadUriToActiveDrive,
                                onDownloadAndStage = viewModel::downloadAndStageDriveFile,
                                onRenameFile = viewModel::renameDriveFile,
                                onDeleteFile = viewModel::deleteDriveFile,
                                onInspectIngestion = viewModel::inspectDriveIngestion,
                                onDismissIngestionReport = viewModel::dismissDriveIngestionReport,
                                onToggleAttachToPrompt = viewModel::toggleAttachDriveFile,
                                storageManagerState = storageManagerState,
                                onCheckStorageHealth = viewModel::refreshStorageHealth,
                                onRunStorageMaintenance = viewModel::runStorageMaintenance,
                                onLoadStorageAudit = viewModel::refreshStorageAudit,
                                githubKnowledgeState = githubKnowledgeState,
                                onRefreshGitHubKnowledge = viewModel::refreshGitHubKnowledge,
                                onReadGitHubKnowledge = viewModel::readGitHubKnowledge,
                                onDismissOpenedGitHubDocument = viewModel::dismissOpenedGitHubDocument,
                                onSaveGitHubKnowledge = viewModel::saveGitHubKnowledge,
                                isOwnerAuthenticated = ownerAuthState is OwnerAuthState.Authenticated,
                                composioAccounts = composioState.accounts,
                                isComposioLoading = composioState.isLoading,
                                onRefreshComposioAccounts = { viewModel.refreshComposioAccounts(syncRemote = true) },
                                onConnectComposioDrive = { viewModel.connectComposioToolkit("googledrive") },
                                onDisconnectComposioDrive = viewModel::disconnectComposioAccount,
                                onOpenComposioDriveTools = {
                                    openComposio()
                                    viewModel.openComposioDriveTools()
                                }
                            )
                        }

                        composable(AciRoutes.ROUTE_SETTINGS) {
                            val lifecycleOwner = LocalLifecycleOwner.current
                            DisposableEffect(lifecycleOwner, context) {
                                val observer = LifecycleEventObserver { _, event ->
                                    if (event == Lifecycle.Event.ON_RESUME) {
                                        viewModel.refreshInstallPermissionState(context)
                                    }
                                }
                                lifecycleOwner.lifecycle.addObserver(observer)
                                onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
                            }
                            SettingsScreen(
                                settings = settings,
                                connectionState = connectionState,
                                ownerAuthState = ownerAuthState,
                                networkStatus = deviceNetworkStatus,
                                backgroundTasks = backgroundTasks,
                                stagedFileCount = stagedFiles.size,
                                onSaveWorkerUrl = { url -> viewModel.saveWorkerUrl(url, runProbeAfterSave = true) },
                                onTestConnection = { url -> viewModel.probeBackendHealth(overrideUrl = url) },
                                onLoginOwner = { email, password, deviceLabel ->
                                    viewModel.loginOwner(email, password, deviceLabel)
                                },
                                onBootstrapOwner = { email, displayName, password, bootstrapSecret ->
                                    viewModel.bootstrapOwner(email, displayName, password, bootstrapSecret)
                                },
                                onVerifyOwnerSession = viewModel::verifyOwnerSession,
                                onLogoutOwner = viewModel::logoutOwner,
                                onClearAuthError = viewModel::clearAuthError,
                                onUpdateTimeout = viewModel::updateTimeoutSeconds,
                                onToggleAutoProbe = viewModel::updateAutoProbeOnLaunch,
                                onToggleDiagnosticLogs = viewModel::updateDiagnosticLogsEnabled,
                                onClearCompletedTasks = viewModel::clearCompletedTasks,
                                onClearStagedFiles = viewModel::clearAllStagedFiles,
                                appUpdateState = appUpdateState,
                                onCheckForUpdates = viewModel::checkForAppUpdates,
                                onDownloadUpdate = viewModel::startAppUpdateDownload,
                                onCancelUpdateDownload = viewModel::cancelAppUpdateDownload,
                                onRetryUpdate = viewModel::retryAppUpdate,
                                onInstallVerifiedUpdate = { viewModel.installVerifiedAppUpdate(context) }
                            )
                        }

                        composable(AciRoutes.ROUTE_TASKS) {
                            TasksScreen(
                                connectionState = connectionState,
                                state = workspaceState,
                                onRefresh = viewModel::refreshWorkspaceTasks,
                                onCreateTask = viewModel::createWorkspaceTask,
                                onApproveTask = viewModel::approveWorkspaceTask,
                                onCancelTask = viewModel::cancelWorkspaceTask,
                                onRetryTask = viewModel::retryWorkspaceTask,
                                onRunTask = viewModel::runWorkspaceTask,
                                onRunDueTasks = viewModel::runDueWorkspaceTasks,
                                onOpenHistory = viewModel::openWorkspaceTaskHistory,
                                onDismissHistory = viewModel::dismissWorkspaceTaskHistory,
                                onNavigateToSettings = { openSettings() }
                            )
                        }

                        composable(AciRoutes.ROUTE_INTEGRATIONS) {
                            IntegrationsScreen(
                                connectionState = connectionState,
                                state = workspaceState,
                                onRefresh = viewModel::refreshIntegrations,
                                onToggleApproval = viewModel::toggleIntegrationApproval,
                                onTestRoute = viewModel::runAiRoutePreview,
                                onNavigateToSettings = { openSettings() },
                                onNavigateToMicroworker = { openMicroworker() },
                                onNavigateToOpportunities = { openOpportunities() },
                                onNavigateToComposio = { openComposio() },
                                aiUsage = aiUsage,
                                isLoadingAiUsage = isLoadingAiUsage,
                                isSavingAiSettings = isSavingAiSettings,
                                aiUsageError = aiUsageError,
                                onRefreshAiUsage = viewModel::refreshAiUsage,
                                onSaveAiSettings = viewModel::updateAiSpendingSettings
                            )
                        }

                        composable(AciRoutes.ROUTE_INCOME) {
                            IncomeScreen(
                                connectionState = connectionState,
                                state = workspaceState,
                                onRefresh = viewModel::refreshIncomeOpportunities,
                                onCreateOpportunity = viewModel::createIncomeOpportunity,
                                onAssessRisk = viewModel::assessIncomeRisk,
                                onClearRiskAssessment = viewModel::clearIncomeRiskAssessment,
                                onApproveStatus = viewModel::approveAndMarkIncomeOpportunity,
                                onDeleteOpportunity = viewModel::deleteIncomeOpportunity,
                                onNavigateToSettings = { openSettings() },
                                onNavigateToMicroworker = { openMicroworker() },
                                onNavigateToEarningsDashboard = { openOpportunities() }
                            )
                        }

                        composable(AciRoutes.ROUTE_MICROWORKER) {
                            MicroworkerScreen(
                                connectionState = connectionState,
                                state = microworkerState,
                                onRefresh = viewModel::refreshMicroworker,
                                onAssistTitleChange = viewModel::updateMicroworkerAssistTitle,
                                onAssistSourceUrlChange = viewModel::updateMicroworkerAssistSourceUrl,
                                onAssistRewardChange = viewModel::updateMicroworkerAssistReward,
                                onAssistProofTypeChange = viewModel::updateMicroworkerAssistProofType,
                                onAssistInstructionsChange = viewModel::updateMicroworkerAssistInstructions,
                                onAnalyzePastedTask = viewModel::analyzeMicroworkerPastedTask,
                                onProofDraftChange = viewModel::updateMicroworkerProofDraft,
                                onToggleOwnerReviewed = viewModel::toggleMicroworkerOwnerReviewed,
                                onNavigateToSettings = { openSettings() },
                                onNavigateToOpportunities = { openOpportunities() },
                                onCheckImagesForTask = { title, instructions ->
                                    viewModel.assessMicroworkerImageRequirement(title, instructions)
                                    navController.navigate(AciRoutes.ROUTE_IMAGES) { launchSingleTop = true }
                                },
                                onSendTaskToPipeline = { title, instructions, rewardUsd, proofType, sourceUrl ->
                                    viewModel.importOpportunityListing(
                                        platformKey = "microworker",
                                        title = title,
                                        description = instructions,
                                        rewardUsd = rewardUsd,
                                        regionText = null,
                                        sourceUrl = sourceUrl,
                                        proofType = proofType
                                    )
                                    navController.navigate(AciRoutes.ROUTE_OPPORTUNITIES) { launchSingleTop = true }
                                },
                                mcpState = microworkerMcpState,
                                onMcpRefreshStatus = viewModel::refreshMicroworkerMcpStatus,
                                onMcpDiscoverTools = viewModel::discoverMicroworkerMcpTools,
                                onMcpLoadAccount = viewModel::loadMicroworkerMcpAccount,
                                onMcpLoadTasks = viewModel::loadMicroworkerMcpTasks,
                                onMcpLoadProofs = viewModel::loadMicroworkerMcpProofs,
                                onMcpGoalChange = viewModel::updateMcpGoalInput,
                                onMcpWorkersChange = viewModel::updateMcpWorkersInput,
                                onMcpUnitRewardCentsChange = viewModel::updateMcpUnitRewardCentsInput,
                                onMcpBuildDraft = viewModel::buildMcpAssistedDraft,
                                onMcpPreviewDraft = viewModel::previewMcpDraft,
                                onMcpSaveFreeDraft = viewModel::saveMcpFreeDraft,
                                onMcpPrepareAction = viewModel::prepareMcpAction,
                                onMcpProofTaskTitleChange = viewModel::updateMcpProofTaskTitle,
                                onMcpProofRequirementsChange = viewModel::updateMcpProofRequirements,
                                onMcpProofWorkerTextChange = viewModel::updateMcpProofWorkerText,
                                onMcpProofWorkerLinksChange = viewModel::updateMcpProofWorkerLinks,
                                onMcpAnalyzeProof = viewModel::analyzeMcpProofInput,
                                onMcpConfirmPendingAction = viewModel::confirmMcpPendingAction,
                                onMcpDismissPendingConfirmation = viewModel::dismissMcpPendingConfirmation
                            )
                        }

                        composable(AciRoutes.ROUTE_OPPORTUNITIES) {
                            OpportunityDashboardScreen(
                                connectionState = connectionState,
                                state = opportunityState,
                                onRefresh = viewModel::refreshOpportunities,
                                onFilterChipChange = viewModel::setOpportunityFilter,
                                onSearchQueryChange = viewModel::setOpportunitySearchQuery,
                                onSearchSubmit = viewModel::applyOpportunitySearch,
                                onRunMonitorNow = viewModel::runOpportunityMonitorNow,
                                onSaveMonitorSettings = viewModel::saveOpportunityMonitorSettings,
                                onTogglePlatformEnabled = viewModel::toggleOpportunityPlatform,
                                onOpenDetail = viewModel::openOpportunityDetail,
                                onCloseDetail = viewModel::closeOpportunityDetail,
                                onImportListing = viewModel::importOpportunityListing,
                                onUpdateWorkflow = viewModel::updateOpportunityWorkflow,
                                onAddEvidence = viewModel::addOpportunityEvidence,
                                onMarkAllAlertsRead = viewModel::markAllOpportunityAlertsRead,
                                onCheckImagesForTask = { title, instructions ->
                                    viewModel.assessMicroworkerImageRequirement(title, instructions)
                                    navController.navigate(AciRoutes.ROUTE_IMAGES) { launchSingleTop = true }
                                },
                                onNavigateToSettings = { openSettings() },
                                onNavigateToMicroworker = { openMicroworker() }
                            )
                        }

                        composable(AciRoutes.ROUTE_IMAGES) {
                            ImageStudioScreen(
                                connectionState = connectionState,
                                state = imageStudioState,
                                openaiPaidEnabled = aiUsage.settings.openaiPaidEnabled,
                                openaiConfigured = aiUsage.openaiConfigured,
                                onSearchQueryChange = viewModel::updateImageSearchQuery,
                                onLicenseFilterChange = viewModel::updateImageLicenseFilter,
                                onSourceFilterChange = viewModel::updateImageSourceFilter,
                                onSearchSubmit = viewModel::searchPublicImages,
                                onToggleCompare = viewModel::toggleCompareImage,
                                onSelectCandidate = viewModel::selectImageCandidate,
                                onPickedLocalImage = viewModel::setPickedLocalImage,
                                onClearRequirement = viewModel::clearImageRequirementAssessment,
                                onVisionProviderChange = viewModel::updateVisionProvider,
                                onVisionDetailChange = viewModel::updateVisionDetail,
                                onVisionPromptChange = viewModel::updateVisionPrompt,
                                onAnalyzeActiveImage = viewModel::analyzeActiveImage,
                                onCropPresetChange = viewModel::updateImageCropPreset,
                                onMaxDimensionChange = viewModel::updateImageMaxDimension,
                                onRotate90 = viewModel::rotateImage90,
                                onToggleFlipHorizontal = viewModel::toggleImageFlipHorizontal,
                                onOutputFormatChange = viewModel::updateImageOutputFormat,
                                onOutputQualityChange = viewModel::updateImageOutputQuality,
                                onProcessLocalImage = viewModel::processLocalImage,
                                onAttachCandidateToChat = { candidate ->
                                    viewModel.attachImageCandidateToPrompt(candidate)
                                    navigateTopLevel(AciRoutes.ROUTE_HOME)
                                },
                                onNavigateToSettings = { openSettings() }
                            )
                        }

                        composable(AciRoutes.ROUTE_INTELLIGENCE) {
                            IntelligenceHubScreen(
                                connectionState = connectionState,
                                state = intelligenceHubState,
                                onSelectTab = viewModel::selectIntelligenceHubTab,
                                onRefreshSources = viewModel::refreshIntelligenceSources,
                                onResearchQueryChange = viewModel::updateResearchQuery,
                                onRunResearch = viewModel::runHubResearch,
                                onReasoningInputChange = viewModel::updateReasoningInput,
                                onBayesPriorChange = viewModel::updateBayesPrior,
                                onBayesSensitivityChange = viewModel::updateBayesSensitivity,
                                onBayesFalsePositiveChange = viewModel::updateBayesFalsePositive,
                                onScanFallacies = viewModel::scanHubFallacies,
                                onDecomposeGoal = viewModel::decomposeHubGoal,
                                onRunBayes = viewModel::runHubBayes,
                                onScienceExpressionChange = viewModel::updateScienceExpression,
                                onScienceFrequencyChange = viewModel::updateScienceFrequency,
                                onEvaluateMath = viewModel::evaluateHubMath,
                                onAnalyzeFrequency = viewModel::analyzeHubFrequency,
                                onMediaTitleChange = viewModel::updateMediaTitle,
                                onMediaConceptChange = viewModel::updateMediaConcept,
                                onGenerateVideoPlan = viewModel::generateHubVideoPlan,
                                onGenerateMusicPlan = viewModel::generateHubMusicPlan,
                                onRefreshSpecialists = viewModel::refreshHubSpecialists,
                                onSpecialistGoalChange = viewModel::updateSpecialistGoal,
                                onRunSpecialists = viewModel::runHubSpecialists,
                                onScaffoldNameChange = viewModel::updateScaffoldName,
                                onScaffoldGoalChange = viewModel::updateScaffoldGoal,
                                onScaffoldTemplateChange = viewModel::updateScaffoldTemplate,
                                onScaffoldProject = viewModel::runHubScaffold,
                                onNavigateToSettings = { openSettings() }
                            )
                        }

                        composable(AciRoutes.ROUTE_COMPOSIO) {
                            ComposioScreen(
                                connectionState = connectionState,
                                state = composioState,
                                onSelectTab = viewModel::selectComposioTab,
                                onRefreshAll = viewModel::refreshComposioAll,
                                onSearchQueryChange = viewModel::updateComposioSearchQuery,
                                onSearchToolkits = viewModel::searchComposioToolkits,
                                onTriggerSync = viewModel::triggerComposioSync,
                                onOpenToolkit = viewModel::openComposioToolkit,
                                onCloseToolkit = viewModel::closeComposioToolkit,
                                onInspectTool = viewModel::inspectComposioTool,
                                onInspectDiscovered = viewModel::inspectComposioDiscovered,
                                onCloseTool = viewModel::closeComposioTool,
                                onActionArgumentsChange = viewModel::updateComposioActionArguments,
                                onOwnerApprovedChange = viewModel::setComposioOwnerApproved,
                                onExecuteSelectedTool = viewModel::executeSelectedComposioTool,
                                onDiscoverQueryChange = viewModel::updateComposioDiscoverQuery,
                                onRunDiscover = viewModel::runComposioDiscover,
                                onRefreshAccounts = viewModel::refreshComposioAccounts,
                                onConnectToolkit = viewModel::connectComposioToolkit,
                                onDisconnectAccount = viewModel::disconnectComposioAccount,
                                onRefreshAudit = viewModel::refreshComposioAudit,
                                onNavigateToSettings = { openSettings() }
                            )
                        }
                    }
                }
            }
        }
    }
}
