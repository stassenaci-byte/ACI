package com.example.ui.visual

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lightbulb
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.core.model.ChatRetrievedImage
import com.example.core.model.ChatSourceCitation
import com.example.ui.components.AciClipboard
import com.example.ui.components.ClipboardCopyResult
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.CharcoalElevated
import com.example.ui.theme.StatusError
import com.example.ui.theme.StatusVerified
import com.example.ui.theme.StatusWarning

/**
 * Main conversational visual renderer embedded directly inside ACI's existing
 * HomeScreen ConversationTurnCard.
 *
 * Keeps ordinary conversations natural while automatically elevating charts,
 * tables (without duplicating raw text!), diagrams, maps, timelines, images,
 * audio, video/movie breakdowns, and document previews in exact conversational order.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun VisualResponseView(
    content: String,
    retrievedImages: List<ChatRetrievedImage>,
    sources: List<ChatSourceCitation>,
    onLongClickCopy: () -> Unit,
    userPromptHint: String = "",
    modifier: Modifier = Modifier
) {
    val parseResult = remember(content, retrievedImages, sources, userPromptHint) {
        runCatching {
            VisualBlockParser.parseResponse(
                content = content,
                retrievedImages = retrievedImages,
                sources = sources,
                userPromptHint = userPromptHint
            )
        }.getOrElse {
            VisualParseResult(
                blocks = listOf(RichTextBlock(id = "fallback_raw", markdown = content)),
                hasVisualElements = false,
                plainTextForCopy = content
            )
        }
    }

    // Preserve direct long-press copy handler + response_text testTag expected by HomeScreen tests.
    // Do NOT wrap in SelectionContainer so long-press reliably triggers the explicit copy callback.
    Column(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = modifier
            .fillMaxWidth()
            .combinedClickable(
                onClick = {},
                onLongClick = onLongClickCopy
            )
            .testTag("response_text")
    ) {
        if (parseResult.blocks.isEmpty()) {
            Text(
                text = content,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
        } else {
            parseResult.blocks.forEach { block ->
                RenderSingleVisualBlock(block, onLongClickCopy)
            }
        }
    }
}

@Composable
private fun RenderSingleVisualBlock(
    block: VisualBlock,
    onLongClickCopy: () -> Unit
) {
    when (block) {
        is RichTextBlock -> RichTextBlockView(block, onLongClickCopy)
        is CodeBlock -> CodeBlockCard(block)
        is TableBlock -> VisualTableCard(block)
        is ChartBlock -> VisualChartCard(block)
        is DiagramBlock -> VisualDiagramCard(block)
        is ImageGalleryBlock -> VisualImageGalleryCard(block)
        is MapBlock -> VisualMapCard(block)
        is TimelineBlock -> VisualTimelineCard(block)
        is VideoBlock -> VisualVideoCard(block)
        is AudioBlock -> VisualAudioCard(block)
        is DocumentPreviewBlock -> VisualDocumentPreviewCard(block)
        is ComparisonCardBlock -> VisualComparisonCard(block)
        is InfographicBlock -> VisualInfographicCard(block)
        is InteractiveCalloutBlock -> InteractiveCalloutCard(block)
        is UnsupportedFallbackBlock -> UnsupportedFallbackCard(block)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RichTextBlockView(
    block: RichTextBlock,
    onLongClickCopy: () -> Unit
) {
    val colorScheme = MaterialTheme.colorScheme
    val longPressCopyModifier = Modifier.combinedClickable(
        onClick = {},
        onLongClick = onLongClickCopy
    )
    if (block.isDivider) {
        HorizontalDivider(color = colorScheme.outlineVariant, thickness = 1.dp)
        return
    }
    val styled = remember(block.markdown, colorScheme.primary, colorScheme.surfaceVariant) {
        parseInlineMarkdown(
            raw = block.markdown,
            linkColor = AciBlueBright,
            codeBgColor = colorScheme.surfaceVariant
        )
    }
    when {
        block.headingLevel != null -> {
            val style = when (block.headingLevel) {
                1 -> MaterialTheme.typography.headlineSmall
                2 -> MaterialTheme.typography.titleLarge
                3 -> MaterialTheme.typography.titleMedium
                else -> MaterialTheme.typography.titleSmall
            }
            Text(
                text = styled,
                style = style,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onBackground,
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp).then(longPressCopyModifier)
            )
        }
        block.isBlockquote -> {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(6.dp))
                    .background(colorScheme.surfaceVariant.copy(alpha = 0.45f))
                    .combinedClickable(onClick = {}, onLongClick = onLongClickCopy)
                    .padding(vertical = 8.dp, horizontal = 10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .width(3.dp)
                        .height(22.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(AciBlueBright)
                )
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    text = styled,
                    style = MaterialTheme.typography.bodyMedium,
                    fontStyle = FontStyle.Italic,
                    color = colorScheme.onSurfaceVariant
                )
            }
        }
        else -> {
            Text(
                text = styled,
                style = MaterialTheme.typography.bodyLarge,
                color = colorScheme.onBackground,
                modifier = Modifier
                    .fillMaxWidth()
                    .then(longPressCopyModifier)
                    .testTag("response_text_content")
            )
        }
    }
}

@Composable
private fun CodeBlockCard(block: CodeBlock) {
    val context = LocalContext.current
    val colorScheme = MaterialTheme.colorScheme
    val lines = remember(block.code) { block.code.lines() }
    val isLong = lines.size > 18
    var expanded by remember(block.id) { mutableStateOf(!isLong) }
    var copied by remember(block.id) { mutableStateOf(false) }

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = CharcoalElevated,
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth().testTag("visual_code_card_${block.id}")
    ) {
        Column {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.White.copy(alpha = 0.04f))
                    .padding(start = 12.dp, end = 4.dp, top = 2.dp, bottom = 2.dp)
            ) {
                Text(
                    text = block.language.uppercase() + (block.caption?.let { " · $it" }.orEmpty()),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Medium,
                    color = AciBlueBright
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (isLong) {
                        IconButton(onClick = { expanded = !expanded }) {
                            Icon(
                                if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                                contentDescription = if (expanded) "Collapse code" else "Expand code",
                                tint = colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    IconButton(
                        onClick = {
                            val res = AciClipboard.copyPlainText(context, "Code snippet", block.code)
                            copied = res is ClipboardCopyResult.Success
                        }
                    ) {
                        Icon(
                            if (copied) Icons.Outlined.Check else Icons.Outlined.ContentCopy,
                            contentDescription = "Copy code",
                            tint = if (copied) StatusVerified else colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
            val shown = if (expanded) lines else lines.take(14)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(12.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    shown.forEachIndexed { idx, ln ->
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(
                                text = "${idx + 1}".padStart(2, ' '),
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.5.sp,
                                color = colorScheme.onSurfaceVariant.copy(alpha = 0.5f)
                            )
                            Text(
                                text = ln,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp,
                                color = colorScheme.onSurface
                            )
                        }
                    }
                    if (!expanded && isLong) {
                        Text(
                            text = "… ${lines.size - shown.size} more lines",
                            style = MaterialTheme.typography.labelSmall,
                            color = AciBlueBright,
                            modifier = Modifier
                                .clickable { expanded = true }
                                .padding(top = 4.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun InteractiveCalloutCard(block: InteractiveCalloutBlock) {
    val colorScheme = MaterialTheme.colorScheme
    var expanded by remember(block.id) { mutableStateOf(block.initiallyExpanded) }
    val (accent, icon) = when (block.variant.lowercase()) {
        "warning", "caution" -> StatusWarning to Icons.Outlined.WarningAmber
        "error", "important", "alert" -> StatusError to Icons.Outlined.WarningAmber
        "tip", "insight" -> StatusVerified to Icons.Outlined.Lightbulb
        else -> AciBlueBright to Icons.Outlined.Info
    }

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = accent.copy(alpha = 0.09f),
        border = BorderStroke(1.dp, accent.copy(alpha = 0.35f)),
        modifier = Modifier
            .fillMaxWidth()
            .clickable { expanded = !expanded }
            .testTag("visual_callout_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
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
                    Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(18.dp))
                    Text(
                        text = block.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = accent
                    )
                }
                Icon(
                    if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                    contentDescription = if (expanded) "Collapse note" else "Expand note",
                    tint = accent,
                    modifier = Modifier.size(18.dp)
                )
            }
            AnimatedVisibility(visible = expanded) {
                Text(
                    text = block.body,
                    style = MaterialTheme.typography.bodySmall,
                    color = colorScheme.onSurface,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }
        }
    }
}

@Composable
private fun UnsupportedFallbackCard(block: UnsupportedFallbackBlock) {
    val colorScheme = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colorScheme.surfaceVariant.copy(alpha = 0.45f),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth().testTag("visual_fallback_card_${block.id}")
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Text(
                text = block.title ?: "Content (${block.rawType})",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = block.fallbackText,
                style = MaterialTheme.typography.bodySmall,
                color = colorScheme.onSurface
            )
        }
    }
}

/**
 * Lightweight inline Markdown parser supporting **bold**, *italic*, `code`,
 * ~~strikethrough~~, and [label](url) without pulling heavy external libraries.
 */
