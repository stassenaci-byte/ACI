package com.example.ui.visual

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.net.Uri
import android.widget.VideoView
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FolderZip
import androidx.compose.material.icons.outlined.Fullscreen
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.core.media.ImageUrlSafety
import com.example.ui.components.AciRemoteImage
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusWarning
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import java.util.zip.ZipInputStream

@Composable
fun VisualImageGalleryCard(
    block: ImageGalleryBlock,
    modifier: Modifier = Modifier
) {
    if (block.images.isEmpty()) return
    val colorScheme = MaterialTheme.colorScheme
    var lightboxIndex by remember(block.id) { mutableStateOf<Int?>(null) }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_image_gallery_${block.id}")
    ) {
        if (!block.title.isNullOrBlank()) {
            Text(
                text = block.title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurface,
                modifier = Modifier.padding(bottom = 6.dp)
            )
        }

        when {
            block.images.size == 1 -> {
                val img = block.images.first()
                VisualImageTile(
                    item = img,
                    imageHeight = 200.dp,
                    onClick = { lightboxIndex = 0 },
                    modifier = Modifier.fillMaxWidth()
                )
            }
            block.layout == ImageLayoutMode.COMPARISON && block.images.size >= 2 -> {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    block.images.take(2).forEachIndexed { idx, img ->
                        VisualImageTile(
                            item = img,
                            imageHeight = 156.dp,
                            onClick = { lightboxIndex = idx },
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
            else -> {
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    itemsIndexed(block.images, key = { _, it -> it.id }) { idx, img ->
                        VisualImageTile(
                            item = img,
                            imageHeight = 148.dp,
                            onClick = { lightboxIndex = idx },
                            modifier = Modifier.width(210.dp)
                        )
                    }
                }
            }
        }
    }

    lightboxIndex?.let { startIdx ->
        ImageLightboxDialog(
            images = block.images,
            initialIndex = startIdx,
            onDismiss = { lightboxIndex = null }
        )
    }
}

@Composable
private fun VisualImageTile(
    item: VisualImageItem,
    imageHeight: androidx.compose.ui.unit.Dp,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    val uriHandler = LocalUriHandler.current
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.65f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier.clickable(onClick = onClick)
    ) {
        Column {
            Box(modifier = Modifier.fillMaxWidth().height(imageHeight)) {
                AciRemoteImage(
                    thumbnailUrl = item.thumbnailUrl,
                    originalUrl = item.originalUrl,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    testTagPrefix = "visual_img_${item.id}",
                    modifier = Modifier.fillMaxSize()
                )
                if (item.isGenerated) {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = Color.Black.copy(alpha = 0.65f),
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp)
                    ) {
                        Text(
                            text = "GENERATED",
                            style = MaterialTheme.typography.labelSmall,
                            color = AciBlueBright,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }
                }
            }
            val meta = listOfNotNull(item.provider?.uppercase(), item.license, item.attribution)
                .filter { it.isNotBlank() }
                .joinToString(" · ")
            if (item.title.isNotBlank() || !item.caption.isNullOrBlank() || meta.isNotBlank()) {
                Column(modifier = Modifier.padding(8.dp)) {
                    Text(
                        text = item.title,
                        style = MaterialTheme.typography.labelMedium,
                        color = colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (!item.caption.isNullOrBlank()) {
                        Text(
                            text = item.caption,
                            style = MaterialTheme.typography.bodySmall,
                            color = colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (meta.isNotBlank()) {
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    item.sourcePageUrl?.let { sourceUrl ->
                        TextButton(
                            onClick = { runCatching { uriHandler.openUri(sourceUrl) } },
                            modifier = Modifier.minimumInteractiveComponentSize()
                        ) {
                            Text("View original source")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ImageLightboxDialog(
    images: List<VisualImageItem>,
    initialIndex: Int,
    onDismiss: () -> Unit
) {
    var index by remember { mutableIntStateOf(initialIndex.coerceIn(0, images.lastIndex)) }
    var scale by remember(index) { mutableFloatStateOf(1f) }
    var panX by remember(index) { mutableFloatStateOf(0f) }
    var panY by remember(index) { mutableFloatStateOf(0f) }
    val current = images[index]

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(color = Color.Black, modifier = Modifier.fillMaxSize()) {
            Column(modifier = Modifier.fillMaxSize()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth().padding(12.dp)
                ) {
                    Text(
                        text = "${index + 1} / ${images.size} · ${current.title}",
                        style = MaterialTheme.typography.titleSmall,
                        color = Color.White,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close image viewer", tint = Color.White)
                    }
                }
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .pointerInput(index) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                scale = (scale * zoom).coerceIn(1f, 4f)
                                panX += pan.x
                                panY += pan.y
                            }
                        }
                ) {
                    AciRemoteImage(
                        thumbnailUrl = current.thumbnailUrl,
                        originalUrl = current.originalUrl,
                        contentDescription = current.title,
                        contentScale = ContentScale.Fit,
                        testTagPrefix = "lightbox_img_${current.id}",
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer(scaleX = scale, scaleY = scale, translationX = panX, translationY = panY)
                    )
                }
                if (images.size > 1) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)
                    ) {
                        IconButton(
                            onClick = { if (index > 0) index-- },
                            enabled = index > 0
                        ) {
                            Icon(
                                Icons.AutoMirrored.Outlined.ArrowBack,
                                contentDescription = "Previous image",
                                tint = if (index > 0) Color.White else Color.Gray
                            )
                        }
                        Text(
                            text = current.caption ?: current.attribution.orEmpty(),
                            style = MaterialTheme.typography.labelSmall,
                            color = Color.White.copy(alpha = 0.8f),
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).padding(horizontal = 8.dp)
                        )
                        IconButton(
                            onClick = { if (index < images.lastIndex) index++ },
                            enabled = index < images.lastIndex
                        ) {
                            Icon(
                                Icons.AutoMirrored.Outlined.ArrowForward,
                                contentDescription = "Next image",
                                tint = if (index < images.lastIndex) Color.White else Color.Gray
                            )
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VisualVideoCard(
    block: VideoBlock,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    val safeUri = remember(block.videoUrl) { normalizeSafeMediaUri(block.videoUrl) }
    var isPlaying by remember(block.id) { mutableStateOf(false) }
    var positionMs by remember(block.id) { mutableLongStateOf(0L) }
    var durationMs by remember(block.id) { mutableLongStateOf(block.durationMs) }
    var playerError by remember(block.id) { mutableStateOf<String?>(null) }
    var fullScreen by remember(block.id) { mutableStateOf(false) }
    var videoViewRef by remember(block.id) { mutableStateOf<VideoView?>(null) }
    var sceneSearch by remember(block.id) { mutableStateOf("") }

    LaunchedEffect(isPlaying, videoViewRef) {
        while (isPlaying) {
            val vv = videoViewRef
            if (vv != null && vv.isPlaying) {
                positionMs = vv.currentPosition.toLong()
                if (vv.duration > 0) durationMs = vv.duration.toLong()
            }
            delay(350L)
        }
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_video_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(Icons.Outlined.Movie, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(18.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = block.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colorScheme.onSurface
                    )
                    if (durationMs > 0L) {
                        Text(
                            text = "Duration: ${VisualBlockParser.formatMs(durationMs)}" +
                                if (block.scenes.isNotEmpty()) " · ${block.scenes.size} scenes" else "",
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant
                        )
                    }
                }
                if (safeUri != null) {
                    IconButton(onClick = { fullScreen = true }) {
                        Icon(Icons.Outlined.Fullscreen, contentDescription = "Full screen video")
                    }
                }
            }

            if (safeUri != null) {
                Spacer(modifier = Modifier.height(8.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(190.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color.Black)
                ) {
                    AndroidView(
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                videoViewRef = this
                                setVideoURI(safeUri)
                                setOnPreparedListener { mp ->
                                    durationMs = mp.duration.toLong().coerceAtLeast(durationMs)
                                    playerError = null
                                }
                                setOnCompletionListener { isPlaying = false }
                                setOnErrorListener { _, what, extra ->
                                    isPlaying = false
                                    playerError = "Playback failed (code $what/$extra)"
                                    true
                                }
                            }
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                    if (!block.subtitleText.isNullOrBlank()) {
                        Surface(
                            color = Color.Black.copy(alpha = 0.65f),
                            modifier = Modifier.align(Alignment.BottomCenter).padding(6.dp)
                        ) {
                            Text(
                                text = block.subtitleText,
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White,
                                maxLines = 2,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                    }
                }
                if (playerError != null) {
                    Text(
                        text = playerError.orEmpty(),
                        style = MaterialTheme.typography.labelSmall,
                        color = StatusError,
                        modifier = Modifier.padding(top = 6.dp)
                    )
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp)
                ) {
                    IconButton(
                        onClick = {
                            val vv = videoViewRef ?: return@IconButton
                            if (isPlaying) {
                                vv.pause()
                                isPlaying = false
                            } else {
                                vv.start()
                                isPlaying = true
                            }
                        }
                    ) {
                        Icon(
                            if (isPlaying) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                            contentDescription = if (isPlaying) "Pause video" else "Play video"
                        )
                    }
                    Slider(
                        value = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f,
                        onValueChange = { frac ->
                            if (durationMs > 0) {
                                val target = (frac * durationMs).toLong()
                                positionMs = target
                                videoViewRef?.seekTo(target.toInt())
                            }
                        },
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "${VisualBlockParser.formatMs(positionMs)} / ${VisualBlockParser.formatMs(durationMs)}",
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = colorScheme.onSurfaceVariant
                    )
                }
            } else if (!block.videoUrl.isNullOrBlank()) {
                Text(
                    text = "Video link blocked because it is not a safe HTTPS or local content URI.",
                    style = MaterialTheme.typography.labelSmall,
                    color = StatusWarning,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }

            if (!block.audioCoverageNote.isNullOrBlank()) {
                Text(
                    text = block.audioCoverageNote,
                    style = MaterialTheme.typography.labelSmall,
                    color = colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }

            if (block.scenes.isNotEmpty()) {
                Spacer(modifier = Modifier.height(10.dp))
                if (block.scenes.size > 3) {
                    OutlinedTextField(
                        value = sceneSearch,
                        onValueChange = { sceneSearch = it },
                        placeholder = { Text("Search scenes, characters, themes…", style = MaterialTheme.typography.bodySmall) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
                    )
                }
                val filtered = remember(block.scenes, sceneSearch) {
                    val q = sceneSearch.trim().lowercase()
                    if (q.isEmpty()) block.scenes
                    else block.scenes.filter { s ->
                        s.title.lowercase().contains(q) ||
                            s.summary.lowercase().contains(q) ||
                            s.characters.any { it.lowercase().contains(q) } ||
                            (s.location?.lowercase()?.contains(q) == true) ||
                            (s.theme?.lowercase()?.contains(q) == true)
                    }
                }
                // Horizontal timestamp jump pills
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.padding(bottom = 8.dp)
                ) {
                    filtered.forEach { s ->
                        FilterChip(
                            selected = false,
                            onClick = {
                                if (safeUri != null) {
                                    videoViewRef?.seekTo(s.startMs.toInt())
                                    positionMs = s.startMs
                                }
                            },
                            label = { Text("${s.timestampLabel} ${s.title.take(14)}", style = MaterialTheme.typography.labelSmall) },
                            modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)
                        )
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    filtered.forEach { scene ->
                        var expanded by remember(scene.id) { mutableStateOf(filtered.size <= 3) }
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colorScheme.surface,
                            border = BorderStroke(1.dp, colorScheme.outlineVariant),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier
                                    .clickable { expanded = !expanded }
                                    .padding(10.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = "${scene.timestampLabel} · ${scene.title}",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colorScheme.onSurface,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Icon(
                                        if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                                        contentDescription = if (expanded) "Collapse scene" else "Expand scene",
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                                if (scene.summary.isNotBlank()) {
                                    Text(
                                        text = scene.summary,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = colorScheme.onSurfaceVariant,
                                        maxLines = if (expanded) Int.MAX_VALUE else 2,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(top = 3.dp)
                                    )
                                }
                                AnimatedVisibility(visible = expanded) {
                                    Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(top = 6.dp)) {
                                        if (scene.characters.isNotEmpty()) SceneMetaLine("Characters", scene.characters.joinToString(", "))
                                        scene.location?.let { SceneMetaLine("Location", it) }
                                        scene.action?.let { SceneMetaLine("Action", it) }
                                        scene.visualDetails?.let { SceneMetaLine("Visuals", it) }
                                        scene.audioDialogue?.let { SceneMetaLine("Audio/Dialogue", it) }
                                        scene.transition?.let { SceneMetaLine("Transition", it) }
                                        scene.theme?.let { SceneMetaLine("Theme", it) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (fullScreen && safeUri != null) {
        Dialog(
            onDismissRequest = { fullScreen = false },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Surface(color = Color.Black, modifier = Modifier.fillMaxSize()) {
                Box(modifier = Modifier.fillMaxSize()) {
                    AndroidView(
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                setVideoURI(safeUri)
                                seekTo(positionMs.toInt())
                                start()
                            }
                        },
                        modifier = Modifier.fillMaxSize().align(Alignment.Center)
                    )
                    IconButton(
                        onClick = { fullScreen = false },
                        modifier = Modifier.align(Alignment.TopEnd).padding(12.dp)
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Exit full screen", tint = Color.White)
                    }
                }
            }
        }
    }
}

@Composable
private fun SceneMetaLine(label: String, value: String) {
    Text(
        text = "$label: $value",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.85f)
    )
}

@Composable
fun VisualAudioCard(
    block: AudioBlock,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val colorScheme = MaterialTheme.colorScheme
    val safeUri = remember(block.audioUrl) { normalizeSafeMediaUri(block.audioUrl) }
    var isPlaying by remember(block.id) { mutableStateOf(false) }
    var positionMs by remember(block.id) { mutableLongStateOf(0L) }
    var durationMs by remember(block.id) { mutableLongStateOf(block.durationMs) }
    var errorMsg by remember(block.id) { mutableStateOf<String?>(null) }
    var player by remember(block.id) { mutableStateOf<MediaPlayer?>(null) }

    DisposableEffect(safeUri) {
        onDispose {
            runCatching { player?.stop() }
            runCatching { player?.release() }
            player = null
        }
    }

    LaunchedEffect(isPlaying, player) {
        while (isPlaying) {
            val mp = player
            if (mp != null && mp.isPlaying) {
                positionMs = mp.currentPosition.toLong()
                if (mp.duration > 0) durationMs = mp.duration.toLong()
            }
            delay(300L)
        }
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_audio_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Outlined.AudioFile, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(18.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = block.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colorScheme.onSurface
                    )
                    val sub = listOfNotNull(
                        block.artist,
                        durationMs.takeIf { it > 0L }?.let { VisualBlockParser.formatMs(it) }
                    ).joinToString(" · ")
                    if (sub.isNotBlank()) {
                        Text(text = sub, style = MaterialTheme.typography.labelSmall, color = colorScheme.onSurfaceVariant)
                    }
                }
            }

            if (safeUri != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
                ) {
                    IconButton(
                        onClick = {
                            if (isPlaying) {
                                player?.pause()
                                isPlaying = false
                            } else {
                                errorMsg = null
                                val mp = player
                                if (mp != null) {
                                    mp.start()
                                    isPlaying = true
                                } else {
                                    runCatching {
                                        MediaPlayer().apply {
                                            setDataSource(context, safeUri)
                                            setOnPreparedListener {
                                                durationMs = it.duration.toLong().coerceAtLeast(durationMs)
                                                it.start()
                                                isPlaying = true
                                            }
                                            setOnCompletionListener { isPlaying = false }
                                            setOnErrorListener { _, what, extra ->
                                                isPlaying = false
                                                errorMsg = "Audio playback failed (code $what/$extra)"
                                                true
                                            }
                                            player = this
                                            prepareAsync()
                                        }
                                    }.onFailure { err ->
                                        errorMsg = "Unable to play audio: ${err.message}"
                                    }
                                }
                            }
                        }
                    ) {
                        Icon(
                            if (isPlaying) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                            contentDescription = if (isPlaying) "Pause audio" else "Play audio"
                        )
                    }
                    Slider(
                        value = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f,
                        onValueChange = { frac ->
                            if (durationMs > 0) {
                                val target = (frac * durationMs).toLong()
                                positionMs = target
                                player?.seekTo(target.toInt())
                            }
                        },
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = VisualBlockParser.formatMs(positionMs),
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = colorScheme.onSurfaceVariant
                    )
                }
                if (errorMsg != null) {
                    Text(errorMsg.orEmpty(), style = MaterialTheme.typography.labelSmall, color = StatusError)
                }
            } else {
                Text(
                    text = "No playable audio stream URL attached.",
                    style = MaterialTheme.typography.labelSmall,
                    color = colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }

            if (block.transcript.isNotEmpty()) {
                Spacer(modifier = Modifier.height(8.dp))
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    block.transcript.forEach { seg ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(enabled = safeUri != null && player != null) {
                                    positionMs = seg.startMs
                                    player?.seekTo(seg.startMs.toInt())
                                }
                                .padding(vertical = 4.dp, horizontal = 6.dp)
                        ) {
                            Text(
                                text = seg.timestampLabel,
                                style = MaterialTheme.typography.labelSmall,
                                fontFamily = FontFamily.Monospace,
                                color = AciBlueBright
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                if (!seg.speaker.isNullOrBlank()) {
                                    Text(
                                        text = seg.speaker,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colorScheme.onSurface
                                    )
                                }
                                Text(
                                    text = seg.text,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colorScheme.onSurface.copy(alpha = 0.9f)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun VisualDocumentPreviewCard(
    block: DocumentPreviewBlock,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val colorScheme = MaterialTheme.colorScheme
    val lowerName = block.fileName.lowercase()
    val isPdf = lowerName.endsWith(".pdf") || block.mimeType?.contains("pdf") == true
    val isZip = lowerName.endsWith(".zip") || block.mimeType?.contains("zip") == true
    val isCsv = lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || block.csvHeaders.isNotEmpty()
    val isLocalUri = block.uriString?.startsWith("content://") == true || block.uriString?.startsWith("file://") == true

    var pdfPageIndex by remember(block.id) { mutableIntStateOf(0) }
    var pdfTotalPages by remember(block.id) { mutableIntStateOf(block.pageCount ?: 0) }
    var pdfBitmap by remember(block.id) { mutableStateOf<Bitmap?>(null) }
    var pdfError by remember(block.id) { mutableStateOf<String?>(null) }
    var zipEntries by remember(block.id) { mutableStateOf(block.archiveEntries) }
    var showCsvAsChart by remember(block.id) { mutableStateOf(false) }

    LaunchedEffect(block.uriString, pdfPageIndex, isPdf, isLocalUri) {
        if (!isPdf || !isLocalUri) return@LaunchedEffect
        val uri = runCatching { Uri.parse(block.uriString) }.getOrNull() ?: return@LaunchedEffect
        withContext(Dispatchers.IO) {
            runCatching {
                context.contentResolver.openFileDescriptor(uri, "r")?.use { pfd ->
                    PdfRenderer(pfd).use { renderer ->
                        pdfTotalPages = renderer.pageCount
                        if (renderer.pageCount > 0) {
                            val clamped = pdfPageIndex.coerceIn(0, renderer.pageCount - 1)
                            renderer.openPage(clamped).use { page ->
                                val w = page.width.coerceIn(320, 1280)
                                val h = (page.height.toFloat() / page.width * w).toInt().coerceAtLeast(1)
                                val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                                bmp.eraseColor(android.graphics.Color.WHITE)
                                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                pdfBitmap = bmp
                            }
                        }
                    }
                }
            }.onFailure { err ->
                pdfError = "Unable to render PDF preview: ${err.message}"
            }
        }
    }

    LaunchedEffect(block.uriString, isZip, isLocalUri) {
        if (!isZip || !isLocalUri || zipEntries.isNotEmpty()) return@LaunchedEffect
        val uri = runCatching { Uri.parse(block.uriString) }.getOrNull() ?: return@LaunchedEffect
        withContext(Dispatchers.IO) {
            val found = mutableListOf<String>()
            runCatching {
                val stream = if (uri.scheme == "file") File(uri.path.orEmpty()).inputStream()
                else context.contentResolver.openInputStream(uri)
                stream?.use { ins ->
                    ZipInputStream(ins).use { zis ->
                        var entry = zis.nextEntry
                        var count = 0
                        while (entry != null && count < 40) {
                            found.add(entry.name + if (entry.size > 0) " (${formatBytes(entry.size)})" else "")
                            count++
                            entry = zis.nextEntry
                        }
                    }
                }
            }
            if (found.isNotEmpty()) zipEntries = found
        }
    }

    val icon = when {
        isPdf -> Icons.Outlined.PictureAsPdf
        isZip -> Icons.Outlined.FolderZip
        isCsv -> Icons.Outlined.TableChart
        else -> Icons.Outlined.Description
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_doc_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(icon, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(20.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = block.fileName,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    val meta = listOfNotNull(
                        block.mimeType,
                        block.sizeBytes?.let { formatBytes(it) },
                        pdfTotalPages.takeIf { it > 0 }?.let { "$it page(s)" }
                    ).joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(text = meta, style = MaterialTheme.typography.labelSmall, color = colorScheme.onSurfaceVariant)
                    }
                }
            }

            if (isPdf && pdfBitmap != null) {
                Spacer(modifier = Modifier.height(10.dp))
                Image(
                    bitmap = pdfBitmap!!.asImageBitmap(),
                    contentDescription = "PDF page ${pdfPageIndex + 1} of ${block.fileName}",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 320.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White)
                )
                if (pdfTotalPages > 1) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp)
                    ) {
                        IconButton(
                            onClick = { if (pdfPageIndex > 0) pdfPageIndex-- },
                            enabled = pdfPageIndex > 0
                        ) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Previous page")
                        }
                        Text(
                            text = "Page ${pdfPageIndex + 1} of $pdfTotalPages",
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant
                        )
                        IconButton(
                            onClick = { if (pdfPageIndex < pdfTotalPages - 1) pdfPageIndex++ },
                            enabled = pdfPageIndex < pdfTotalPages - 1
                        ) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowForward, contentDescription = "Next page")
                        }
                    }
                }
            } else if (pdfError != null) {
                Text(pdfError.orEmpty(), style = MaterialTheme.typography.labelSmall, color = StatusError, modifier = Modifier.padding(top = 6.dp))
            }

            if (isZip && zipEntries.isNotEmpty()) {
                Spacer(modifier = Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = CharcoalElevated,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        zipEntries.take(25).forEach { entry ->
                            Text(
                                text = entry,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                color = colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }

            if (isCsv && block.csvHeaders.isNotEmpty() && block.csvRows.isNotEmpty()) {
                val autoChart = remember(block.csvHeaders, block.csvRows) {
                    VisualBlockParser.tryAutoChartFromTable(
                        id = "${block.id}_chart",
                        headers = block.csvHeaders,
                        rows = block.csvRows,
                        title = block.title
                    )
                }
                Spacer(modifier = Modifier.height(8.dp))
                if (autoChart != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(bottom = 8.dp)) {
                        FilterChip(
                            selected = !showCsvAsChart,
                            onClick = { showCsvAsChart = false },
                            label = { Text("Table", style = MaterialTheme.typography.labelSmall) },
                            modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)
                        )
                        FilterChip(
                            selected = showCsvAsChart,
                            onClick = { showCsvAsChart = true },
                            label = { Text("Chart", style = MaterialTheme.typography.labelSmall) },
                            modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)
                        )
                    }
                }
                if (showCsvAsChart && autoChart != null) {
                    VisualChartCard(block = autoChart.copy(rawTableHeaders = emptyList(), rawTableRows = emptyList()))
                } else {
                    VisualTableContent(headers = block.csvHeaders, rows = block.csvRows)
                }
            }

            if (!block.contentPreview.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = colorScheme.surface,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = block.contentPreview.take(900),
                        style = MaterialTheme.typography.bodySmall,
                        color = colorScheme.onSurface.copy(alpha = 0.9f),
                        modifier = Modifier
                            .horizontalScroll(rememberScrollState())
                            .padding(10.dp)
                    )
                }
            }
        }
    }
}

private fun normalizeSafeMediaUri(raw: String?): Uri? {
    if (raw.isNullOrBlank()) return null
    val trimmed = raw.trim()
    if (trimmed.startsWith("content://") || trimmed.startsWith("file://")) {
        return runCatching { Uri.parse(trimmed) }.getOrNull()
    }
    val safeHttps = ImageUrlSafety.normalizeSafeHttpsUrl(trimmed) ?: return null
    return runCatching { Uri.parse(safeHttps) }.getOrNull()
}

private fun formatBytes(bytes: Long): String = when {
    bytes >= 1_048_576L -> String.format("%.1f MB", bytes / 1_048_576.0)
    bytes >= 1_024L -> String.format("%.1f KB", bytes / 1_024.0)
    else -> "$bytes B"
}
