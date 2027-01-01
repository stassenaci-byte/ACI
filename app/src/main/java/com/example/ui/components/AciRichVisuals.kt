package com.example.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBlueContainer
import com.example.ui.theme.CharcoalHairline
import java.util.Locale
import kotlin.math.max

/**
 * Turns ordinary Markdown tables in assistant replies into touch-friendly visual
 * summaries. The original response text remains present and copyable; this is an
 * additional presentation layer, not a replacement for the source answer.
 */
@Composable
fun AciRichVisuals(content: String, modifier: Modifier = Modifier) {
    val tables = remember(content) { parseMarkdownTables(content) }
    if (tables.isEmpty()) return

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        tables.forEachIndexed { index, table ->
            val numericColumn = table.headers.indices.firstOrNull { column ->
                table.rows.isNotEmpty() && table.rows.all { row ->
                    row.getOrNull(column)?.let(::numericValue) != null
                }
            }
            if (table.headers.size == 2 && numericColumn == 1) {
                VisualBarChart(table = table, valueColumn = numericColumn)
            } else {
                VisualDataTable(table = table)
            }
        }
    }
}

private data class ParsedTable(val headers: List<String>, val rows: List<List<String>>)

private fun parseMarkdownTables(content: String): List<ParsedTable> {
    val lines = content.lines()
    val result = mutableListOf<ParsedTable>()
    var index = 0
    while (index < lines.size - 1) {
        if (!lines[index].trim().startsWith("|")) {
            index++
            continue
        }
        val header = splitCells(lines[index])
        val separatorIndex = index + 1
        val separator = lines.getOrNull(separatorIndex)?.trim().orEmpty()
        if (header.size < 2 || !separator.startsWith("|") ||
            splitCells(separator).none { it.matches(Regex(":?-{3,}:?")) }
        ) {
            index++
            continue
        }
        val rows = mutableListOf<List<String>>()
        index = separatorIndex + 1
        while (index < lines.size && lines[index].trim().startsWith("|")) {
            val cells = splitCells(lines[index])
            if (cells.size == header.size) rows += cells
            index++
        }
        if (rows.isNotEmpty()) result += ParsedTable(header, rows)
    }
    return result
}

private fun splitCells(line: String): List<String> =
    line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

private fun numericValue(raw: String): Float? {
    val cleaned = raw.replace(",", "").replace(Regex("[^0-9.\\-]"), "")
    return cleaned.toFloatOrNull()?.takeIf { it.isFinite() }
}

@Composable
private fun VisualBarChart(table: ParsedTable, valueColumn: Int) {
    val values = table.rows.mapNotNull { row ->
        val value = numericValue(row[valueColumn]) ?: return@mapNotNull null
        row.firstOrNull().orEmpty() to value
    }
    if (values.isEmpty()) return
    val maxValue = max(1f, values.maxOf { it.second })
    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(16.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, CharcoalHairline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = table.headers.first(),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = table.headers[valueColumn],
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            values.forEach { (label, value) ->
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(label, style = MaterialTheme.typography.bodySmall, maxLines = 1,
                            overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            String.format(Locale.getDefault(), "%.2f", value).trimEnd('0').trimEnd('.'),
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Canvas(Modifier.fillMaxWidth().height(12.dp)) {
                        drawRoundRect(
                            color = AciBlueContainer,
                            cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.height / 2)
                        )
                        drawRoundRect(
                            color = AciBlueBright,
                            topLeft = Offset.Zero,
                            size = Size(size.width * (value.coerceAtLeast(0f) / maxValue), size.height),
                            cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.height / 2)
                        )
                    }
                }
            }
            Text(
                "Visual summary generated from the table in this reply",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun VisualDataTable(table: ParsedTable) {
    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(16.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, CharcoalHairline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.horizontalScroll(rememberScrollState()).padding(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                table.headers.forEach { header ->
                    Text(header, style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold, maxLines = 2)
                }
            }
            Spacer(Modifier.height(8.dp))
            table.rows.forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.padding(vertical = 5.dp)) {
                    row.forEach { cell ->
                        Text(cell, style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 3, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}
