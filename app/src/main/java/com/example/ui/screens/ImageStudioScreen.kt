package com.example.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Compare
import androidx.compose.material.icons.outlined.ImageSearch
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.media.ImageUrlSafety
import com.example.core.model.BackendConnectionState
import com.example.core.model.ImageCropPreset
import com.example.core.model.ImageRequirementAssessment
import com.example.core.model.ImageSearchCandidate
import com.example.core.model.ImageStudioUiState
import com.example.core.model.LocalImageOutputFormat
import com.example.ui.components.AciCard
import com.example.ui.components.AciRemoteImage
import com.example.ui.components.HonestStateCard
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.CharcoalHairline
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusErrorContainer
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.io.File
import java.util.Locale

private enum class ImageStudioTab(val label: String, val tag: String) {
    Search("Search & Compare", "search"),
    InspectEdit("Inspect & Edit", "inspect")
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ImageStudioScreen(
    connectionState: BackendConnectionState,
    state: ImageStudioUiState,
    openaiPaidEnabled: Boolean,
    openaiConfigured: Boolean,
    onSearchQueryChange: (String) -> Unit,
    onLicenseFilterChange: (String) -> Unit,
    onSearchSubmit: (bypassCache: Boolean) -> Unit,
    onToggleCompare: (String) -> Unit,
    onSelectCandidate: (ImageSearchCandidate) -> Unit,
    onPickedLocalImage: (uriString: String, name: String, mime: String, bytes: ByteArray) -> Unit,
    onClearRequirement: () -> Unit,
    onVisionProviderChange: (String) -> Unit,
    onVisionDetailChange: (String) -> Unit,
    onVisionPromptChange: (String) -> Unit,
    onAnalyzeActiveImage: () -> Unit,
    onCropPresetChange: (ImageCropPreset) -> Unit,
    onMaxDimensionChange: (Int) -> Unit,
    onRotate90: () -> Unit,
    onToggleFlipHorizontal: () -> Unit,
    onOutputFormatChange: (LocalImageOutputFormat) -> Unit,
    onOutputQualityChange: (Int) -> Unit,
    onProcessLocalImage: (File) -> Unit,
    onAttachCandidateToChat: (ImageSearchCandidate) -> Unit,
    onNavigateToSettings: () -> Unit,
    modifier: Modifier = Modifier,
    onSourceFilterChange: (String) -> Unit = {}
) {
    val context = LocalContext.current
    val isConfigured = connectionState !is BackendConnectionState.NotConfigured
    var selectedTab by remember { mutableStateOf(ImageStudioTab.Search) }

    val openHttpsUrl: (String) -> Unit = { rawUrl ->
        ImageUrlSafety.normalizeSafeHttpsUrl(rawUrl)?.let { safeUrl ->
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
            }
        }
    }

