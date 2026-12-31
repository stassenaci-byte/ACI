package com.example.ui.visual

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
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
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusWarning
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

internal val ChartSeriesPalette = listOf(
    AciBluePrimary,
    StatusVerified,
    StatusWarning,
    Color(0xFF38BDF8), // Cyan
    Color(0xFFA78BFA), // Soft Violet
    StatusError,
    Color(0xFFFB923C), // Amber-Orange
    Color(0xFF94A3B8)  // Muted Slate
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VisualChartCard(
    block: ChartBlock,
    modifier: Modifier = Modifier
) {
    val hasRawTable = block.rawTableHeaders.isNotEmpty() && block.rawTableRows.isNotEmpty()
    var showTable by remember(block.id) { mutableStateOf(false) }
    var activeSeriesIndices by remember(block.id, block.series.size) {
        mutableStateOf(block.series.indices.toSet())
    }
    var inspectedText by remember(block.id) { mutableStateOf<String?>(null) }

    val colorScheme = MaterialTheme.colorScheme
    val visibleSeries = remember(block.series, activeSeriesIndices) {
        block.series.mapIndexedNotNull { idx, s ->
            if (idx in activeSeriesIndices) idx to s else null
        }
    }

    val hasRenderableData = remember(block) {
        when (block.kind) {
            ChartKind.GAUGE -> block.gaugeValue != null && block.gaugeValue.isFinite()
            ChartKind.HEATMAP -> block.heatmapMatrix.isNotEmpty() && block.heatmapMatrix.any { it.isNotEmpty() }
            ChartKind.CANDLESTICK -> block.candlesticks.isNotEmpty()
            ChartKind.BOX_PLOT -> block.boxPlots.isNotEmpty()
            else -> block.series.any { it.values.isNotEmpty() }
        }
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = block.accessibleDescription }
            .testTag("visual_chart_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            // Header row
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = block.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    val metaParts = listOfNotNull(
                        block.kind.label,
                        block.unit?.let { "Unit: $it" },
                        block.subtitle
                    )
                    if (metaParts.isNotEmpty()) {
                        Text(
                            text = metaParts.joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                if (hasRawTable) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FilterChip(
                            selected = !showTable,
                            onClick = { showTable = false },
                            label = { Text("Chart", style = MaterialTheme.typography.labelSmall) },
                            leadingIcon = {
                                Icon(
                                    Icons.Outlined.BarChart,
                                    contentDescription = "Show chart view",
                                    modifier = Modifier.size(16.dp)
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colorScheme.primaryContainer,
                                selectedLabelColor = colorScheme.onPrimaryContainer
                            ),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("chart_toggle_chart_${block.id}")
                        )
                        FilterChip(
                            selected = showTable,
                            onClick = { showTable = true },
                            label = { Text("Table", style = MaterialTheme.typography.labelSmall) },
                            leadingIcon = {
                                Icon(
                                    Icons.Outlined.TableChart,
                                    contentDescription = "Show data table view",
                                    modifier = Modifier.size(16.dp)
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colorScheme.primaryContainer,
                                selectedLabelColor = colorScheme.onPrimaryContainer
                            ),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .heightIn(min = 48.dp)
                                .testTag("chart_toggle_table_${block.id}")
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            if (showTable && hasRawTable) {
                VisualTableContent(
                    headers = block.rawTableHeaders,
                    rows = block.rawTableRows
                )
            } else if (!hasRenderableData) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(110.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colorScheme.surface)
                        .padding(16.dp)
                ) {
                    Text(
                        text = "No numeric data available to plot for this chart.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                }
            } else {
                // Series filter toggle chips for multi-series charts
                if (block.series.size > 1 && block.kind !in setOf(ChartKind.GAUGE, ChartKind.HEATMAP, ChartKind.CANDLESTICK, ChartKind.BOX_PLOT)) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 8.dp)
                    ) {
                        block.series.forEachIndexed { idx, s ->
                            val selected = idx in activeSeriesIndices
                            val dotColor = ChartSeriesPalette[idx % ChartSeriesPalette.size]
                            FilterChip(
                                selected = selected,
                                onClick = {
                                    activeSeriesIndices = if (selected && activeSeriesIndices.size > 1) {
                                        activeSeriesIndices - idx
                                    } else {
                                        activeSeriesIndices + idx
                                    }
                                    inspectedText = null
                                },
                                label = {
                                    Text(
                                        text = s.name,
                                        style = MaterialTheme.typography.labelSmall,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                },
                                leadingIcon = {
                                    Box(
                                        modifier = Modifier
                                            .size(8.dp)
                                            .clip(CircleShape)
                                            .background(if (selected) dotColor else colorScheme.outlineVariant)
                                    )
                                },
                                modifier = Modifier
                                    .minimumInteractiveComponentSize()
                                    .heightIn(min = 48.dp)
                            )
                        }
                    }
                }

                // Inspected data tooltip
                if (inspectedText != null) {
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = colorScheme.primaryContainer.copy(alpha = 0.85f),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 8.dp)
                            .testTag("chart_tooltip_${block.id}")
                    ) {
                        Text(
                            text = inspectedText.orEmpty(),
                            style = MaterialTheme.typography.labelMedium,
                            color = colorScheme.onPrimaryContainer,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                        )
                    }
                }

                val axisColor = colorScheme.onSurfaceVariant
                val gridColor = colorScheme.outlineVariant.copy(alpha = 0.55f)
                val surfaceColor = colorScheme.surface
                val onSurfaceColor = colorScheme.onSurface

                when (block.kind) {
                    ChartKind.GAUGE -> GaugeChartCanvas(block, axisColor, gridColor, onSurfaceColor) {
                        inspectedText = it
                    }
                    ChartKind.PIE, ChartKind.DONUT -> PieOrDonutChart(
                        block = block,
                        series = visibleSeries.firstOrNull()?.second ?: block.series.first(),
                        isDonut = block.kind == ChartKind.DONUT,
                        surfaceColor = surfaceColor,
                        onSurfaceColor = onSurfaceColor,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.HORIZONTAL_BAR -> HorizontalBarChart(
                        labels = block.labels,
                        series = visibleSeries,
                        unit = block.unit,
                        onSurfaceColor = onSurfaceColor,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.FUNNEL -> FunnelChart(
                        labels = block.labels,
                        series = visibleSeries.firstOrNull()?.second ?: block.series.first(),
                        unit = block.unit,
                        onSurfaceColor = onSurfaceColor,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.TREEMAP -> TreemapChart(
                        labels = block.labels,
                        series = visibleSeries.firstOrNull()?.second ?: block.series.first(),
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.HEATMAP -> HeatmapChart(
                        block = block,
                        axisColor = axisColor,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.RADAR -> RadarChartCanvas(
                        labels = block.labels,
                        series = visibleSeries,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.SCATTER, ChartKind.BUBBLE -> ScatterBubbleCanvas(
                        labels = block.labels,
                        series = visibleSeries,
                        isBubble = block.kind == ChartKind.BUBBLE,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        xLabel = block.xAxisLabel,
                        yLabel = block.yAxisLabel,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.WATERFALL -> WaterfallChartCanvas(
                        labels = block.labels,
                        series = visibleSeries.firstOrNull()?.second ?: block.series.first(),
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.CANDLESTICK -> CandlestickChartCanvas(
                        points = block.candlesticks,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.BOX_PLOT -> BoxPlotChartCanvas(
                        points = block.boxPlots,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.LINE, ChartKind.MULTI_LINE, ChartKind.TIME_SERIES,
                    ChartKind.SCIENTIFIC_PLOT, ChartKind.AREA, ChartKind.STACKED_AREA -> LineAreaChartCanvas(
                        labels = block.labels,
                        series = visibleSeries,
                        filled = block.kind == ChartKind.AREA || block.kind == ChartKind.STACKED_AREA,
                        stacked = block.kind == ChartKind.STACKED_AREA,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                    ChartKind.BAR, ChartKind.GEO_BAR, ChartKind.HISTOGRAM,
                    ChartKind.GROUPED_BAR, ChartKind.STACKED_BAR -> VerticalBarChartCanvas(
                        labels = block.labels,
                        series = visibleSeries,
                        stacked = block.kind == ChartKind.STACKED_BAR,
                        axisColor = axisColor,
                        gridColor = gridColor,
                        unit = block.unit,
                        onInspect = { inspectedText = it }
                    )
                }

                // Axis labels footer
                if (block.xAxisLabel != null || block.yAxisLabel != null) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = block.xAxisLabel?.let { "X: $it" }.orEmpty(),
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = block.yAxisLabel?.let { "Y: $it" }.orEmpty(),
                            style = MaterialTheme.typography.labelSmall,
                            color = colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VerticalBarChartCanvas(
    labels: List<String>,
    series: List<Pair<Int, ChartSeries>>,
    stacked: Boolean,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    if (series.isEmpty()) return
    val count = max(labels.size, series.maxOf { it.second.values.size })
    if (count == 0) return

    val maxVal = remember(series, stacked, count) {
        if (stacked) {
            (0 until count).maxOfOrNull { idx ->
                series.sumOf { (_, s) -> max(0.0, s.values.getOrElse(idx) { 0.0 }) }
            } ?: 1.0
        } else {
            series.flatMap { it.second.values }.maxOrNull() ?: 1.0
        }
    }.let { if (it <= 0.0) 1.0 else it * 1.12 }

    val minVal = remember(series, stacked) {
        if (stacked) 0.0 else min(0.0, series.flatMap { it.second.values }.minOrNull() ?: 0.0)
    }
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0

    val scroll = rememberScrollState()
    val chartWidthDp = if (count > 7) (count * 58).dp else 320.dp

    Box(modifier = Modifier.fillMaxWidth().horizontalScroll(scroll)) {
        Canvas(
            modifier = Modifier
                .width(chartWidthDp)
                .height(220.dp)
                .pointerInput(labels, series, stacked) {
                    detectTapGestures { offset ->
                        val padL = 46.dp.toPx()
                        val padR = 14.dp.toPx()
                        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                        val groupW = plotW / count
                        val idx = ((offset.x - padL) / groupW).toInt().coerceIn(0, count - 1)
                        val lbl = labels.getOrElse(idx) { "#${idx + 1}" }
                        val details = series.joinToString(" · ") { (_, s) ->
                            "${s.name}: ${formatNum(s.values.getOrElse(idx) { 0.0 })}${unit.orEmpty()}"
                        }
                        onInspect("$lbl — $details")
                    }
                }
        ) {
            val padL = 46.dp.toPx()
            val padR = 14.dp.toPx()
            val padT = 14.dp.toPx()
            val padB = 34.dp.toPx()
            val plotW = (size.width - padL - padR).coerceAtLeast(1f)
            val plotH = (size.height - padT - padB).coerceAtLeast(1f)

            val labelPaint = android.graphics.Paint().apply {
                color = axisColor.toArgb()
                textSize = 10.sp.toPx()
                isAntiAlias = true
            }

            // Grid lines + Y-axis labels
            for (step in 0..4) {
                val frac = step / 4f
                val y = padT + plotH * (1f - frac)
                drawLine(gridColor, Offset(padL, y), Offset(padL + plotW, y), strokeWidth = 1f)
                val v = minVal + span * frac
                drawContext.canvas.nativeCanvas.drawText(
                    compactNum(v),
                    4.dp.toPx(),
                    y + 4.dp.toPx(),
                    labelPaint
                )
            }

            val zeroY = padT + plotH * ((maxVal - 0.0) / span).toFloat().coerceIn(0f, 1f)
            val groupW = plotW / count
            val innerW = groupW * 0.7f
            val groupStartPad = (groupW - innerW) / 2f

            for (i in 0 until count) {
                val gx = padL + i * groupW + groupStartPad
                if (stacked) {
                    var accTop = zeroY
                    series.forEach { (origIdx, s) ->
                        val v = max(0.0, s.values.getOrElse(i) { 0.0 })
                        val barH = (v / span * plotH).toFloat()
                        val col = ChartSeriesPalette[origIdx % ChartSeriesPalette.size]
                        drawRoundRect(
                            color = col,
                            topLeft = Offset(gx, accTop - barH),
                            size = Size(innerW, barH),
                            cornerRadius = CornerRadius(4f, 4f)
                        )
                        accTop -= barH
                    }
                } else {
                    val barW = (innerW / series.size).coerceAtLeast(4f)
                    series.forEachIndexed { sPos, (origIdx, s) ->
                        val v = s.values.getOrElse(i) { 0.0 }
                        val barY = padT + plotH * ((maxVal - v) / span).toFloat()
                        val top = min(zeroY, barY)
                        val height = abs(zeroY - barY).coerceAtLeast(2f)
                        val col = ChartSeriesPalette[origIdx % ChartSeriesPalette.size]
                        drawRoundRect(
                            color = col,
                            topLeft = Offset(gx + sPos * barW + 1f, top),
                            size = Size((barW - 2f).coerceAtLeast(2f), height),
                            cornerRadius = CornerRadius(4f, 4f)
                        )
                    }
                }

                val rawLabel = labels.getOrElse(i) { "${i + 1}" }
                val shortLabel = if (rawLabel.length > 9) rawLabel.take(8) + "…" else rawLabel
                labelPaint.textAlign = android.graphics.Paint.Align.CENTER
                drawContext.canvas.nativeCanvas.drawText(
                    shortLabel,
                    padL + i * groupW + groupW / 2f,
                    size.height - 8.dp.toPx(),
                    labelPaint
                )
                labelPaint.textAlign = android.graphics.Paint.Align.LEFT
            }
        }
    }
}

@Composable
private fun LineAreaChartCanvas(
    labels: List<String>,
    series: List<Pair<Int, ChartSeries>>,
    filled: Boolean,
    stacked: Boolean,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    if (series.isEmpty()) return
    val count = max(labels.size, series.maxOf { it.second.values.size })
    if (count == 0) return

    val computedStacks = remember(series, stacked, count) {
        if (!stacked) {
            series.map { it.second.values }
        } else {
            val running = DoubleArray(count) { 0.0 }
            series.map { (_, s) ->
                (0 until count).map { i ->
                    running[i] += max(0.0, s.values.getOrElse(i) { 0.0 })
                    running[i]
                }
            }
        }
    }

    val allVals = computedStacks.flatten()
    val rawMax = allVals.maxOrNull() ?: 1.0
    val rawMin = if (stacked) 0.0 else min(allVals.minOrNull() ?: 0.0, 0.0)
    val span = (rawMax - rawMin).takeIf { it > 0.0 } ?: 1.0
    val maxVal = rawMax + span * 0.08
    val minVal = rawMin
    val effSpan = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0

    val scroll = rememberScrollState()
    val chartWidthDp = if (count > 8) (count * 50).dp else 320.dp

    Box(modifier = Modifier.fillMaxWidth().horizontalScroll(scroll)) {
        Canvas(
            modifier = Modifier
                .width(chartWidthDp)
                .height(220.dp)
                .pointerInput(labels, series) {
                    detectTapGestures { offset ->
                        val padL = 46.dp.toPx()
                        val padR = 16.dp.toPx()
                        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                        val stepX = if (count > 1) plotW / (count - 1) else plotW
                        val idx = ((offset.x - padL + stepX / 2f) / stepX).toInt().coerceIn(0, count - 1)
                        val lbl = labels.getOrElse(idx) { "#${idx + 1}" }
                        val details = series.joinToString(" · ") { (_, s) ->
                            "${s.name}: ${formatNum(s.values.getOrElse(idx) { 0.0 })}${unit.orEmpty()}"
                        }
                        onInspect("$lbl — $details")
                    }
                }
        ) {
            val padL = 46.dp.toPx()
            val padR = 16.dp.toPx()
            val padT = 14.dp.toPx()
            val padB = 34.dp.toPx()
            val plotW = (size.width - padL - padR).coerceAtLeast(1f)
            val plotH = (size.height - padT - padB).coerceAtLeast(1f)
            val stepX = if (count > 1) plotW / (count - 1) else 0f

            val labelPaint = android.graphics.Paint().apply {
                color = axisColor.toArgb()
                textSize = 10.sp.toPx()
                isAntiAlias = true
            }

            for (step in 0..4) {
                val frac = step / 4f
                val y = padT + plotH * (1f - frac)
                drawLine(gridColor, Offset(padL, y), Offset(padL + plotW, y), strokeWidth = 1f)
                drawContext.canvas.nativeCanvas.drawText(
                    compactNum(minVal + effSpan * frac),
                    4.dp.toPx(),
                    y + 4.dp.toPx(),
                    labelPaint
                )
            }

            val drawOrder = if (stacked) series.indices.reversed() else series.indices
            drawOrder.forEach { sIdx ->
                val (origIdx, _) = series[sIdx]
                val vals = computedStacks[sIdx]
                val col = ChartSeriesPalette[origIdx % ChartSeriesPalette.size]
                val linePath = Path()
                val fillPath = Path()
                val pts = mutableListOf<Offset>()

                for (i in 0 until min(count, vals.size)) {
                    val x = if (count > 1) padL + i * stepX else padL + plotW / 2f
                    val y = padT + plotH * ((maxVal - vals[i]) / effSpan).toFloat()
                    pts.add(Offset(x, y))
                    if (i == 0) linePath.moveTo(x, y) else linePath.lineTo(x, y)
                }

                if (filled && pts.isNotEmpty()) {
                    fillPath.addPath(linePath)
                    fillPath.lineTo(pts.last().x, padT + plotH)
                    fillPath.lineTo(pts.first().x, padT + plotH)
                    fillPath.close()
                    drawPath(fillPath, col.copy(alpha = if (stacked) 0.36f else 0.22f))
                }

                drawPath(linePath, col, style = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round))
                if (count <= 24) {
                    pts.forEach { p ->
                        drawCircle(col, radius = 3.5.dp.toPx(), center = p)
                    }
                }
            }

            val skip = max(1, count / 7)
            labelPaint.textAlign = android.graphics.Paint.Align.CENTER
            for (i in 0 until count step skip) {
                val x = if (count > 1) padL + i * stepX else padL + plotW / 2f
                val rawLabel = labels.getOrElse(i) { "${i + 1}" }
                val shortLabel = if (rawLabel.length > 8) rawLabel.take(7) + "…" else rawLabel
                drawContext.canvas.nativeCanvas.drawText(
                    shortLabel,
                    x,
                    size.height - 8.dp.toPx(),
                    labelPaint
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PieOrDonutChart(
    block: ChartBlock,
    series: ChartSeries,
    isDonut: Boolean,
    surfaceColor: Color,
    onSurfaceColor: Color,
    onInspect: (String) -> Unit
) {
    val entries = remember(block.labels, series.values) {
        series.values.mapIndexed { idx, v ->
            val lbl = block.labels.getOrElse(idx) { "Slice ${idx + 1}" }
            Triple(idx, lbl, max(0.0, v))
        }
    }
    val total = entries.sumOf { it.third }.takeIf { it > 0.0 } ?: 1.0

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(164.dp)
        ) {
            Canvas(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(entries, total) {
                        detectTapGestures { offset ->
                            val cx = size.width / 2f
                            val cy = size.height / 2f
                            val dx = offset.x - cx
                            val dy = offset.y - cy
                            var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat() + 90f
                            if (angle < 0f) angle += 360f
                            var acc = 0f
                            for ((_, lbl, v) in entries) {
                                val sweep = (v / total * 360.0).toFloat()
                                if (angle in acc..(acc + sweep)) {
                                    val pct = (v / total * 100.0)
                                    onInspect("$lbl: ${formatNum(v)}${block.unit.orEmpty()} (${formatNum(pct)}%)")
                                    break
                                }
                                acc += sweep
                            }
                        }
                    }
            ) {
                var startAngle = -90f
                entries.forEach { (idx, _, v) ->
                    val sweep = (v / total * 360.0).toFloat()
                    val col = ChartSeriesPalette[idx % ChartSeriesPalette.size]
                    drawArc(
                        color = col,
                        startAngle = startAngle,
                        sweepAngle = sweep,
                        useCenter = true,
                        topLeft = Offset(6f, 6f),
                        size = Size(size.width - 12f, size.height - 12f)
                    )
                    startAngle += sweep
                }
                if (isDonut) {
                    val holeR = size.minDimension * 0.28f
                    drawCircle(color = surfaceColor, radius = holeR)
                }
            }
            if (isDonut) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = compactNum(total),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = onSurfaceColor
                    )
                    Text(
                        text = block.unit ?: "Total",
                        style = MaterialTheme.typography.labelSmall,
                        color = onSurfaceColor.copy(alpha = 0.7f)
                    )
                }
            }
        }

        Column(
            verticalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.weight(1f)
        ) {
            entries.forEach { (idx, lbl, v) ->
                val pct = v / total * 100.0
                val col = ChartSeriesPalette[idx % ChartSeriesPalette.size]
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            onInspect("$lbl: ${formatNum(v)}${block.unit.orEmpty()} (${formatNum(pct)}%)")
                        }
                        .padding(vertical = 2.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(col)
                    )
                    Text(
                        text = lbl,
                        style = MaterialTheme.typography.labelSmall,
                        color = onSurfaceColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "${formatNum(pct)}%",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Medium,
                        color = onSurfaceColor.copy(alpha = 0.8f)
                    )
                }
            }
        }
    }
}

@Composable
private fun HorizontalBarChart(
    labels: List<String>,
    series: List<Pair<Int, ChartSeries>>,
    unit: String?,
    onSurfaceColor: Color,
    onInspect: (String) -> Unit
) {
    val first = series.firstOrNull() ?: return
    val maxVal = first.second.values.maxOfOrNull { abs(it) }?.takeIf { it > 0.0 } ?: 1.0
    val barColor = ChartSeriesPalette[first.first % ChartSeriesPalette.size]

    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        first.second.values.forEachIndexed { idx, v ->
            val lbl = labels.getOrElse(idx) { "Item ${idx + 1}" }
            val frac = (abs(v) / maxVal).toFloat().coerceIn(0.02f, 1f)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        val details = series.joinToString(" · ") { (_, s) ->
                            "${s.name}: ${formatNum(s.values.getOrElse(idx) { 0.0 })}${unit.orEmpty()}"
                        }
                        onInspect("$lbl — $details")
                    }
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = lbl,
                        style = MaterialTheme.typography.labelSmall,
                        color = onSurfaceColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "${formatNum(v)}${unit.orEmpty()}",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = onSurfaceColor
                    )
                }
                Spacer(modifier = Modifier.height(3.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(10.dp)
                        .clip(RoundedCornerShape(5.dp))
                        .background(onSurfaceColor.copy(alpha = 0.08f))
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(frac)
                            .height(10.dp)
                            .clip(RoundedCornerShape(5.dp))
                            .background(barColor)
                    )
                }
            }
        }
    }
}

@Composable
private fun FunnelChart(
    labels: List<String>,
    series: ChartSeries,
    unit: String?,
    onSurfaceColor: Color,
    onInspect: (String) -> Unit
) {
    val maxVal = series.values.maxOfOrNull { max(0.0, it) }?.takeIf { it > 0.0 } ?: 1.0
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        series.values.forEachIndexed { idx, v ->
            val lbl = labels.getOrElse(idx) { "Stage ${idx + 1}" }
            val frac = (max(0.0, v) / maxVal).toFloat().coerceIn(0.22f, 1f)
            val pctOfTop = max(0.0, v) / maxVal * 100.0
            val col = ChartSeriesPalette[idx % ChartSeriesPalette.size]
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxWidth(frac)
                    .heightIn(min = 36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(col.copy(alpha = 0.85f))
                    .clickable {
                        onInspect("$lbl: ${formatNum(v)}${unit.orEmpty()} (${formatNum(pctOfTop)}% of top)")
                    }
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
                Text(
                    text = "$lbl · ${compactNum(v)}${unit.orEmpty()} (${pctOfTop.roundToInt()}%)",
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun TreemapChart(
    labels: List<String>,
    series: ChartSeries,
    unit: String?,
    onInspect: (String) -> Unit
) {
    val items = remember(labels, series.values) {
        series.values.mapIndexed { i, v ->
            Triple(i, labels.getOrElse(i) { "Item ${i + 1}" }, max(0.0, v))
        }.filter { it.third > 0.0 }.sortedByDescending { it.third }
    }
    val total = items.sumOf { it.third }.takeIf { it > 0.0 } ?: 1.0
    if (items.isEmpty()) return

    val rows = remember(items) {
        items.chunked(3)
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.fillMaxWidth()) {
        rows.forEach { rowItems ->
            val rowSum = rowItems.sumOf { it.third }.coerceAtLeast(1.0)
            val rowHeight = (62.dp * (rowSum / total * 2.2).toFloat().coerceIn(0.85f, 1.8f))
            Row(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.fillMaxWidth().height(rowHeight)
            ) {
                rowItems.forEach { (idx, lbl, v) ->
                    val weight = (v / rowSum).toFloat().coerceAtLeast(0.15f)
                    val col = ChartSeriesPalette[idx % ChartSeriesPalette.size]
                    Box(
                        modifier = Modifier
                            .weight(weight)
                            .fillMaxSize()
                            .clip(RoundedCornerShape(8.dp))
                            .background(col.copy(alpha = 0.88f))
                            .clickable {
                                onInspect("$lbl: ${formatNum(v)}${unit.orEmpty()} (${formatNum(v / total * 100.0)}%)")
                            }
                            .padding(6.dp)
                    ) {
                        Column {
                            Text(
                                text = lbl,
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${compactNum(v)}${unit.orEmpty()}",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White.copy(alpha = 0.85f),
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HeatmapChart(
    block: ChartBlock,
    axisColor: Color,
    onInspect: (String) -> Unit
) {
    val matrix = block.heatmapMatrix
    val allVals = matrix.flatten()
    val minVal = allVals.minOrNull() ?: 0.0
    val maxVal = allVals.maxOrNull() ?: 1.0
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0
    val cols = matrix.maxOfOrNull { it.size } ?: 0
    if (cols == 0) return

    val scroll = rememberScrollState()
    Box(modifier = Modifier.fillMaxWidth().horizontalScroll(scroll)) {
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            // Column headers
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Spacer(modifier = Modifier.width(68.dp))
                for (c in 0 until cols) {
                    Text(
                        text = block.labels.getOrElse(c) { "C${c + 1}" },
                        style = MaterialTheme.typography.labelSmall,
                        color = axisColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.width(52.dp)
                    )
                }
            }
            matrix.forEachIndexed { r, row ->
                val rLabel = block.heatmapRowLabels.getOrElse(r) { "R${r + 1}" }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Text(
                        text = rLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = axisColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.width(68.dp)
                    )
                    for (c in 0 until cols) {
                        val v = row.getOrElse(c) { 0.0 }
                        val t = ((v - minVal) / span).toFloat().coerceIn(0f, 1f)
                        val cellColor = lerpColor(Color(0xFF1E3A5F), AciBlueBright, t)
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(width = 52.dp, height = 34.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(cellColor)
                                .clickable {
                                    val cLabel = block.labels.getOrElse(c) { "C${c + 1}" }
                                    onInspect("$rLabel × $cLabel: ${formatNum(v)}${block.unit.orEmpty()}")
                                }
                        ) {
                            Text(
                                text = compactNum(v),
                                style = MaterialTheme.typography.labelSmall,
                                color = if (t > 0.58f) Color(0xFF0A1424) else Color.White,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RadarChartCanvas(
    labels: List<String>,
    series: List<Pair<Int, ChartSeries>>,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    val axesCount = max(labels.size, series.maxOfOrNull { it.second.values.size } ?: 0)
    if (axesCount < 3) {
        Text(
            text = "Radar charts require at least 3 axes.",
            style = MaterialTheme.typography.bodySmall,
            color = axisColor
        )
        return
    }
    val maxVal = series.flatMap { it.second.values }.maxOfOrNull { max(0.0, it) }?.takeIf { it > 0.0 } ?: 1.0

    Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxWidth()) {
        Canvas(
            modifier = Modifier
                .size(230.dp)
                .pointerInput(labels, series) {
                    detectTapGestures { offset ->
                        val cx = size.width / 2f
                        val cy = size.height / 2f
                        val angle = atan2((offset.y - cy).toDouble(), (offset.x - cx).toDouble()) + PI / 2.0
                        val norm = ((angle + 2 * PI) % (2 * PI)) / (2 * PI)
                        val idx = (norm * axesCount).roundToInt() % axesCount
                        val lbl = labels.getOrElse(idx) { "Axis ${idx + 1}" }
                        val detail = series.joinToString(" · ") { (_, s) ->
                            "${s.name}: ${formatNum(s.values.getOrElse(idx) { 0.0 })}${unit.orEmpty()}"
                        }
                        onInspect("$lbl — $detail")
                    }
                }
        ) {
            val cx = size.width / 2f
            val cy = size.height / 2f
            val r = min(cx, cy) * 0.72f
            val paint = android.graphics.Paint().apply {
                color = axisColor.toArgb()
                textSize = 10.sp.toPx()
                isAntiAlias = true
                textAlign = android.graphics.Paint.Align.CENTER
            }

            // Concentric polygon rings
            for (ring in 1..4) {
                val rf = r * ring / 4f
                val path = Path()
                for (i in 0 until axesCount) {
                    val a = -PI / 2.0 + 2.0 * PI * i / axesCount
                    val px = cx + (rf * cos(a)).toFloat()
                    val py = cy + (rf * sin(a)).toFloat()
                    if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
                }
                path.close()
                drawPath(path, gridColor, style = Stroke(width = 1f))
            }

            // Spokes + axis labels
            for (i in 0 until axesCount) {
                val a = -PI / 2.0 + 2.0 * PI * i / axesCount
                drawLine(
                    gridColor,
                    Offset(cx, cy),
                    Offset(cx + (r * cos(a)).toFloat(), cy + (r * sin(a)).toFloat()),
                    strokeWidth = 1f
                )
                val lx = cx + ((r + 16.dp.toPx()) * cos(a)).toFloat()
                val ly = cy + ((r + 14.dp.toPx()) * sin(a)).toFloat() + 3.dp.toPx()
                drawContext.canvas.nativeCanvas.drawText(
                    labels.getOrElse(i) { "A${i + 1}" }.take(10),
                    lx,
                    ly,
                    paint
                )
            }

            // Series polygons
            series.forEach { (origIdx, s) ->
                val col = ChartSeriesPalette[origIdx % ChartSeriesPalette.size]
                val path = Path()
                for (i in 0 until axesCount) {
                    val a = -PI / 2.0 + 2.0 * PI * i / axesCount
                    val frac = (max(0.0, s.values.getOrElse(i) { 0.0 }) / maxVal).toFloat().coerceIn(0f, 1f)
                    val px = cx + (r * frac * cos(a)).toFloat()
                    val py = cy + (r * frac * sin(a)).toFloat()
                    if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
                }
                path.close()
                drawPath(path, col.copy(alpha = 0.22f))
                drawPath(path, col, style = Stroke(width = 2.dp.toPx()))
            }
        }
    }
}

@Composable
private fun ScatterBubbleCanvas(
    labels: List<String>,
    series: List<Pair<Int, ChartSeries>>,
    isBubble: Boolean,
    axisColor: Color,
    gridColor: Color,
    xLabel: String?,
    yLabel: String?,
    onInspect: (String) -> Unit
) {
    val primary = series.firstOrNull()?.second ?: return
    val xs = remember(primary) {
        if (primary.xValues.size == primary.values.size && primary.xValues.isNotEmpty()) {
            primary.xValues
        } else {
            primary.values.indices.map { it.toDouble() }
        }
    }
    val ys = primary.values
    if (xs.isEmpty() || ys.isEmpty()) return

    val minX = xs.minOrNull() ?: 0.0
    val maxX = xs.maxOrNull() ?: 1.0
    val minY = ys.minOrNull() ?: 0.0
    val maxY = ys.maxOrNull() ?: 1.0
    val spanX = (maxX - minX).takeIf { it > 0.0 } ?: 1.0
    val spanY = (maxY - minY).takeIf { it > 0.0 } ?: 1.0
    val maxSize = primary.sizes.maxOrNull()?.takeIf { it > 0.0 } ?: 1.0

    Canvas(
        modifier = Modifier
            .fillMaxWidth()
            .height(210.dp)
            .pointerInput(xs, ys, labels) {
                detectTapGestures { offset ->
                    val padL = 44.dp.toPx()
                    val padR = 16.dp.toPx()
                    val padT = 16.dp.toPx()
                    val padB = 30.dp.toPx()
                    val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                    val plotH = (size.height - padT - padB).coerceAtLeast(1f)
                    var bestIdx = 0
                    var bestDist = Float.MAX_VALUE
                    for (i in ys.indices) {
                        val px = padL + ((xs[i] - minX) / spanX * plotW).toFloat()
                        val py = padT + plotH * (1f - ((ys[i] - minY) / spanY).toFloat())
                        val d = sqrt((offset.x - px) * (offset.x - px) + (offset.y - py) * (offset.y - py))
                        if (d < bestDist) {
                            bestDist = d
                            bestIdx = i
                        }
                    }
                    val lbl = labels.getOrElse(bestIdx) { "Point ${bestIdx + 1}" }
                    onInspect("$lbl — ${xLabel ?: "X"}: ${formatNum(xs[bestIdx])}, ${yLabel ?: "Y"}: ${formatNum(ys[bestIdx])}")
                }
            }
    ) {
        val padL = 44.dp.toPx()
        val padR = 16.dp.toPx()
        val padT = 16.dp.toPx()
        val padB = 30.dp.toPx()
        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
        val plotH = (size.height - padT - padB).coerceAtLeast(1f)

        val paint = android.graphics.Paint().apply {
            color = axisColor.toArgb()
            textSize = 10.sp.toPx()
            isAntiAlias = true
        }
        for (s in 0..4) {
            val f = s / 4f
            val y = padT + plotH * (1f - f)
            drawLine(gridColor, Offset(padL, y), Offset(padL + plotW, y), 1f)
            drawContext.canvas.nativeCanvas.drawText(compactNum(minY + spanY * f), 4.dp.toPx(), y + 4.dp.toPx(), paint)
        }
        val col = ChartSeriesPalette[series.first().first % ChartSeriesPalette.size]
        for (i in ys.indices) {
            val px = padL + ((xs[i] - minX) / spanX * plotW).toFloat()
            val py = padT + plotH * (1f - ((ys[i] - minY) / spanY).toFloat())
            val radius = if (isBubble && primary.sizes.isNotEmpty()) {
                val sv = primary.sizes.getOrElse(i) { 1.0 }
                (6f + (sqrt(sv / maxSize) * 16f).toFloat()).dp.toPx() * 0.45f
            } else {
                5.5.dp.toPx()
            }
            drawCircle(col.copy(alpha = if (isBubble) 0.6f else 0.9f), radius = radius, center = Offset(px, py))
            if (isBubble) drawCircle(col, radius = radius, center = Offset(px, py), style = Stroke(1.5f))
        }
    }
}

@Composable
private fun WaterfallChartCanvas(
    labels: List<String>,
    series: ChartSeries,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    if (series.values.isEmpty()) return
    val running = remember(series.values) {
        var cur = 0.0
        series.values.map { delta ->
            val start = cur
            cur += delta
            Triple(start, cur, delta)
        }
    }
    val allVals = running.flatMap { listOf(it.first, it.second) } + 0.0
    val minVal = allVals.minOrNull() ?: 0.0
    val maxVal = allVals.maxOrNull() ?: 1.0
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0
    val count = series.values.size

    Canvas(
        modifier = Modifier
            .fillMaxWidth()
            .height(210.dp)
            .pointerInput(labels, running) {
                detectTapGestures { offset ->
                    val padL = 46.dp.toPx()
                    val padR = 14.dp.toPx()
                    val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                    val idx = ((offset.x - padL) / (plotW / count)).toInt().coerceIn(0, count - 1)
                    val (s, e, d) = running[idx]
                    val lbl = labels.getOrElse(idx) { "Step ${idx + 1}" }
                    val sign = if (d >= 0) "+" else ""
                    onInspect("$lbl: $sign${formatNum(d)}${unit.orEmpty()} (${formatNum(s)} → ${formatNum(e)})")
                }
            }
    ) {
        val padL = 46.dp.toPx()
        val padR = 14.dp.toPx()
        val padT = 14.dp.toPx()
        val padB = 34.dp.toPx()
        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
        val plotH = (size.height - padT - padB).coerceAtLeast(1f)
        val groupW = plotW / count
        val paint = android.graphics.Paint().apply {
            color = axisColor.toArgb()
            textSize = 10.sp.toPx()
            isAntiAlias = true
            textAlign = android.graphics.Paint.Align.CENTER
        }
        running.forEachIndexed { idx, (start, end, delta) ->
            val y1 = padT + plotH * ((maxVal - max(start, end)) / span).toFloat()
            val y2 = padT + plotH * ((maxVal - min(start, end)) / span).toFloat()
            val x = padL + idx * groupW + groupW * 0.16f
            val w = groupW * 0.68f
            val col = if (delta >= 0) StatusVerified else StatusError
            drawRoundRect(col, Offset(x, y1), Size(w, (y2 - y1).coerceAtLeast(3f)), CornerRadius(4f, 4f))
            if (idx < count - 1) {
                val connY = padT + plotH * ((maxVal - end) / span).toFloat()
                drawLine(gridColor, Offset(x + w, connY), Offset(padL + (idx + 1) * groupW + groupW * 0.16f, connY), 1.5f)
            }
            drawContext.canvas.nativeCanvas.drawText(
                labels.getOrElse(idx) { "${idx + 1}" }.take(8),
                padL + idx * groupW + groupW / 2f,
                size.height - 8.dp.toPx(),
                paint
            )
        }
    }
}

@Composable
private fun CandlestickChartCanvas(
    points: List<CandlestickPoint>,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    if (points.isEmpty()) return
    val minVal = points.minOf { it.low }
    val maxVal = points.maxOf { it.high }
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0

    Canvas(
        modifier = Modifier
            .fillMaxWidth()
            .height(210.dp)
            .pointerInput(points) {
                detectTapGestures { offset ->
                    val padL = 46.dp.toPx()
                    val padR = 14.dp.toPx()
                    val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                    val idx = ((offset.x - padL) / (plotW / points.size)).toInt().coerceIn(0, points.size - 1)
                    val p = points[idx]
                    onInspect("${p.label} — O:${formatNum(p.open)} H:${formatNum(p.high)} L:${formatNum(p.low)} C:${formatNum(p.close)}${unit.orEmpty()}")
                }
            }
    ) {
        val padL = 46.dp.toPx()
        val padR = 14.dp.toPx()
        val padT = 14.dp.toPx()
        val padB = 30.dp.toPx()
        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
        val plotH = (size.height - padT - padB).coerceAtLeast(1f)
        val slotW = plotW / points.size

        for (step in 0..3) {
            val f = step / 3f
            val y = padT + plotH * (1f - f)
            drawLine(gridColor, Offset(padL, y), Offset(padL + plotW, y), 1f)
        }
        points.forEachIndexed { i, p ->
            val cx = padL + i * slotW + slotW / 2f
            val bull = p.close >= p.open
            val col = if (bull) StatusVerified else StatusError
            val yHigh = padT + plotH * ((maxVal - p.high) / span).toFloat()
            val yLow = padT + plotH * ((maxVal - p.low) / span).toFloat()
            val yTop = padT + plotH * ((maxVal - max(p.open, p.close)) / span).toFloat()
            val yBot = padT + plotH * ((maxVal - min(p.open, p.close)) / span).toFloat()
            drawLine(col, Offset(cx, yHigh), Offset(cx, yLow), strokeWidth = 2f)
            drawRect(col, Offset(cx - slotW * 0.28f, yTop), Size(slotW * 0.56f, (yBot - yTop).coerceAtLeast(2f)))
        }
        val paint = android.graphics.Paint().apply {
            color = axisColor.toArgb()
            textSize = 9.5.sp.toPx()
            textAlign = android.graphics.Paint.Align.CENTER
            isAntiAlias = true
        }
        val skip = max(1, points.size / 6)
        for (i in points.indices step skip) {
            drawContext.canvas.nativeCanvas.drawText(
                points[i].label.take(7),
                padL + i * slotW + slotW / 2f,
                size.height - 8.dp.toPx(),
                paint
            )
        }
    }
}

@Composable
private fun BoxPlotChartCanvas(
    points: List<BoxPlotPoint>,
    axisColor: Color,
    gridColor: Color,
    unit: String?,
    onInspect: (String) -> Unit
) {
    if (points.isEmpty()) return
    val minVal = points.minOf { it.min }
    val maxVal = points.maxOf { it.max }
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0

    Canvas(
        modifier = Modifier
            .fillMaxWidth()
            .height(210.dp)
            .pointerInput(points) {
                detectTapGestures { offset ->
                    val padL = 46.dp.toPx()
                    val padR = 14.dp.toPx()
                    val plotW = (size.width - padL - padR).coerceAtLeast(1f)
                    val idx = ((offset.x - padL) / (plotW / points.size)).toInt().coerceIn(0, points.size - 1)
                    val p = points[idx]
                    onInspect("${p.label} — Min:${formatNum(p.min)} Q1:${formatNum(p.q1)} Med:${formatNum(p.median)} Q3:${formatNum(p.q3)} Max:${formatNum(p.max)}${unit.orEmpty()}")
                }
            }
    ) {
        val padL = 46.dp.toPx()
        val padR = 14.dp.toPx()
        val padT = 14.dp.toPx()
        val padB = 30.dp.toPx()
        val plotW = (size.width - padL - padR).coerceAtLeast(1f)
        val plotH = (size.height - padT - padB).coerceAtLeast(1f)
        val slotW = plotW / points.size

        points.forEachIndexed { i, p ->
            val cx = padL + i * slotW + slotW / 2f
            fun yOf(v: Double) = padT + plotH * ((maxVal - v) / span).toFloat()
            val bw = slotW * 0.44f
            drawLine(gridColor, Offset(cx, yOf(p.max)), Offset(cx, yOf(p.min)), strokeWidth = 2f)
            drawLine(axisColor, Offset(cx - bw * 0.4f, yOf(p.max)), Offset(cx + bw * 0.4f, yOf(p.max)), strokeWidth = 2f)
            drawLine(axisColor, Offset(cx - bw * 0.4f, yOf(p.min)), Offset(cx + bw * 0.4f, yOf(p.min)), strokeWidth = 2f)
            drawRect(AciBluePrimary.copy(alpha = 0.35f), Offset(cx - bw / 2f, yOf(p.q3)), Size(bw, (yOf(p.q1) - yOf(p.q3)).coerceAtLeast(2f)))
            drawRect(AciBluePrimary, Offset(cx - bw / 2f, yOf(p.q3)), Size(bw, (yOf(p.q1) - yOf(p.q3)).coerceAtLeast(2f)), style = Stroke(2f))
            drawLine(AciBlueBright, Offset(cx - bw / 2f, yOf(p.median)), Offset(cx + bw / 2f, yOf(p.median)), strokeWidth = 3f)
        }
    }
}

@Composable
private fun GaugeChartCanvas(
    block: ChartBlock,
    axisColor: Color,
    gridColor: Color,
    onSurfaceColor: Color,
    onInspect: (String) -> Unit
) {
    val value = block.gaugeValue ?: return
    val min = block.gaugeMin
    val max = block.gaugeMax.takeIf { it > min } ?: (min + 100.0)
    val frac = ((value - min) / (max - min)).toFloat().coerceIn(0f, 1f)
    val gaugeColor = when {
        frac >= 0.75f -> StatusVerified
        frac >= 0.4f -> AciBluePrimary
        else -> StatusWarning
    }

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onInspect("${block.title}: ${formatNum(value)}${block.unit.orEmpty()} (${(frac * 100).roundToInt()}%)") }
    ) {
        Box(contentAlignment = Alignment.BottomCenter, modifier = Modifier.size(width = 210.dp, height = 120.dp)) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val strokeW = 18.dp.toPx()
                val arcSize = Size(size.width - strokeW * 2, (size.height - strokeW) * 2)
                val topLeft = Offset(strokeW, strokeW / 2f)
                drawArc(gridColor, 180f, 180f, false, topLeft, arcSize, style = Stroke(strokeW, cap = StrokeCap.Round))
                drawArc(gaugeColor, 180f, 180f * frac, false, topLeft, arcSize, style = Stroke(strokeW, cap = StrokeCap.Round))
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(bottom = 8.dp)) {
                Text(
                    text = "${formatNum(value)}${block.unit.orEmpty()}",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = onSurfaceColor
                )
                Text(
                    text = "${compactNum(min)} — ${compactNum(max)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = axisColor
                )
            }
        }
    }
}

@Composable
fun VisualTableCard(
    block: TableBlock,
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
            .testTag("visual_table_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            if (!block.caption.isNullOrBlank()) {
                Text(
                    text = block.caption,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colorScheme.onSurface,
                    modifier = Modifier.padding(bottom = 8.dp)
                )
            }
            VisualTableContent(headers = block.headers, rows = block.rows)
        }
    }
}

@Composable
internal fun VisualTableContent(
    headers: List<String>,
    rows: List<List<String>>,
    modifier: Modifier = Modifier
) {
    val colorScheme = MaterialTheme.colorScheme
    val scroll = rememberScrollState()
    val maxDisplayedRows = 120
    val shownRows = remember(rows) { rows.take(maxDisplayedRows) }

    Column(modifier = modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .horizontalScroll(scroll)
        ) {
            Column {
                // Header row
                Row(
                    modifier = Modifier
                        .background(colorScheme.primaryContainer.copy(alpha = 0.45f))
                        .padding(vertical = 8.dp, horizontal = 4.dp)
                ) {
                    headers.forEach { h ->
                        Text(
                            text = h,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colorScheme.onSurface,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .widthIn(min = 90.dp, max = 180.dp)
                                .padding(horizontal = 8.dp)
                        )
                    }
                }
                shownRows.forEachIndexed { rIdx, row ->
                    val bg = if (rIdx % 2 == 1) colorScheme.surface.copy(alpha = 0.65f) else Color.Transparent
                    Row(
                        modifier = Modifier
                            .background(bg)
                            .padding(vertical = 7.dp, horizontal = 4.dp)
                    ) {
                        headers.indices.forEach { cIdx ->
                            Text(
                                text = row.getOrElse(cIdx) { "" },
                                style = MaterialTheme.typography.bodySmall,
                                color = colorScheme.onSurface.copy(alpha = 0.9f),
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier
                                    .widthIn(min = 90.dp, max = 180.dp)
                                    .padding(horizontal = 8.dp)
                            )
                        }
                    }
                }
            }
        }
        if (rows.size > maxDisplayedRows) {
            Text(
                text = "Showing first $maxDisplayedRows of ${rows.size} rows.",
                style = MaterialTheme.typography.labelSmall,
                color = colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp)
            )
        }
    }
}

private fun lerpColor(start: Color, end: Color, t: Float): Color = Color(
    red = start.red + (end.red - start.red) * t,
    green = start.green + (end.green - start.green) * t,
    blue = start.blue + (end.blue - start.blue) * t,
    alpha = 1f
)

internal fun compactNum(v: Double): String = when {
    !v.isFinite() -> "0"
    abs(v) >= 1_000_000_000 -> String.format("%.1fB", v / 1_000_000_000.0)
    abs(v) >= 1_000_000 -> String.format("%.1fM", v / 1_000_000.0)
    abs(v) >= 1_000 -> String.format("%.1fK", v / 1_000.0)
    v == v.roundToInt().toDouble() -> v.roundToInt().toString()
    else -> String.format("%.1f", v)
}

internal fun formatNum(v: Double): String = when {
    !v.isFinite() -> "0"
    v == v.roundToInt().toDouble() -> v.roundToInt().toString()
    abs(v) >= 100 -> String.format("%.1f", v)
    else -> String.format("%.2f", v).trimEnd('0').trimEnd('.')
}
