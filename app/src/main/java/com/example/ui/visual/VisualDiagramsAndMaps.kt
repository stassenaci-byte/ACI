package com.example.ui.visual

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Fullscreen
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.StatusVerified
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

@Composable
fun VisualDiagramCard(
    block: DiagramBlock,
    modifier: Modifier = Modifier
) {
    var showSource by remember(block.id) { mutableStateOf(false) }
    var fullScreen by remember(block.id) { mutableStateOf(false) }
    val colorScheme = MaterialTheme.colorScheme

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_diagram_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        Icons.Outlined.AccountTree,
                        contentDescription = null,
                        tint = AciBlueBright,
                        modifier = Modifier.size(18.dp)
                    )
                    Column {
                        Text(
                            text = block.title,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${block.kind.label} · ${block.nodes.size} nodes · ${block.edges.size} links",
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FilterChip(
                        selected = !showSource,
                        onClick = { showSource = false },
                        label = { Text("View", style = MaterialTheme.typography.labelSmall) },
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    FilterChip(
                        selected = showSource,
                        onClick = { showSource = true },
                        label = { Text("Code", style = MaterialTheme.typography.labelSmall) },
                        leadingIcon = {
                            Icon(Icons.Outlined.Code, contentDescription = null, modifier = Modifier.size(14.dp))
                        },
                        modifier = Modifier.minimumInteractiveComponentSize().heightIn(min = 48.dp)
                    )
                    IconButton(onClick = { fullScreen = true }) {
                        Icon(
                            Icons.Outlined.Fullscreen,
                            contentDescription = "Open full-screen diagram",
                            tint = colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            if (showSource || block.nodes.isEmpty()) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = CharcoalElevated,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = block.rawSource,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = colorScheme.onSurface,
                        modifier = Modifier
                            .horizontalScroll(rememberScrollState())
                            .padding(12.dp)
                    )
                }
            } else {
                DiagramCanvasSurface(
                    block = block,
                    interactiveZoom = false,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(250.dp)
                )
            }
        }
    }

    if (fullScreen) {
        Dialog(
            onDismissRequest = { fullScreen = false },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Surface(color = colorScheme.background, modifier = Modifier.fillMaxSize()) {
                Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "${block.title} (${block.kind.label})",
                            style = MaterialTheme.typography.titleMedium,
                            color = colorScheme.onBackground
                        )
                        IconButton(onClick = { fullScreen = false }) {
                            Icon(Icons.Outlined.Close, contentDescription = "Close diagram")
                        }
                    }
                    Text(
                        text = "Pinch to zoom · Drag to pan",
                        style = MaterialTheme.typography.labelSmall,
                        color = colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    DiagramCanvasSurface(
                        block = block,
                        interactiveZoom = true,
                        modifier = Modifier.fillMaxSize().weight(1f)
                    )
                }
            }
        }
    }
}