    val compareCandidates = remember(state.searchResult, state.selectedForCompareIds) {
        state.searchResult?.candidates.orEmpty().filter { it.id in state.selectedForCompareIds }
    }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 760.dp)
                .fillMaxSize()
                .testTag("image_studio_list")
        ) {
            item(key = "img_header") {
                AciCard(elevated = true) {
                    Text(
                        text = "Image Retrieval & Vision",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Find licensed existing images first, compare sources and attribution, inspect photos on demand, and resize/crop locally at zero cost.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        StatusPill(
                            label = "IMAGE-FIRST · NO AUTO-VISION",
                            dotColor = AciBlueBright,
                            containerColor = AciBlueContainer,
                            contentColor = AciBlueBright
                        )
                        StatusPill(
                            label = if (openaiConfigured && openaiPaidEnabled) "OPENAI VISION ON" else "GEMINI / LOW-COST",
                            dotColor = if (openaiConfigured && openaiPaidEnabled) StatusWarning else StatusVerified,
                            containerColor = if (openaiConfigured && openaiPaidEnabled) StatusWarningContainer else StatusVerifiedContainer,
                            contentColor = if (openaiConfigured && openaiPaidEnabled) StatusWarning else StatusVerified
                        )
                    }
                }
            }

            state.requirementAssessment?.let { assessment ->
                item(key = "img_requirement_banner") {
                    RequirementAssessmentBanner(
                        assessment = assessment,
                        onUseSuggestedQuery = { suggested ->
                            onSearchQueryChange(suggested)
                            onSearchSubmit(false)
                        },
                        onDismiss = onClearRequirement
                    )
                }
            }

            item(key = "img_tabs") {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    ImageStudioTab.entries.forEach { tab ->
                        FilterChip(
                            selected = selectedTab == tab,
                            onClick = { selectedTab = tab },
                            label = { Text(tab.label) },
                            modifier = Modifier
                                .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                .testTag("image_tab_${tab.tag}")
                        )
                    }
                }
            }

            if (selectedTab == ImageStudioTab.Search) {
                item(key = "img_search_card") {
                    AciCard {
                        OutlinedTextField(
                            value = state.searchQuery,
                            onValueChange = onSearchQueryChange,
                            label = { Text("Search existing licensed images") },
                            placeholder = { Text("e.g. modern workspace laptop desk") },
                            singleLine = true,
                            leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(
                                onSearch = {
                                    if (isConfigured && !state.isSearching) onSearchSubmit(false)
                                }
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("image_search_input")
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        val sourceFilters = listOf(
                            "all" to "All Sources",
                            "non_wikipedia" to "Exclude Wikipedia",
                            "openverse" to "Openverse",
                            "nasa" to "NASA",
                            "loc" to "Library of Congress",
                            "wikimedia" to "Wikimedia Commons"
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            sourceFilters.forEach { (key, label) ->
                                FilterChip(
                                    selected = state.sourceFilter == key,
                                    onClick = { onSourceFilterChange(key) },
                                    label = { Text(label) },
                                    modifier = Modifier
                                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                        .testTag("image_source_filter_$key")
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        val filters = listOf("all" to "All Licenses", "commercial" to "Commercial", "public_domain" to "Public Domain")
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            filters.forEach { (key, label) ->
                                FilterChip(
                                    selected = state.licenseFilter == key,
                                    onClick = { onLicenseFilterChange(key) },
                                    label = { Text(label) },
                                    modifier = Modifier
                                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                        .testTag("image_license_$key")
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Button(
                                onClick = { onSearchSubmit(false) },
                                enabled = isConfigured && !state.isSearching,
                                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .testTag("image_search_button")
                            ) {
                                if (state.isSearching) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.size(16.dp),
                                        strokeWidth = 2.dp,
                                        color = MaterialTheme.colorScheme.onPrimary
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Searching...")
                                } else {
                                    Icon(Icons.Outlined.ImageSearch, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Search Images")
                                }
                            }
                            if (state.searchResult != null) {
                                OutlinedButton(
                                    onClick = { onSearchSubmit(true) },
                                    enabled = isConfigured && !state.isSearching,
                                    modifier = Modifier
                                        .minimumInteractiveComponentSize()
                                        .testTag("image_search_refresh_button")
                                ) {
                                    Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Fresh Lookup")
                                }
                            }
                        }
                        state.searchError?.let { err ->
                            Spacer(modifier = Modifier.height(8.dp))
                            Surface(
                                color = StatusErrorContainer,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, StatusError.copy(alpha = 0.4f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(
                                        text = err,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = StatusError,
                                        modifier = Modifier.testTag("image_search_error")
                                    )
                                    if (isConfigured && !state.isSearching && state.searchQuery.trim().length >= 2) {
                                        OutlinedButton(
                                            onClick = { onSearchSubmit(true) },
                                            modifier = Modifier
                                                .minimumInteractiveComponentSize()
                                                .testTag("image_search_retry_button")
                                        ) {
                                            Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("Retry Search")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (!isConfigured) {
                    item(key = "img_unlinked") {
                        HonestStateCard(
                            icon = Icons.Outlined.ImageSearch,
                            title = "Backend Not Configured",
                            body = "Configure your Cloudflare Worker URL in Settings to search Openverse/Wikimedia public images.",
                            badgeLabel = "UNLINKED",
                            actionLabel = "Open Settings",
                            onActionClick = onNavigateToSettings,
                            actionTestTag = "image_open_settings"
                        )
                    }
                }

                if (compareCandidates.isNotEmpty()) {
                    item(key = "img_compare_strip") {
                        ComparisonStripCard(
                            candidates = compareCandidates,
                            onRemove = onToggleCompare,
                            onInspect = { candidate ->
                                onSelectCandidate(candidate)
                                selectedTab = ImageStudioTab.InspectEdit
                            }
                        )
                    }
                }

                val result = state.searchResult
                if (result != null) {
                    item(key = "img_result_meta") {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            StatusPill(
                                label = if (result.cached) "CACHED (${result.cacheAgeSeconds}s)" else "LIVE",
                                dotColor = if (result.cached) AciBlueBright else StatusVerified,
                                containerColor = if (result.cached) AciBlueContainer else StatusVerifiedContainer,
                                contentColor = if (result.cached) AciBlueBright else StatusVerified,
                                modifier = Modifier.testTag("image_cache_badge")
                            )
                            StatusPill(
                                label = "${result.candidates.size} RESULT(S)",
                                dotColor = StatusIdle,
                                containerColor = StatusIdleContainer,
                                contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (result.warnings.isNotEmpty()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            result.warnings.forEach { w ->
                                Text(
                                    text = "Note: $w",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = StatusWarning
                                )
                            }
                        }
                    }

                    if (result.candidates.isEmpty()) {
                        val hasUpstreamWarning = result.warnings.isNotEmpty()
                        item(key = "img_empty_results") {
                            HonestStateCard(
                                icon = if (hasUpstreamWarning) Icons.Outlined.WarningAmber else Icons.Outlined.PhotoLibrary,
                                title = if (hasUpstreamWarning) "Image Provider Unavailable" else "No Matching Images",
                                body = if (hasUpstreamWarning) {
                                    result.warnings.joinToString("\n")
                                } else {
                                    "Try broader keywords, switch source to All Sources, or set license filter to All Licenses."
                                },
                                badgeLabel = if (hasUpstreamWarning) "UPSTREAM ERROR" else "0 RESULTS",
                                actionLabel = "Try Fresh Search",
                                onActionClick = { onSearchSubmit(true) },
                                actionTestTag = "image_empty_retry_button"
                            )
                        }
                    } else {
                        items(result.candidates, key = { it.id }) { candidate ->
                            ImageCandidateCard(
                                candidate = candidate,
                                isSelectedForCompare = candidate.id in state.selectedForCompareIds,
                                onToggleCompare = { onToggleCompare(candidate.id) },
                                onInspect = {
                                    onSelectCandidate(candidate)
                                    selectedTab = ImageStudioTab.InspectEdit
                                },
                                onOpenSource = { openHttpsUrl(candidate.sourcePageUrl) },
                                onOpenLicense = { candidate.licenseUrl?.let(openHttpsUrl) },
                                onAttachToChat = { onAttachCandidateToChat(candidate) }
                            )
                        }
                    }
                }
            } else {
                item(key = "img_inspect_edit") {
                    ImageStudioProcessSection(
                        state = state,
                        isBackendConfigured = isConfigured,
                        openaiPaidEnabled = openaiPaidEnabled,
                        openaiConfigured = openaiConfigured,
                        onPickedLocalImage = onPickedLocalImage,
                        onVisionProviderChange = onVisionProviderChange,
                        onVisionDetailChange = onVisionDetailChange,
                        onVisionPromptChange = onVisionPromptChange,
                        onAnalyzeActiveImage = onAnalyzeActiveImage,
                        onCropPresetChange = onCropPresetChange,
                        onMaxDimensionChange = onMaxDimensionChange,
                        onRotate90 = onRotate90,
                        onToggleFlipHorizontal = onToggleFlipHorizontal,
                        onOutputFormatChange = onOutputFormatChange,
                        onOutputQualityChange = onOutputQualityChange,
                        onProcessLocalImage = onProcessLocalImage
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RequirementAssessmentBanner(
    assessment: ImageRequirementAssessment,
    onUseSuggestedQuery: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val (label, dot, bg) = when (assessment.existingImagePolicy) {
        "acceptable" -> Triple("EXISTING IMAGE ACCEPTABLE", StatusVerified, StatusVerifiedContainer)
        "original_capture_required" -> Triple("ORIGINAL CAPTURE REQUIRED", StatusError, StatusErrorContainer)
        "not_required" -> Triple("NO IMAGE REQUIRED", StatusIdle, StatusIdleContainer)
        else -> Triple("VERIFY REQUIREMENT", StatusWarning, StatusWarningContainer)
    }

    AciCard(elevated = true, modifier = Modifier.testTag("image_requirement_banner")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            StatusPill(label = label, dotColor = dot, containerColor = bg, contentColor = dot)
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("image_requirement_dismiss")
            ) {
                Icon(Icons.Outlined.Close, contentDescription = "Dismiss requirement notice", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(assessment.summary, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onBackground)
        if (assessment.explanation.isNotBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(assessment.explanation, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        assessment.warnings.forEach { warning ->
            Spacer(modifier = Modifier.height(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                Icon(Icons.Outlined.WarningAmber, contentDescription = "Policy warning", tint = dot, modifier = Modifier.size(16.dp))
                Text(warning, style = MaterialTheme.typography.bodySmall, color = dot)
            }
        }
        assessment.suggestedSearchQuery?.takeIf {
            it.isNotBlank() && assessment.existingImagePolicy != "original_capture_required"
        }?.let { suggested ->
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedButton(
                onClick = { onUseSuggestedQuery(suggested) },
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_use_suggested_query")
            ) {
                Icon(Icons.Outlined.Search, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("Search \"$suggested\"")
            }
        }
    }
}

@Composable
private fun ComparisonStripCard(
    candidates: List<ImageSearchCandidate>,
    onRemove: (String) -> Unit,
    onInspect: (ImageSearchCandidate) -> Unit
) {
    AciCard(modifier = Modifier.testTag("image_compare_strip")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Compare, contentDescription = null, tint = AciBlueBright)
            Text("Compare Selected (${candidates.size}/4)", style = MaterialTheme.typography.titleSmall)
        }
        Spacer(modifier = Modifier.height(8.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items(candidates, key = { "cmp_${it.id}" }) { c ->
                Surface(
                    color = CharcoalElevated,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, CharcoalHairline),
                    modifier = Modifier.width(148.dp)
                ) {
                    Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        AciRemoteImage(
                            thumbnailUrl = c.thumbnailUrl,
                            originalUrl = c.originalUrl,
                            contentDescription = c.title,
                            contentScale = ContentScale.Crop,
                            testTagPrefix = "image_compare_${c.id}",
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(4f / 3f)
                                .clip(RoundedCornerShape(6.dp))
                                .background(StatusIdleContainer)
                        )
                        Text(c.title, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${c.license.uppercase(Locale.US)} · ${c.sourceName}", style = MaterialTheme.typography.labelSmall, color = AciBlueBright, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(
                                onClick = { onInspect(c) },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                                modifier = Modifier.minimumInteractiveComponentSize()
                            ) {
                                Text("Inspect", style = MaterialTheme.typography.labelSmall)
                            }
                            IconButton(
                                onClick = { onRemove(c.id) },
                                modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            ) {
                                Icon(Icons.Outlined.Close, contentDescription = "Remove from comparison", modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ImageCandidateCard(
    candidate: ImageSearchCandidate,
    isSelectedForCompare: Boolean,
    onToggleCompare: () -> Unit,
    onInspect: () -> Unit,
    onOpenSource: () -> Unit,
    onOpenLicense: () -> Unit,
    onAttachToChat: () -> Unit
) {
    val safeSourceUrl = ImageUrlSafety.normalizeSafeHttpsUrl(candidate.sourcePageUrl)
    val safeLicenseUrl = ImageUrlSafety.normalizeSafeHttpsUrl(candidate.licenseUrl)
    AciCard(modifier = Modifier.testTag("image_candidate_${candidate.id}")) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top
        ) {
            AciRemoteImage(
                thumbnailUrl = candidate.thumbnailUrl,
                originalUrl = candidate.originalUrl,
                contentDescription = candidate.title,
                contentScale = ContentScale.Crop,
                testTagPrefix = "image_thumb_${candidate.id}",
                modifier = Modifier
                    .size(96.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(StatusIdleContainer)
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = candidate.title.ifBlank { "Untitled Image" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = buildString {
                        append(candidate.sourceName.ifBlank { candidate.provider })
                        candidate.creator?.takeIf { it.isNotBlank() }?.let { append(" · $it") }
                        if (candidate.width != null && candidate.height != null) {
                            append(" · ${candidate.width}×${candidate.height}")
                        }
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    StatusPill(
                        label = candidate.license.uppercase(Locale.US),
                        dotColor = if (candidate.commercialFriendly) StatusVerified else StatusWarning,
                        containerColor = if (candidate.commercialFriendly) StatusVerifiedContainer else StatusWarningContainer,
                        contentColor = if (candidate.commercialFriendly) StatusVerified else StatusWarning
                    )
                }
                if (candidate.attribution.isNotBlank()) {
                    Text(
                        text = candidate.attribution,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            FilterChip(
                selected = isSelectedForCompare,
                onClick = onToggleCompare,
                leadingIcon = {
                    Icon(
                        imageVector = if (isSelectedForCompare) Icons.Outlined.CheckCircle else Icons.Outlined.Compare,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                },
                label = { Text(if (isSelectedForCompare) "Compared" else "Compare") },
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .testTag("image_compare_toggle_${candidate.id}")
            )
            OutlinedButton(
                onClick = onInspect,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_inspect_${candidate.id}")
            ) {
                Icon(Icons.Outlined.AutoAwesome, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Inspect")
            }
            OutlinedButton(
                onClick = onOpenSource,
                enabled = safeSourceUrl != null,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_source_${candidate.id}")
            ) {
                Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Source")
            }
            if (safeLicenseUrl != null) {
                OutlinedButton(
                    onClick = onOpenLicense,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("image_license_link_${candidate.id}")
                ) {
                    Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("License")
                }
            }
            OutlinedButton(
                onClick = onAttachToChat,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_attach_chat_${candidate.id}")
            ) {
                Icon(Icons.Outlined.ChatBubbleOutline, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Attach")
            }
        }
    }
}