internal fun parseInlineMarkdown(
    raw: String,
    linkColor: Color,
    codeBgColor: Color
): AnnotatedString = buildAnnotatedString {
    var i = 0
    while (i < raw.length) {
        when {
            raw.startsWith("**", i) -> {
                val end = raw.indexOf("**", i + 2)
                if (end > i + 2) {
                    pushStyle(SpanStyle(fontWeight = FontWeight.Bold))
                    append(raw.substring(i + 2, end))
                    pop()
                    i = end + 2
                } else {
                    append(raw[i++])
                }
            }
            raw.startsWith("~~", i) -> {
                val end = raw.indexOf("~~", i + 2)
                if (end > i + 2) {
                    pushStyle(SpanStyle(textDecoration = TextDecoration.LineThrough))
                    append(raw.substring(i + 2, end))
                    pop()
                    i = end + 2
                } else {
                    append(raw[i++])
                }
            }
            raw[i] == '`' -> {
                val end = raw.indexOf('`', i + 1)
                if (end > i + 1) {
                    pushStyle(
                        SpanStyle(
                            fontFamily = FontFamily.Monospace,
                            background = codeBgColor.copy(alpha = 0.7f),
                            fontSize = 13.sp
                        )
                    )
                    append(raw.substring(i + 1, end))
                    pop()
                    i = end + 1
                } else {
                    append(raw[i++])
                }
            }
            raw[i] == '*' && i + 1 < raw.length && !raw[i + 1].isWhitespace() -> {
                val end = raw.indexOf('*', i + 1)
                if (end > i + 1) {
                    pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                    append(raw.substring(i + 1, end))
                    pop()
                    i = end + 1
                } else {
                    append(raw[i++])
                }
            }
            raw[i] == '[' -> {
                val closeBracket = raw.indexOf(']', i + 1)
                if (closeBracket > i + 1 && closeBracket + 1 < raw.length && raw[closeBracket + 1] == '(') {
                    val closeParen = raw.indexOf(')', closeBracket + 2)
                    if (closeParen > closeBracket + 2) {
                        val label = raw.substring(i + 1, closeBracket)
                        pushStyle(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline))
                        append(label)
                        pop()
                        i = closeParen + 1
                        continue
                    }
                }
                append(raw[i++])
            }
            else -> append(raw[i++])
        }
    }
}