@Composable
private fun DiagramCanvasSurface(
    block: DiagramBlock,
    interactiveZoom: Boolean,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    var scale by remember(block.id) { mutableFloatStateOf(1f) }
    var offsetX by remember(block.id) { mutableFloatStateOf(0f) }
    var offsetY by remember(block.id) { mutableFloatStateOf(0f) }

    val nodeFill = colorScheme.surface
    val nodeStroke = AciBluePrimary
    val edgeColor = colorScheme.onSurfaceVariant
    val labelColor = colorScheme.onSurface

    val zoomModifier = if (interactiveZoom) {
        Modifier.pointerInput(block.id) {
            detectTransformGestures { _, pan, zoom, _ ->
                scale = (scale * zoom).coerceIn(0.5f, 4f)
                offsetX += pan.x
                offsetY += pan.y
            }
        }
    } else {
        Modifier
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(colorScheme.surface.copy(alpha = 0.72f))
            .then(zoomModifier)
    ) {
        Canvas(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer(
                    scaleX = scale,
                    scaleY = scale,
                    translationX = offsetX,
                    translationY = offsetY
                )
        ) {
            val textPaint = android.graphics.Paint().apply {
                color = labelColor.toArgb()
                textSize = 11.sp.toPx()
                textAlign = android.graphics.Paint.Align.CENTER
                isAntiAlias = true
            }
            val edgeLabelPaint = android.graphics.Paint().apply {
                color = edgeColor.toArgb()
                textSize = 9.5.sp.toPx()
                textAlign = android.graphics.Paint.Align.CENTER
                isAntiAlias = true
            }

            if (block.kind == DiagramKind.SEQUENCE) {
                val participants = block.nodes
                if (participants.isEmpty()) return@Canvas
                val colW = size.width / participants.size.coerceAtLeast(1)
                val headerY = 26.dp.toPx()
                val topY = 48.dp.toPx()
                val botY = size.height - 18.dp.toPx()
                val xOf = participants.mapIndexed { idx, n -> n.id to (colW * idx + colW / 2f) }.toMap()

                participants.forEach { p ->
                    val cx = xOf[p.id] ?: return@forEach
                    val boxW = min(colW * 0.82f, 110.dp.toPx())
                    drawRoundRect(
                        color = nodeStroke.copy(alpha = 0.16f),
                        topLeft = Offset(cx - boxW / 2f, headerY - 14.dp.toPx()),
                        size = Size(boxW, 28.dp.toPx()),
                        cornerRadius = CornerRadius(6.dp.toPx(), 6.dp.toPx())
                    )
                    drawRoundRect(
                        color = nodeStroke,
                        topLeft = Offset(cx - boxW / 2f, headerY - 14.dp.toPx()),
                        size = Size(boxW, 28.dp.toPx()),
                        cornerRadius = CornerRadius(6.dp.toPx(), 6.dp.toPx()),
                        style = Stroke(1.4.dp.toPx())
                    )
                    drawContext.canvas.nativeCanvas.drawText(
                        p.label.take(12),
                        cx,
                        headerY + 4.dp.toPx(),
                        textPaint
                    )
                    drawLine(
                        edgeColor.copy(alpha = 0.4f),
                        Offset(cx, topY),
                        Offset(cx, botY),
                        strokeWidth = 1.2.dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f))
                    )
                }

                val stepY = if (block.edges.isNotEmpty()) (botY - topY - 12.dp.toPx()) / (block.edges.size + 1) else 28.dp.toPx()
                block.edges.forEachIndexed { idx, e ->
                    val x1 = xOf[e.fromId] ?: return@forEachIndexed
                    val x2 = xOf[e.toId] ?: return@forEachIndexed
                    val y = topY + (idx + 1) * stepY
                    drawArrow(
                        start = Offset(x1, y),
                        end = Offset(x2, y),
                        color = nodeStroke,
                        dashed = e.dashed
                    )
                    if (!e.label.isNullOrBlank()) {
                        drawContext.canvas.nativeCanvas.drawText(
                            e.label.take(22),
                            (x1 + x2) / 2f,
                            y - 5.dp.toPx(),
                            edgeLabelPaint
                        )
                    }
                }
                return@Canvas
            }

            // Layered topological layout for flowchart / architecture / mind-map / ER / UML
            val levels = block.nodes.groupBy { it.level }.toSortedMap()
            val numLevels = levels.size.coerceAtLeast(1)
            val centers = mutableMapOf<String, Offset>()
            val isHorizontal = block.direction == "LR" || block.kind == DiagramKind.MIND_MAP
            val boxW = 92.dp.toPx()
            val boxH = 34.dp.toPx()

            levels.entries.forEachIndexed { lvlIdx, (_, nodesInLvl) ->
                nodesInLvl.forEachIndexed { posIdx, node ->
                    val x = if (isHorizontal) {
                        val slot = size.width / numLevels
                        slot * lvlIdx + slot / 2f
                    } else {
                        val slot = size.width / nodesInLvl.size.coerceAtLeast(1)
                        slot * posIdx + slot / 2f
                    }
                    val y = if (isHorizontal) {
                        val slot = size.height / nodesInLvl.size.coerceAtLeast(1)
                        slot * posIdx + slot / 2f
                    } else {
                        val slot = size.height / numLevels
                        slot * lvlIdx + slot / 2f
                    }
                    centers[node.id] = Offset(x, y)
                }
            }

            // Edges first so nodes paint cleanly on top
            block.edges.forEach { edge ->
                val p1 = centers[edge.fromId] ?: return@forEach
                val p2 = centers[edge.toId] ?: return@forEach
                val dx = p2.x - p1.x
                val dy = p2.y - p1.y
                val dist = sqrt(dx * dx + dy * dy).coerceAtLeast(1f)
                val endOffset = min(boxH * 0.62f, dist * 0.35f)
                val adjEnd = Offset(p2.x - dx / dist * endOffset, p2.y - dy / dist * endOffset)
                drawArrow(
                    start = p1,
                    end = adjEnd,
                    color = edgeColor,
                    dashed = edge.dashed
                )
                if (!edge.label.isNullOrBlank()) {
                    drawContext.canvas.nativeCanvas.drawText(
                        edge.label.take(16),
                        (p1.x + p2.x) / 2f,
                        (p1.y + p2.y) / 2f - 5.dp.toPx(),
                        edgeLabelPaint
                    )
                }
            }

            // Nodes
            block.nodes.forEach { node ->
                val c = centers[node.id] ?: return@forEach
                val col = when (node.shape) {
                    "diamond" -> Color(0xFFFBBF24)
                    "circle" -> StatusVerified
                    else -> nodeStroke
                }
                when (node.shape) {
                    "diamond" -> {
                        val path = Path().apply {
                            moveTo(c.x, c.y - boxH * 0.65f)
                            lineTo(c.x + boxW * 0.56f, c.y)
                            lineTo(c.x, c.y + boxH * 0.65f)
                            lineTo(c.x - boxW * 0.56f, c.y)
                            close()
                        }
                        drawPath(path, nodeFill)
                        drawPath(path, col, style = Stroke(1.8.dp.toPx()))
                    }
                    "circle" -> {
                        drawCircle(nodeFill, radius = boxH * 0.62f, center = c)
                        drawCircle(col, radius = boxH * 0.62f, center = c, style = Stroke(1.8.dp.toPx()))
                    }
                    else -> {
                        val rad = if (node.shape == "round") boxH / 2f else 7.dp.toPx()
                        drawRoundRect(
                            color = nodeFill,
                            topLeft = Offset(c.x - boxW / 2f, c.y - boxH / 2f),
                            size = Size(boxW, boxH),
                            cornerRadius = CornerRadius(rad, rad)
                        )
                        drawRoundRect(
                            color = col,
                            topLeft = Offset(c.x - boxW / 2f, c.y - boxH / 2f),
                            size = Size(boxW, boxH),
                            cornerRadius = CornerRadius(rad, rad),
                            style = Stroke(1.6.dp.toPx())
                        )
                    }
                }
                drawContext.canvas.nativeCanvas.drawText(
                    node.label.take(14),
                    c.x,
                    c.y + 4.dp.toPx(),
                    textPaint
                )
            }
        }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawArrow(
    start: Offset,
    end: Offset,
    color: Color,
    dashed: Boolean
) {
    val effect = if (dashed) PathEffect.dashPathEffect(floatArrayOf(8f, 6f)) else null
    drawLine(color = color, start = start, end = end, strokeWidth = 1.6.dp.toPx(), pathEffect = effect)
    val angle = atan2((end.y - start.y).toDouble(), (end.x - start.x).toDouble())
    val head = 8.dp.toPx()
    val a1 = angle + PI * 0.82
    val a2 = angle - PI * 0.82
    val p = Path().apply {
        moveTo(end.x, end.y)
        lineTo(end.x + (head * cos(a1)).toFloat(), end.y + (head * sin(a1)).toFloat())
        lineTo(end.x + (head * cos(a2)).toFloat(), end.y + (head * sin(a2)).toFloat())
        close()
    }
    drawPath(p, color = color)
}

