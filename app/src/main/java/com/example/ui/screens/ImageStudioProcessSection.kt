package com.example.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.RotateRight
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Flip
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.example.core.model.ImageCropPreset
import com.example.core.model.ImageStudioUiState
import com.example.core.model.LocalImageOutputFormat
import com.example.core.model.VisionAnalysisResult
import com.example.ui.components.AciCard
import com.example.ui.components.AciRemoteImage
import com.example.ui.components.StatusPill
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusIdle
import com.example.ui.theme.StatusIdleContainer
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusVerifiedContainer
import com.example.ui.theme.StatusWarning
import com.example.ui.theme.StatusWarningContainer
import java.io.File
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ImageStudioProcessSection(
    state: ImageStudioUiState,
    isBackendConfigured: Boolean,
    openaiPaidEnabled: Boolean,
    openaiConfigured: Boolean,
    onPickedLocalImage: (uriString: String, name: String, mime: String, bytes: ByteArray) -> Unit,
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
    onProcessLocalImage: (File) -> Unit
) {
    val context = LocalContext.current
    val photoPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri: Uri? ->
        if (uri != null) {
            val resolver = context.contentResolver
            val mime = resolver.getType(uri) ?: "image/jpeg"
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            } ?: "picked_image.jpg"
            val bytes = runCatching {
                resolver.openInputStream(uri)?.use { it.readBytes() }
            }.getOrNull()
            if (bytes != null && bytes.isNotEmpty()) {
                onPickedLocalImage(uri.toString(), name, mime, bytes)
            }
        }
    }

    val localPreviewUri = state.pickedLocalUriString?.let { Uri.parse(it) }
    val remotePreviewCandidate = if (localPreviewUri == null) state.activeCandidate else null
    val activeLabel = state.pickedLocalName
        ?: state.activeCandidate?.title
        ?: "No image selected yet"

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AciCard(elevated = true) {
            Text("Active Image", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(4.dp))
            Text(activeLabel, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(modifier = Modifier.height(8.dp))
            if (localPreviewUri != null) {
                AsyncImage(
                    model = localPreviewUri,
                    contentDescription = activeLabel,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 10f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(StatusIdleContainer)
                )
                Spacer(modifier = Modifier.height(8.dp))
            } else if (remotePreviewCandidate != null) {
                AciRemoteImage(
                    thumbnailUrl = remotePreviewCandidate.thumbnailUrl,
                    originalUrl = remotePreviewCandidate.originalUrl,
                    contentDescription = activeLabel,
                    contentScale = ContentScale.Fit,
                    testTagPrefix = "image_process_preview",
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 10f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(StatusIdleContainer)
                )
                Spacer(modifier = Modifier.height(8.dp))
            }
            OutlinedButton(
                onClick = {
                    photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                },
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_pick_local_button")
            ) {
                Icon(Icons.Outlined.PhotoLibrary, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("Pick Photo / Screenshot")
            }
        }

        // On-demand Vision Understanding (never auto-sends)
        AciCard {
            Text("On-Demand Vision Analysis", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Images are only sent when you tap Analyze. Default detail is Low to minimize token usage.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text("Provider", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf("auto" to "Auto", "gemini" to "Gemini", "openai" to "OpenAI (Paid)").forEach { (key, label) ->
                    FilterChip(
                        selected = state.visionProviderChoice == key,
                        onClick = { onVisionProviderChange(key) },
                        label = { Text(label) },
                        modifier = Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .testTag("vision_provider_$key")
                    )
                }
            }
            if (state.visionProviderChoice == "openai" && (!openaiConfigured || !openaiPaidEnabled)) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = if (!openaiConfigured) {
                        "OpenAI key is not configured on the Worker yet."
                    } else {
                        "Paid OpenAI usage is OFF in Integrations. Enable it there before using OpenAI Vision."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = StatusWarning
                )
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text("Detail level", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf("low" to "Low (cheaper)", "high" to "High (more tokens)").forEach { (key, label) ->
                    FilterChip(
                        selected = state.visionDetailChoice == key,
                        onClick = { onVisionDetailChange(key) },
                        label = { Text(label) },
                        modifier = Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .testTag("vision_detail_$key")
                    )
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedTextField(
                value = state.visionPrompt,
                onValueChange = onVisionPromptChange,
                label = { Text("Optional focus question") },
                placeholder = { Text("e.g. Read visible instructions and check task suitability") },
                minLines = 2,
                maxLines = 4,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("vision_prompt_input")
            )
            state.visionError?.let { err ->
                Spacer(modifier = Modifier.height(6.dp))
                Text(err, style = MaterialTheme.typography.bodySmall, color = StatusError, modifier = Modifier.testTag("vision_error_text"))
            }
            Spacer(modifier = Modifier.height(8.dp))
            Button(
                onClick = onAnalyzeActiveImage,
                enabled = isBackendConfigured && !state.isAnalyzingVision && (localPreviewUri != null || remotePreviewCandidate != null),
                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("vision_analyze_button")
            ) {
                if (state.isAnalyzingVision) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Analyzing...")
                } else {
                    Icon(Icons.Outlined.AutoAwesome, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Analyze Image")
                }
            }
            state.visionResult?.let { res ->
                Spacer(modifier = Modifier.height(10.dp))
                VisionResultSummary(result = res)
            }
        }

        // Zero-cost on-device editing
        AciCard {
            androidx.compose.foundation.layout.Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(Icons.Outlined.Tune, contentDescription = null, tint = AciBlueBright)
                Text("On-Device Processing (Free)", style = MaterialTheme.typography.titleMedium)
            }
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Runs locally on Android using zero API credits. Always writes a separate copy and preserves the original image.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text("Crop preset", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                ImageCropPreset.entries.forEach { preset ->
                    FilterChip(
                        selected = state.processOptions.cropPreset == preset,
                        onClick = { onCropPresetChange(preset) },
                        label = { Text(preset.label) },
                        modifier = Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .testTag("crop_preset_${preset.name.lowercase(Locale.US)}")
                    )
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text("Max dimension", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf(720, 1024, 1280, 2048).forEach { px ->
                    FilterChip(
                        selected = state.processOptions.maxDimensionPx == px,
                        onClick = { onMaxDimensionChange(px) },
                        label = { Text("${px}px") },
                        modifier = Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .testTag("max_dim_$px")
                    )
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(
                    onClick = onRotate90,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("image_rotate_button")
                ) {
                    Icon(Icons.AutoMirrored.Outlined.RotateRight, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Rotate (${state.processOptions.rotationDegrees}°)")
                }
                FilterChip(
                    selected = state.processOptions.flipHorizontal,
                    onClick = onToggleFlipHorizontal,
                    leadingIcon = { Icon(Icons.Outlined.Flip, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Flip H") },
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .testTag("image_flip_button")
                )
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text("Output format", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                LocalImageOutputFormat.entries.forEach { fmt ->
                    FilterChip(
                        selected = state.processOptions.format == fmt,
                        onClick = { onOutputFormatChange(fmt) },
                        label = { Text(fmt.label) },
                        modifier = Modifier
                            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                            .testTag("format_${fmt.name.lowercase(Locale.US)}")
                    )
                }
            }
            if (state.processOptions.format != LocalImageOutputFormat.PNG) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Quality: ${state.processOptions.quality}%",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Slider(
                    value = state.processOptions.quality.toFloat(),
                    onValueChange = { onOutputQualityChange(it.toInt()) },
                    valueRange = 40f..95f,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("image_quality_slider")
                )
            }
            state.processError?.let { err ->
                Spacer(modifier = Modifier.height(4.dp))
                Text(err, style = MaterialTheme.typography.bodySmall, color = StatusError)
            }
            Spacer(modifier = Modifier.height(8.dp))
            Button(
                onClick = { onProcessLocalImage(context.filesDir) },
                enabled = state.pickedLocalUriString != null && !state.isProcessingLocal,
                colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("image_process_button")
            ) {
                if (state.isProcessingLocal) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Processing...")
                } else {
                    Text("Process Copy")
                }
            }
            state.processResult?.let { out ->
                Spacer(modifier = Modifier.height(10.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    StatusPill(
                        label = "ORIGINAL PRESERVED",
                        dotColor = StatusVerified,
                        containerColor = StatusVerifiedContainer,
                        contentColor = StatusVerified,
                        modifier = Modifier.testTag("image_original_preserved_pill")
                    )
                    StatusPill(
                        label = "${out.outputWidth}×${out.outputHeight} · ${out.format.label}",
                        dotColor = AciBlueBright,
                        containerColor = AciBlueContainer,
                        contentColor = AciBlueBright
                    )
                    StatusPill(
                        label = if (out.bytesSavedPct >= 0) "${out.bytesSavedPct}% SMALLER" else "${-out.bytesSavedPct}% LARGER",
                        dotColor = StatusIdle,
                        containerColor = StatusIdleContainer,
                        contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Spacer(modifier = Modifier.height(6.dp))
                AsyncImage(
                    model = File(out.outputPath),
                    contentDescription = "Processed image preview",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 10f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(StatusIdleContainer)
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Original: ${out.originalWidth}×${out.originalHeight} (${formatBytes(out.originalBytes)}) → Copy: ${out.outputWidth}×${out.outputHeight} (${formatBytes(out.outputBytes)})",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VisionResultSummary(result: VisionAnalysisResult) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.testTag("vision_result_card")) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            StatusPill(
                label = "${result.provider.uppercase(Locale.US)} · ${result.model}",
                dotColor = AciBlueBright,
                containerColor = AciBlueContainer,
                contentColor = AciBlueBright
            )
            StatusPill(
                label = "${result.totalTokens} TOKENS · est ${String.format(Locale.US, "$%.4f", result.estimatedCostUsd)}",
                dotColor = StatusVerified,
                containerColor = StatusVerifiedContainer,
                contentColor = StatusVerified
            )
        }
        Text(result.analysis.summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onBackground)
        if (result.analysis.visibleText.isNotEmpty()) {
            Text("Visible text:", style = MaterialTheme.typography.labelLarge)
            Text(result.analysis.visibleText.joinToString("\n"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (result.analysis.objects.isNotEmpty()) {
            Text("Objects: ${result.analysis.objects.joinToString(", ")}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (result.analysis.productsOrBrands.isNotEmpty()) {
            Text("Products/Brands: ${result.analysis.productsOrBrands.joinToString(", ")}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (result.analysis.instructionExplanation.isNotBlank()) {
            Text("Instructions: ${result.analysis.instructionExplanation}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (result.analysis.suitabilityNotes.isNotBlank()) {
            Text("Suitability: ${result.analysis.suitabilityNotes}", style = MaterialTheme.typography.bodySmall, color = AciBlueBright)
        }
        if (result.analysis.riskFlags.isNotEmpty()) {
            result.analysis.riskFlags.forEach { flag ->
                androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Outlined.WarningAmber, contentDescription = "Vision risk flag", tint = StatusWarning, modifier = Modifier.size(16.dp))
                    Text(flag, style = MaterialTheme.typography.bodySmall, color = StatusWarning)
                }
            }
        }
    }
}

private fun formatBytes(bytes: Long): String = when {
    bytes >= 1024 * 1024 -> String.format(Locale.US, "%.2f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}