@Composable
fun VisualMapCard(
    block: MapBlock,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    var selectedMarker by remember(block.id) { mutableStateOf(block.markers.firstOrNull()) }
    var scale by remember(block.id) { mutableFloatStateOf(1f) }
    var panX by remember(block.id) { mutableFloatStateOf(0f) }
    var panY by remember(block.id) { mutableFloatStateOf(0f) }

    val continents = remember { simplifiedWorldContinents() }
    val maxMarkerVal = remember(block.markers) {
        block.markers.mapNotNull { it.value }.maxOrNull()?.takeIf { it > 0.0 } ?: 1.0
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_map_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Outlined.LocationOn, contentDescription = null, tint = AciBlueBright, modifier = Modifier.size(18.dp))
                Column {
                    Text(
                        text = block.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colorScheme.onSurface
                    )
                    Text(
                        text = block.subtitle ?: "${block.markers.size} plotted coordinate(s) · Equirectangular projection",
                        style = MaterialTheme.typography.labelSmall,
                        color = colorScheme.onSurfaceVariant
                    )
                }
            }
            Spacer(modifier = Modifier.height(10.dp))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(210.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color(0xFF0D1B2A))
                    .pointerInput(block.id) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            scale = (scale * zoom).coerceIn(1f, 5f)
                            panX += pan.x
                            panY += pan.y
                        }
                    }
            ) {
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(scaleX = scale, scaleY = scale, translationX = panX, translationY = panY)
                        .pointerInput(block.markers) {
                            detectTapGestures { tap ->
                                val best = block.markers.minByOrNull { m ->
                                    val mx = ((m.longitude + 180.0) / 360.0 * size.width).toFloat()
                                    val my = ((90.0 - m.latitude) / 180.0 * size.height).toFloat()
                                    sqrt((tap.x - mx) * (tap.x - mx) + (tap.y - my) * (tap.y - my))
                                }
                                if (best != null) selectedMarker = best
                            }
                        }
                ) {
                    // Graticule
                    val gridCol = Color.White.copy(alpha = 0.08f)
                    for (lon in -120..120 step 60) {
                        val x = ((lon + 180.0) / 360.0 * size.width).toFloat()
                        drawLine(gridCol, Offset(x, 0f), Offset(x, size.height), 1f)
                    }
                    for (lat in -60..60 step 30) {
                        val y = ((90.0 - lat) / 180.0 * size.height).toFloat()
                        drawLine(gridCol, Offset(0f, y), Offset(size.width, y), 1f)
                    }
                    // Continents
                    continents.forEach { poly ->
                        val p = Path()
                        poly.forEachIndexed { idx, (lat, lon) ->
                            val x = ((lon + 180.0) / 360.0 * size.width).toFloat()
                            val y = ((90.0 - lat) / 180.0 * size.height).toFloat()
                            if (idx == 0) p.moveTo(x, y) else p.lineTo(x, y)
                        }
                        p.close()
                        drawPath(p, Color(0xFF1F3247))
                        drawPath(p, Color(0xFF355070), style = Stroke(1f))
                    }
                    // Markers
                    block.markers.forEach { m ->
                        val x = ((m.longitude + 180.0) / 360.0 * size.width).toFloat()
                        val y = ((90.0 - m.latitude) / 180.0 * size.height).toFloat()
                        val isSel = m.id == selectedMarker?.id
                        val r = if (m.value != null) {
                            (5f + sqrt(max(0.0, m.value) / maxMarkerVal).toFloat() * 10f).dp.toPx() * 0.55f
                        } else {
                            5.dp.toPx()
                        }
                        drawCircle(
                            color = (if (isSel) Color(0xFFFBBF24) else AciBlueBright).copy(alpha = 0.28f),
                            radius = r * 1.9f,
                            center = Offset(x, y)
                        )
                        drawCircle(
                            color = if (isSel) Color(0xFFFBBF24) else AciBlueBright,
                            radius = r,
                            center = Offset(x, y)
                        )
                    }
                }
            }

            selectedMarker?.let { m ->
                Spacer(modifier = Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = colorScheme.surface,
                    border = BorderStroke(1.dp, colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(10.dp)) {
                        Text(
                            text = m.label + (m.value?.let { " · ${formatNum(it)}${m.unit.orEmpty()}" }.orEmpty()),
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colorScheme.onSurface
                        )
                        Text(
                            text = String.format("%.4f°, %.4f°", m.latitude, m.longitude),
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = colorScheme.onSurfaceVariant
                        )
                        if (!m.description.isNullOrBlank()) {
                            Text(
                                text = m.description,
                                style = MaterialTheme.typography.bodySmall,
                                color = colorScheme.onSurface.copy(alpha = 0.85f),
                                modifier = Modifier.padding(top = 2.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun VisualTimelineCard(
    block: TimelineBlock,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_timeline_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(
                text = block.title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurface
            )
            Spacer(modifier = Modifier.height(10.dp))
            block.events.forEachIndexed { idx, ev ->
                var expanded by remember(ev.id) { mutableStateOf(ev.detail.length < 140) }
                Row(modifier = Modifier.fillMaxWidth()) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.width(24.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .padding(top = 4.dp)
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(AciBluePrimary)
                        )
                        if (idx < block.events.lastIndex) {
                            Box(
                                modifier = Modifier
                                    .width(2.dp)
                                    .height(if (expanded && ev.detail.isNotBlank()) 52.dp else 32.dp)
                                    .background(colorScheme.outlineVariant)
                            )
                        }
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clickable(enabled = ev.detail.isNotBlank()) { expanded = !expanded }
                            .padding(bottom = 12.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = colorScheme.primaryContainer
                            ) {
                                Text(
                                    text = ev.timeLabel,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colorScheme.onPrimaryContainer,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                )
                            }
                            if (!ev.badge.isNullOrBlank()) {
                                Text(
                                    text = ev.badge,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = AciBlueBright
                                )
                            }
                            if (ev.detail.isNotBlank()) {
                                Icon(
                                    if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                                    contentDescription = if (expanded) "Collapse" else "Expand",
                                    tint = colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                        Text(
                            text = ev.title,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = colorScheme.onSurface,
                            modifier = Modifier.padding(top = 3.dp)
                        )
                        AnimatedVisibility(visible = expanded && ev.detail.isNotBlank()) {
                            Text(
                                text = ev.detail,
                                style = MaterialTheme.typography.bodySmall,
                                color = colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 2.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun VisualComparisonCard(
    block: ComparisonCardBlock,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_comparison_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(
                text = block.title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurface
            )
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
            ) {
                block.items.forEach { item ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colorScheme.surface,
                        border = BorderStroke(1.dp, colorScheme.outlineVariant),
                        modifier = Modifier.widthIn(min = 175.dp, max = 230.dp)
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = item.title,
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colorScheme.onSurface
                                )
                                if (!item.badge.isNullOrBlank()) {
                                    Text(
                                        text = item.badge,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = AciBlueBright
                                    )
                                }
                            }
                            item.attributes.forEach { (k, v) ->
                                Column {
                                    Text(k, style = MaterialTheme.typography.labelSmall, color = colorScheme.onSurfaceVariant)
                                    Text(v, style = MaterialTheme.typography.bodySmall, color = colorScheme.onSurface)
                                }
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
fun VisualInfographicCard(
    block: InfographicBlock,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_infographic_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(
                text = block.title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurface
            )
            if (!block.subtitle.isNullOrBlank()) {
                Text(
                    text = block.subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = colorScheme.onSurfaceVariant
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                block.metrics.forEach { m ->
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = colorScheme.surface,
                        border = BorderStroke(1.dp, colorScheme.outlineVariant),
                        modifier = Modifier.widthIn(min = 120.dp, max = 180.dp)
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text(
                                text = m.value,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = AciBlueBright
                            )
                            Text(
                                text = m.label,
                                style = MaterialTheme.typography.labelSmall,
                                color = colorScheme.onSurface
                            )
                            if (!m.detail.isNullOrBlank()) {
                                Text(
                                    text = m.detail,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
            }
            if (block.highlights.isNotEmpty()) {
                Spacer(modifier = Modifier.height(10.dp))
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    block.highlights.forEach { h ->
                        Text(
                            text = "• $h",
                            style = MaterialTheme.typography.bodySmall,
                            color = colorScheme.onSurface.copy(alpha = 0.9f)
                        )
                    }
                }
            }
        }
    }
}

private fun simplifiedWorldContinents(): List<List<Pair<Double, Double>>> = listOf(
    // North America
    listOf(70.0 to -162.0, 71.0 to -125.0, 62.0 to -75.0, 48.0 to -54.0, 25.0 to -80.0, 22.0 to -98.0, 9.0 to -82.0, 18.0 to -105.0, 32.0 to -117.0, 56.0 to -135.0),
    // South America
    listOf(11.0 to -75.0, 8.0 to -58.0, -5.0 to -35.0, -23.0 to -42.0, -54.0 to -68.0, -40.0 to -73.0, -15.0 to -76.0, 0.0 to -80.0),
    // Europe
    listOf(36.0 to -9.0, 43.0 to -9.0, 51.0 to 2.0, 58.0 to 5.0, 70.0 to 24.0, 68.0 to 40.0, 48.0 to 40.0, 40.0 to 26.0, 41.0 to 14.0, 37.0 to -2.0),
    // Africa
    listOf(35.0 to -6.0, 32.0 to 32.0, 12.0 to 44.0, 4.0 to 42.0, -11.0 to 40.0, -34.0 to 20.0, -22.0 to 14.0, 4.0 to 9.0, 14.0 to -17.0),
    // Asia
    listOf(68.0 to 40.0, 72.0 to 105.0, 68.0 to 170.0, 52.0 to 141.0, 38.0 to 129.0, 22.0 to 120.0, 10.0 to 106.0, 1.0 to 103.0, 8.0 to 77.0, 24.0 to 67.0, 16.0 to 44.0, 38.0 to 35.0),
    // Australia
    listOf(-12.0 to 131.0, -15.0 to 145.0, -27.0 to 153.0, -38.0 to 145.0, -34.0 to 115.0, -22.0 to 114.0)
)
