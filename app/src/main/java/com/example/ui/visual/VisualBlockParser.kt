package com.example.ui.visual

import com.example.core.media.ImageUrlSafety
import com.example.core.model.ChatRetrievedImage
import com.example.core.model.ChatSourceCitation
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs

/**
 * Provider-independent universal parser and Automatic Visual Decision Engine.
 *
 * Converts BOTH:
 * 1) Explicit structured visual blocks (JSON `blocks`, `aci-visual`, `chart`, `mermaid`, movie reports), AND
 * 2) Suitable Markdown/text responses (tables -> interactive charts with table toggle,
 *    images, chronological timelines, coordinate maps, code fences, media/doc links)
 * into a single ordered list of [VisualBlock] items without duplicating content.
 */
object VisualBlockParser {

    private val FENCE_OPEN = Regex("^```([a-zA-Z0-9_+-]*)\\s*$")
    private val HEADING = Regex("^(#{1,6})\\s+(.*)$")
    private val MD_IMAGE = Regex("!\\[([^\\]]*)\\]\\(([^)\\s]+)(?:\\s+\"([^\"]*)\")?\\)")
    private val MD_LINK = Regex("\\[([^\\]]+)\\]\\((https?://[^)\\s]+)\\)")
    private val TABLE_SEP = Regex("^\\|?\\s*:?-{2,}:?\\s*(\\|\\s*:?-{2,}:?\\s*)+\\|?$")
    private val TIMELINE_LINE = Regex("^(?:[-*]\\s+)?(?:\\*\\*)?((?:\\d{4}(?:-\\d{2}(?:-\\d{2})?)?|\\d{1,2}:\\d{2}(?::\\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{1,2}(?:,?\\s+\\d{4})?|(?:Phase|Step|Stage|Era|Act|Chapter|Milestone|Q[1-4])\\s+[A-Za-z0-9.]+))(?:\\*\\*)?\\s*[:\\-–—]\\s+(.+)$", RegexOption.IGNORE_CASE)
    private val COORD_LINE = Regex("^(?:[-*]\\s+)?(?:\\*\\*)?([^:*()\\n]{2,48})(?:\\*\\*)?\\s*[:\\-–—]?\\s*\\(?(-?\\d{1,2}(?:\\.\\d+)?)\\s*°?\\s*([NS])?\\s*,\\s*(-?\\d{1,3}(?:\\.\\d+)?)\\s*°?\\s*([EW])?\\)?(?:\\s*[\\-–—:]\\s*(.*))?$", RegexOption.IGNORE_CASE)
    private val NUMERIC_CLEAN = Regex("^\\s*[\\$€£¥+]?(-?\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|-?\\d+(?:\\.\\d+)?)\\s*(%|k|K|M|B|ms|s|min|hr|kg|g|m|km|GB|MB|TB|°C|°F|Hz)?\\s*$")

    private val VIDEO_EXT = Regex("\\.(mp4|webm|mkv|mov|m3u8)(\\?.*)?$", RegexOption.IGNORE_CASE)
    private val AUDIO_EXT = Regex("\\.(mp3|wav|m4a|ogg|aac|flac)(\\?.*)?$", RegexOption.IGNORE_CASE)
    private val DOC_EXT = Regex("\\.(pdf|zip|csv|tsv|docx?|xlsx?|pptx?|txt|md)(\\?.*)?$", RegexOption.IGNORE_CASE)

    fun parseResponse(
        content: String,
        retrievedImages: List<ChatRetrievedImage> = emptyList(),
        sources: List<ChatSourceCitation> = emptyList(),
        userPromptHint: String = ""
    ): VisualParseResult {
        val raw = content.trim()
        if (raw.isEmpty()) {
            return VisualParseResult(
                blocks = emptyList(),
                hasVisualElements = false,
                plainTextForCopy = content
            )
        }

        val blocks = mutableListOf<VisualBlock>()
        var blockSeq = 0
        fun nextId(prefix: String): String = "${prefix}_${blockSeq++}"

        fun appendRetrievedImages() {
            if (retrievedImages.isEmpty()) return
            val existingUrls = blocks.filterIsInstance<ImageGalleryBlock>()
                .flatMap { it.images }
                .mapNotNull { it.originalUrl }
                .toSet()
            val items = retrievedImages.mapNotNull { image ->
                val original = ImageUrlSafety.normalizeSafeHttpsUrl(image.originalUrl)
                    ?: return@mapNotNull null
                if (original in existingUrls) return@mapNotNull null
                val thumbnail = ImageUrlSafety.normalizeSafeHttpsUrl(image.thumbnailUrl) ?: original
                VisualImageItem(
                    id = image.id.ifBlank { nextId("retrieved_img") },
                    thumbnailUrl = thumbnail,
                    originalUrl = original,
                    sourcePageUrl = ImageUrlSafety.normalizeSafeHttpsUrl(image.sourcePageUrl),
                    title = image.title.ifBlank { "Retrieved image" },
                    caption = image.attribution.ifBlank { null },
                    provider = image.provider,
                    license = image.license,
                    attribution = image.attribution
                )
            }
            if (items.isNotEmpty()) {
                blocks.add(
                    ImageGalleryBlock(
                        id = nextId("retrieved_gallery"),
                        images = items,
                        title = "Retrieved images",
                        layout = if (items.size > 1) ImageLayoutMode.GALLERY else ImageLayoutMode.SINGLE
                    )
                )
            }
        }

        // Attempt full structured JSON envelope first (e.g., provider structured output or movie report).
        if (raw.startsWith("{") && raw.endsWith("}")) {
            val structured = tryParseRootJson(raw, ::nextId)
            if (structured != null && structured.isNotEmpty()) {
                blocks.addAll(structured)
                appendRetrievedImages()
                return VisualParseResult(
                    blocks = blocks,
                    hasVisualElements = blocks.any { it !is RichTextBlock },
                    plainTextForCopy = content
                )
            }
        }

        val lines = raw.replace("\r\n", "\n").split('\n')
        var i = 0
        val proseBuffer = mutableListOf<String>()

        fun flushProse() {
            val text = proseBuffer.joinToString("\n").trim()
            proseBuffer.clear()
            if (text.isEmpty()) return
            emitProseWithSmartVisuals(text, userPromptHint, blocks, ::nextId)
        }

        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()

            // 1. Fenced code / visual / chart / mermaid blocks
            val fenceMatch = FENCE_OPEN.matchEntire(trimmed)
            if (fenceMatch != null) {
                flushProse()
                val lang = fenceMatch.groupValues[1].trim().lowercase()
                val fenceBody = mutableListOf<String>()
                i++
                while (i < lines.size && lines[i].trim() != "```") {
                    fenceBody.add(lines[i])
                    i++
                }
                if (i < lines.size) i++ // consume closing ```
                val bodyStr = fenceBody.joinToString("\n").trim()

                when (lang) {
                    "mermaid", "diagram", "flowchart", "sequence", "uml" -> {
                        blocks.add(parseMermaidDiagram(nextId("diag"), bodyStr, null))
                    }
                    "aci-visual", "visual", "chart", "aci-chart", "aci-map", "aci-timeline", "aci-video", "aci-audio" -> {
                        val parsed = tryParseStructuredBlockOrArray(bodyStr, ::nextId)
                        if (parsed != null && parsed.isNotEmpty()) {
                            blocks.addAll(parsed)
                        } else {
                            blocks.add(
                                UnsupportedFallbackBlock(
                                    id = nextId("fb"),
                                    rawType = lang,
                                    title = "Visual block ($lang)",
                                    fallbackText = bodyStr
                                )
                            )
                        }
                    }
                    "json" -> {
                        val structured = tryParseStructuredBlockOrArray(bodyStr, ::nextId)
                        if (structured != null && structured.isNotEmpty()) {
                            blocks.addAll(structured)
                        } else {
                            blocks.add(CodeBlock(id = nextId("code"), code = bodyStr, language = "json"))
                        }
                    }
                    else -> {
                        blocks.add(
                            CodeBlock(
                                id = nextId("code"),
                                code = bodyStr,
                                language = lang.ifEmpty { "text" }
                            )
                        )
                    }
                }
                continue
            }

            // 2. Horizontal rule
            if (trimmed.matches(Regex("^(-{3,}|\\*{3,}|_{3,})$"))) {
                flushProse()
                blocks.add(RichTextBlock(id = nextId("div"), markdown = "", isDivider = true))
                i++
                continue
            }

            // 3. Markdown headings
            val headingMatch = HEADING.matchEntire(trimmed)
            if (headingMatch != null) {
                flushProse()
                blocks.add(
                    RichTextBlock(
                        id = nextId("h"),
                        markdown = headingMatch.groupValues[2].trim(),
                        headingLevel = headingMatch.groupValues[1].length
                    )
                )
                i++
                continue
            }

            // 4. Markdown table -> Visual Decision Engine (Chart w/ Table toggle OR clean Table)
            if (trimmed.contains('|') && i + 1 < lines.size && TABLE_SEP.matches(lines[i + 1].trim())) {
                flushProse()
                val headerCells = splitMarkdownTableRow(trimmed)
                i += 2
                val rowList = mutableListOf<List<String>>()
                while (i < lines.size && lines[i].trim().contains('|') && lines[i].trim().isNotEmpty()) {
                    rowList.add(splitMarkdownTableRow(lines[i].trim()))
                    i++
                }
                val caption = (blocks.lastOrNull() as? RichTextBlock)
                    ?.takeIf { it.headingLevel != null }
                    ?.markdown
                val autoChart = tryAutoChartFromTable(
                    id = nextId("chart"),
                    headers = headerCells,
                    rows = rowList,
                    title = caption ?: "${headerCells.getOrNull(1) ?: "Data"} by ${headerCells.getOrNull(0) ?: "Category"}",
                    userPromptHint = userPromptHint
                )
                if (autoChart != null) {
                    // Replace duplicate raw table with interactive chart that includes a Data Table toggle.
                    blocks.add(autoChart)
                } else {
                    blocks.add(
                        TableBlock(
                            id = nextId("tbl"),
                            headers = headerCells,
                            rows = rowList,
                            caption = caption
                        )
                    )
                }
                continue
            }

            // 5. Blockquote / callout
            if (trimmed.startsWith(">")) {
                flushProse()
                val quoteLines = mutableListOf<String>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    quoteLines.add(lines[i].trim().removePrefix(">").trim())
                    i++
                }
                val joined = quoteLines.joinToString("\n")
                val calloutMatch = Regex("^\\[!([A-Z]+)\\]\\s*(.*)$", RegexOption.DOT_MATCHES_ALL).matchEntire(joined)
                if (calloutMatch != null) {
                    blocks.add(
                        InteractiveCalloutBlock(
                            id = nextId("call"),
                            title = calloutMatch.groupValues[1].lowercase().replaceFirstChar { it.uppercase() },
                            body = calloutMatch.groupValues[2].trim(),
                            variant = calloutMatch.groupValues[1].lowercase(),
                            initiallyExpanded = true
                        )
                    )
                } else {
                    blocks.add(RichTextBlock(id = nextId("q"), markdown = joined, isBlockquote = true))
                }
                continue
            }

            // 6. Standalone Markdown image line
            val imgMatches = MD_IMAGE.findAll(trimmed).toList()
            if (imgMatches.isNotEmpty() && trimmed.replace(MD_IMAGE, "").trim().isEmpty()) {
                flushProse()
                val items = imgMatches.mapNotNull { m ->
                    val safeUrl = ImageUrlSafety.normalizeSafeHttpsUrl(m.groupValues[2])
                    if (safeUrl == null) null
                    else VisualImageItem(
                        id = nextId("img"),
                        thumbnailUrl = safeUrl,
                        originalUrl = safeUrl,
                        title = m.groupValues[1].ifBlank { "Image" },
                        caption = m.groupValues[3].takeIf { it.isNotBlank() }
                    )
                }
                if (items.isNotEmpty()) {
                    blocks.add(
                        ImageGalleryBlock(
                            id = nextId("gal"),
                            images = items,
                            layout = if (items.size > 1) ImageLayoutMode.GALLERY else ImageLayoutMode.SINGLE
                        )
                    )
                } else {
                    blocks.add(RichTextBlock(id = nextId("txt"), markdown = trimmed))
                }
                i++
                continue
            }

            // 7. Standalone real media/document link line
            val singleLink = MD_LINK.matchEntire(trimmed)
            if (singleLink != null) {
                val label = singleLink.groupValues[1]
                val url = singleLink.groupValues[2]
                val safeUrl = ImageUrlSafety.normalizeSafeHttpsUrl(url)
                if (safeUrl != null) {
                    when {
                        VIDEO_EXT.containsMatchIn(safeUrl) -> {
                            flushProse()
                            blocks.add(VideoBlock(id = nextId("vid"), title = label, videoUrl = safeUrl))
                            i++
                            continue
                        }
                        AUDIO_EXT.containsMatchIn(safeUrl) -> {
                            flushProse()
                            blocks.add(AudioBlock(id = nextId("aud"), title = label, audioUrl = safeUrl))
                            i++
                            continue
                        }
                        DOC_EXT.containsMatchIn(safeUrl) -> {
                            flushProse()
                            blocks.add(
                                DocumentPreviewBlock(
                                    id = nextId("doc"),
                                    title = label,
                                    fileName = safeUrl.substringAfterLast('/').substringBefore('?').ifBlank { label },
                                    uriString = safeUrl
                                )
                            )
                            i++
                            continue
                        }
                    }
                }
            }

            proseBuffer.add(line)
            i++
        }
        flushProse()

        // Attach grounded document citations cleanly if there's no explicit document block yet
        val hasDocBlock = blocks.any { it is DocumentPreviewBlock }
        if (!hasDocBlock && sources.size == 1 && sources.first().mimeType?.contains("pdf") == true) {
            val s = sources.first()
            blocks.add(
                DocumentPreviewBlock(
                    id = nextId("docsrc"),
                    title = s.fileName,
                    fileName = s.fileName,
                    mimeType = s.mimeType,
                    contentPreview = s.excerptPreview
                )
            )
        }

        appendRetrievedImages()
        val hasVisual = blocks.any { it !is RichTextBlock }
        return VisualParseResult(
            blocks = blocks,
            hasVisualElements = hasVisual,
            plainTextForCopy = content,
            imagesConsumedInline = false
        )
    }

    private fun emitProseWithSmartVisuals(
        text: String,
        userPromptHint: String,
        out: MutableList<VisualBlock>,
        nextId: (String) -> String
    ) {
        val paragraphs = text.split(Regex("\\n{2,}"))
        for (para in paragraphs) {
            val clean = para.trim()
            if (clean.isEmpty()) continue
            val lines = clean.lines().map { it.trim() }.filter { it.isNotEmpty() }

            // Auto-detect chronological timeline (>= 3 dated/staged lines)
            if (lines.size >= 3) {
                val timelineHits = lines.mapNotNull { TIMELINE_LINE.matchEntire(it) }
                if (timelineHits.size >= 3 && timelineHits.size >= lines.size - 1) {
                    val events = timelineHits.mapIndexed { idx, m ->
                        val label = m.groupValues[1].trim()
                        val rest = m.groupValues[2].trim()
                        val split = rest.split(Regex("\\s*[—–|]\\s*"), limit = 2)
                        TimelineEvent(
                            id = nextId("tl_ev"),
                            timeLabel = label,
                            title = split[0].trim(),
                            detail = split.getOrNull(1)?.trim() ?: ""
                        )
                    }
                    out.add(TimelineBlock(id = nextId("tl"), title = "Timeline", events = events))
                    continue
                }
            }

            // Auto-detect coordinate map (>= 2 real lat/lon lines)
            if (lines.size >= 2) {
                val coordHits = lines.mapNotNull { parseCoordinateLine(it, nextId) }
                if (coordHits.size >= 2) {
                    out.add(MapBlock(id = nextId("map"), title = "Locations Map", markers = coordHits))
                    continue
                }
            }

            // Inline Markdown images embedded inside a paragraph
            val imgs = MD_IMAGE.findAll(clean).toList()
            if (imgs.isNotEmpty()) {
                val withoutImgs = clean.replace(MD_IMAGE, "").trim()
                if (withoutImgs.isNotEmpty()) {
                    out.add(RichTextBlock(id = nextId("p"), markdown = withoutImgs))
                }
                val valid = imgs.mapNotNull { m ->
                    val safe = ImageUrlSafety.normalizeSafeHttpsUrl(m.groupValues[2])
                    safe?.let {
                        VisualImageItem(
                            id = nextId("img"),
                            thumbnailUrl = it,
                            originalUrl = it,
                            title = m.groupValues[1].ifBlank { "Image" },
                            caption = m.groupValues[3].takeIf { c -> c.isNotBlank() }
                        )
                    }
                }
                if (valid.isNotEmpty()) {
                    out.add(ImageGalleryBlock(id = nextId("gal"), images = valid))
                }
                continue
            }

            // Check for explicit CSV block pasted directly inside response
            if (lines.size >= 3 && userPromptHint.contains("csv", ignoreCase = true) && lines.all { it.count { c -> c == ',' } >= 1 }) {
                val headers = lines.first().split(',').map { it.trim().trim('"') }
                val rows = lines.drop(1).map { it.split(',').map { c -> c.trim().trim('"') } }
                val chart = tryAutoChartFromTable(nextId("csvchart"), headers, rows, "CSV Visualization", userPromptHint)
                out.add(
                    chart ?: DocumentPreviewBlock(
                        id = nextId("csv"),
                        title = "CSV Preview",
                        fileName = "data.csv",
                        mimeType = "text/csv",
                        csvHeaders = headers,
                        csvRows = rows
                    )
                )
                continue
            }

            out.add(RichTextBlock(id = nextId("p"), markdown = clean))
        }
    }

    private fun parseCoordinateLine(line: String, nextId: (String) -> String): MapMarker? {
        val m = COORD_LINE.matchEntire(line) ?: return null
        val label = m.groupValues[1].trim()
        var lat = m.groupValues[2].toDoubleOrNull() ?: return null
        val ns = m.groupValues[3].uppercase()
        var lon = m.groupValues[4].toDoubleOrNull() ?: return null
        val ew = m.groupValues[5].uppercase()
        if (ns == "S") lat = -abs(lat)
        if (ew == "W") lon = -abs(lon)
        if (lat !in -90.0..90.0 || lon !in -180.0..180.0) return null
        return MapMarker(
            id = nextId("mk"),
            label = label,
            latitude = lat,
            longitude = lon,
            description = m.groupValues[6].trim().takeIf { it.isNotEmpty() }
        )
    }

    internal fun splitMarkdownTableRow(row: String): List<String> =
        row.trim()
            .removePrefix("|")
            .removeSuffix("|")
            .split('|')
            .map { it.trim() }

    private fun parseNumericValue(cell: String): Pair<Double, String?>? {
        val m = NUMERIC_CLEAN.matchEntire(cell.trim()) ?: return null
        var value = m.groupValues[1].replace(",", "").toDoubleOrNull() ?: return null
        val unit = m.groupValues[2].takeIf { it.isNotBlank() }
        if (cell.trim().startsWith("$") || cell.trim().startsWith("€") || cell.trim().startsWith("£")) {
            return value to cell.trim().first().toString()
        }
        return value to unit
    }

    /**
     * Visual Decision Engine for tabular data: automatically promotes numeric
     * tables into the most appropriate interactive chart while preserving the
     * raw table behind a clean "Table" view toggle (never duplicating both!).
     */
    internal fun tryAutoChartFromTable(
        id: String,
        headers: List<String>,
        rows: List<List<String>>,
        title: String,
        userPromptHint: String = ""
    ): ChartBlock? {
        if (headers.size < 2 || rows.size < 2) return null

        val numericCols = mutableListOf<Int>()
        var detectedUnit: String? = null
        val colValues = mutableMapOf<Int, MutableList<Double>>()

        for (col in 1 until headers.size) {
            val parsed = rows.map { row -> parseNumericValue(row.getOrNull(col) ?: "") }
            val validCount = parsed.count { it != null }
            if (validCount >= rows.size && validCount >= 2) {
                numericCols.add(col)
                colValues[col] = parsed.mapNotNull { it?.first }.toMutableList()
                if (detectedUnit == null) {
                    detectedUnit = parsed.firstNotNullOfOrNull { it?.second }
                }
            }
        }
        if (numericCols.isEmpty()) return null

        val labels = rows.map { it.getOrNull(0)?.trim().orEmpty().ifEmpty { "Item" } }
        val series = numericCols.map { col ->
            ChartSeries(
                name = headers[col],
                values = colValues[col] ?: emptyList(),
                unit = detectedUnit
            )
        }

        val hint = userPromptHint.lowercase()
        val firstHeader = headers.first().lowercase()
        val looksTemporal = firstHeader.contains("date") ||
            firstHeader.contains("year") ||
            firstHeader.contains("month") ||
            firstHeader.contains("quarter") ||
            firstHeader.contains("time") ||
            firstHeader.contains("week") ||
            firstHeader.contains("day") ||
            labels.all { it.matches(Regex("^(\\d{4}|Q[1-4].*|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec).*$", RegexOption.IGNORE_CASE)) }

        val singleSeriesSum = if (series.size == 1) series.first().values.sum() else 0.0
        val looksShare = series.size == 1 &&
            labels.size in 2..7 &&
            series.first().values.all { it >= 0.0 } &&
            (detectedUnit == "%" || abs(singleSeriesSum - 100.0) <= 1.5)

        val looksGeo = firstHeader.contains("country") || firstHeader.contains("region") || firstHeader.contains("city") || firstHeader.contains("state")

        val kind = when {
            hint.contains("donut") -> ChartKind.DONUT
            hint.contains("pie") -> ChartKind.PIE
            hint.contains("radar") -> ChartKind.RADAR
            hint.contains("funnel") -> ChartKind.FUNNEL
            hint.contains("waterfall") -> ChartKind.WATERFALL
            hint.contains("treemap") -> ChartKind.TREEMAP
            hint.contains("heatmap") -> ChartKind.HEATMAP
            hint.contains("stacked area") -> ChartKind.STACKED_AREA
            hint.contains("stacked") && series.size >= 2 -> ChartKind.STACKED_BAR
            hint.contains("area") -> ChartKind.AREA
            hint.contains("scatter") && series.size >= 2 -> ChartKind.SCATTER
            hint.contains("line") -> if (series.size > 1) ChartKind.MULTI_LINE else ChartKind.LINE
            looksTemporal && series.size > 1 -> ChartKind.MULTI_LINE
            looksTemporal -> ChartKind.LINE
            looksShare -> ChartKind.DONUT
            looksGeo -> ChartKind.GEO_BAR
            series.size > 1 -> ChartKind.GROUPED_BAR
            labels.any { it.length > 14 } || labels.size > 7 -> ChartKind.HORIZONTAL_BAR
            else -> ChartKind.BAR
        }

        val heatmap = if (kind == ChartKind.HEATMAP) {
            rows.map { r -> numericCols.map { c -> parseNumericValue(r.getOrNull(c) ?: "")?.first ?: 0.0 } }
        } else {
            emptyList()
        }

        return ChartBlock(
            id = id,
            kind = kind,
            title = title,
            labels = labels,
            series = series,
            xAxisLabel = headers.first(),
            yAxisLabel = if (series.size == 1) series.first().name else null,
            unit = detectedUnit,
            heatmapMatrix = heatmap,
            heatmapRowLabels = if (kind == ChartKind.HEATMAP) labels else emptyList(),
            rawTableHeaders = headers,
            rawTableRows = rows
        )
    }

    internal fun parseMermaidDiagram(
        id: String,
        source: String,
        explicitTitle: String?
    ): DiagramBlock {
        val lines = source.lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("%%") }
        val header = lines.firstOrNull()?.lowercase().orEmpty()
        val kind = when {
            header.startsWith("sequencediagram") -> DiagramKind.SEQUENCE
            header.startsWith("erdiagram") -> DiagramKind.ER
            header.startsWith("classdiagram") -> DiagramKind.UML
            header.startsWith("mindmap") -> DiagramKind.MIND_MAP
            header.startsWith("statediagram") -> DiagramKind.WORKFLOW
            header.contains("decision") -> DiagramKind.DECISION_TREE
            header.contains("arch") -> DiagramKind.ARCHITECTURE
            header.contains("network") -> DiagramKind.NETWORK
            header.contains("concept") -> DiagramKind.CONCEPT_MAP
            header.contains("hier") -> DiagramKind.HIERARCHY
            else -> DiagramKind.FLOWCHART
        }
        val direction = when {
            header.contains(" lr") || header.contains(" rl") -> "LR"
            else -> "TD"
        }

        val nodes = linkedMapOf<String, DiagramNode>()
        val edges = mutableListOf<DiagramEdge>()

        fun ensureNode(rawToken: String): String {
            val clean = rawToken.trim().trimEnd(';')
            val match = Regex("^([A-Za-z0-9_.-]+)\\s*(\\[([^\\]]+)\\]|\\(([^)]+)\\)|\\{([^}]+)\\}|\\(\\(([^)]+)\\)\\))?").matchEntire(clean)
            if (match != null) {
                val nid = match.groupValues[1]
                val rect = match.groupValues[3]
                val round = match.groupValues[4]
                val diamond = match.groupValues[5]
                val circle = match.groupValues[6]
                val label = rect.ifBlank { round }.ifBlank { diamond }.ifBlank { circle }.ifBlank { nid }
                val shape = when {
                    diamond.isNotBlank() -> "diamond"
                    circle.isNotBlank() -> "circle"
                    round.isNotBlank() -> "round"
                    else -> "rect"
                }
                if (nid !in nodes || label != nid) {
                    nodes[nid] = DiagramNode(id = nid, label = label.trim('"'), shape = shape)
                }
                return nid
            }
            val safeId = clean.replace(Regex("[^A-Za-z0-9_]"), "_").ifBlank { "node_${nodes.size}" }
            nodes.putIfAbsent(safeId, DiagramNode(id = safeId, label = clean.trim('"')))
            return safeId
        }

        val edgeRegex = Regex("^(.+?)\\s*(-->>|-->\\|([^|]+)\\||-->|-.->|==>|->>|---)\\s*(?:\\|([^|]+)\\|\\s*)?([^:]+?)(?::\\s*(.+))?$")
        for ((idx, line) in lines.withIndex()) {
            if (idx == 0 && (header.startsWith("graph") || header.startsWith("flowchart") || header.startsWith("sequencediagram") || header.startsWith("erdiagram") || header.startsWith("classdiagram") || header.startsWith("mindmap") || header.startsWith("statediagram"))) {
                continue
            }
            if (kind == DiagramKind.MIND_MAP) {
                val rawIndent = source.lines().firstOrNull { it.trim() == line }?.takeWhile { it == ' ' || it == '\t' }?.length ?: 0
                val nid = "mm_$idx"
                nodes[nid] = DiagramNode(id = nid, label = line.trim('(', ')', '[', ']', ' '), level = rawIndent / 2)
                if (idx > 1) {
                    val parent = nodes.values.lastOrNull { it.level < rawIndent / 2 }
                    if (parent != null) edges.add(DiagramEdge(parent.id, nid))
                }
                continue
            }
            val em = edgeRegex.matchEntire(line)
            if (em != null) {
                val fromId = ensureNode(em.groupValues[1])
                val op = em.groupValues[2]
                val edgeLabel = em.groupValues[3].ifBlank { em.groupValues[4] }.ifBlank { em.groupValues[6] }.trim().takeIf { it.isNotEmpty() }
                val toId = ensureNode(em.groupValues[5])
                edges.add(DiagramEdge(fromId, toId, edgeLabel, dashed = op.contains('.')))
            } else if (!line.startsWith("subgraph") && line != "end" && !line.startsWith("style ") && !line.startsWith("classDef ")) {
                ensureNode(line)
            }
        }

        // Assign topological levels for clean layout
        if (kind != DiagramKind.MIND_MAP && nodes.isNotEmpty()) {
            val inDegree = nodes.keys.associateWith { 0 }.toMutableMap()
            edges.forEach { e -> inDegree[e.toId] = (inDegree[e.toId] ?: 0) + 1 }
            val queue = ArrayDeque(inDegree.filterValues { it == 0 }.keys)
            val levelMap = mutableMapOf<String, Int>()
            queue.forEach { levelMap[it] = 0 }
            var guard = 0
            while (queue.isNotEmpty() && guard < 200) {
                guard++
                val cur = queue.removeFirst()
                val curLvl = levelMap[cur] ?: 0
                for (edge in edges.filter { it.fromId == cur }) {
                    val nextLvl = curLvl + 1
                    if ((levelMap[edge.toId] ?: -1) < nextLvl) {
                        levelMap[edge.toId] = nextLvl
                    }
                    inDegree[edge.toId] = (inDegree[edge.toId] ?: 1) - 1
                    if ((inDegree[edge.toId] ?: 0) <= 0) {
                        queue.addLast(edge.toId)
                    }
                }
            }
            nodes.keys.forEach { k ->
                val node = nodes[k]!!
                nodes[k] = node.copy(level = levelMap[k] ?: 0)
            }
        }

        return DiagramBlock(
            id = id,
            kind = kind,
            title = explicitTitle ?: kind.label,
            rawSource = source,
            direction = direction,
            nodes = nodes.values.toList(),
            edges = edges
        )
    }

    private fun tryParseRootJson(raw: String, nextId: (String) -> String): List<VisualBlock>? {
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        if (obj.has("blocks")) {
            return parseBlocksArray(obj.optJSONArray("blocks"), nextId)
        }
        // Native ACI movie understanding report format
        if (obj.has("scenes") && (obj.has("duration_ms") || obj.has("title"))) {
            return listOf(parseVideoObject(obj, nextId("movie")))
        }
        if (obj.has("type")) {
            return listOf(parseSingleBlockObject(obj, nextId))
        }
        return null
    }

    private fun tryParseStructuredBlockOrArray(raw: String, nextId: (String) -> String): List<VisualBlock>? {
        val trimmed = raw.trim()
        if (trimmed.startsWith("[")) {
            val arr = runCatching { JSONArray(trimmed) }.getOrNull() ?: return null
            return parseBlocksArray(arr, nextId)
        }
        if (trimmed.startsWith("{")) {
            return tryParseRootJson(trimmed, nextId)
        }
        return null
    }

    private fun parseBlocksArray(arr: JSONArray?, nextId: (String) -> String): List<VisualBlock> {
        if (arr == null) return emptyList()
        val out = mutableListOf<VisualBlock>()
        for (idx in 0 until arr.length()) {
            val item = arr.optJSONObject(idx) ?: continue
            out.add(parseSingleBlockObject(item, nextId))
        }
        return out
    }

    private fun parseSingleBlockObject(obj: JSONObject, nextId: (String) -> String): VisualBlock {
        val type = obj.optString("type", "unknown").lowercase().trim()
        return when (type) {
            "text", "markdown", "rich_text" -> RichTextBlock(
                id = obj.optString("id").ifBlank { nextId("txt") },
                markdown = obj.optString("content", obj.optString("text", obj.optString("markdown"))),
                headingLevel = if (obj.has("level")) obj.optInt("level") else null
            )
            "code" -> CodeBlock(
                id = obj.optString("id").ifBlank { nextId("code") },
                code = obj.optString("code", obj.optString("content")),
                language = obj.optString("language", "text"),
                caption = obj.optString("caption").takeIf { it.isNotBlank() }
            )
            "table" -> {
                val headers = obj.optJSONArray("headers")?.toStringList().orEmpty()
                val rows = obj.optJSONArray("rows")?.let { rArr ->
                    (0 until rArr.length()).mapNotNull { i -> rArr.optJSONArray(i)?.toStringList() }
                }.orEmpty()
                TableBlock(
                    id = obj.optString("id").ifBlank { nextId("tbl") },
                    headers = headers,
                    rows = rows,
                    caption = obj.optString("title", obj.optString("caption")).takeIf { it.isNotBlank() }
                )
            }
            "chart" -> parseChartObject(obj, obj.optString("id").ifBlank { nextId("chart") })
            "diagram", "mermaid", "flowchart" -> {
                val source = obj.optString("source", obj.optString("mermaid", obj.optString("content")))
                parseMermaidDiagram(
                    id = obj.optString("id").ifBlank { nextId("diag") },
                    source = source,
                    explicitTitle = obj.optString("title").takeIf { it.isNotBlank() }
                )
            }
            "image", "images", "gallery" -> parseImageGalleryObject(obj, nextId)
            "map" -> parseMapObject(obj, nextId)
            "timeline" -> parseTimelineObject(obj, nextId)
            "video", "movie" -> parseVideoObject(obj, obj.optString("id").ifBlank { nextId("vid") })
            "audio" -> parseAudioObject(obj, nextId)
            "document", "file", "pdf" -> parseDocumentObject(obj, nextId("doc"))
            "comparison" -> parseComparisonObject(obj, nextId("cmp"))
            "infographic" -> parseInfographicObject(obj, nextId("info"))
            "callout" -> InteractiveCalloutBlock(
                id = obj.optString("id").ifBlank { nextId("call") },
                title = obj.optString("title", "Note"),
                body = obj.optString("body", obj.optString("content")),
                variant = obj.optString("variant", "info"),
                initiallyExpanded = obj.optBoolean("expanded", true)
            )
            else -> UnsupportedFallbackBlock(
                id = obj.optString("id").ifBlank { nextId("fb") },
                rawType = type,
                title = obj.optString("title").takeIf { it.isNotBlank() },
                fallbackText = obj.optString("content", obj.optString("text", obj.toString()))
            )
        }
    }

    private fun parseChartObject(obj: JSONObject, id: String): ChartBlock {
        val rawKind = obj.optString("chart_type", obj.optString("kind", "bar"))
            .uppercase().replace("-", "_").replace(" ", "_")
        val kind = ChartKind.entries.firstOrNull { it.name == rawKind } ?: ChartKind.BAR
        val labels = obj.optJSONArray("labels")?.toStringList().orEmpty()
        val seriesArr = obj.optJSONArray("series")
        val series = if (seriesArr != null) {
            (0 until seriesArr.length()).mapNotNull { i ->
                val s = seriesArr.optJSONObject(i) ?: return@mapNotNull null
                ChartSeries(
                    name = s.optString("name", "Series ${i + 1}"),
                    values = s.optJSONArray("values")?.toDoubleList().orEmpty(),
                    unit = s.optString("unit").takeIf { it.isNotBlank() },
                    xValues = s.optJSONArray("x_values")?.toDoubleList().orEmpty(),
                    sizes = s.optJSONArray("sizes")?.toDoubleList().orEmpty()
                )
            }
        } else {
            val singleValues = obj.optJSONArray("values")?.toDoubleList().orEmpty()
            if (singleValues.isNotEmpty()) listOf(ChartSeries(name = obj.optString("unit", "Value"), values = singleValues))
            else emptyList()
        }
        val candlesticks = obj.optJSONArray("candlesticks")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                val c = arr.optJSONObject(i) ?: return@mapNotNull null
                CandlestickPoint(
                    label = c.optString("label", "#${i + 1}"),
                    open = c.optDouble("open", 0.0),
                    high = c.optDouble("high", 0.0),
                    low = c.optDouble("low", 0.0),
                    close = c.optDouble("close", 0.0)
                )
            }
        }.orEmpty()
        val boxPlots = obj.optJSONArray("box_plots")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                val b = arr.optJSONObject(i) ?: return@mapNotNull null
                BoxPlotPoint(
                    label = b.optString("label", "#${i + 1}"),
                    min = b.optDouble("min", 0.0),
                    q1 = b.optDouble("q1", 0.0),
                    median = b.optDouble("median", 0.0),
                    q3 = b.optDouble("q3", 0.0),
                    max = b.optDouble("max", 0.0)
                )
            }
        }.orEmpty()
        val heatmap = obj.optJSONArray("matrix")?.let { arr ->
            (0 until arr.length()).mapNotNull { i -> arr.optJSONArray(i)?.toDoubleList() }
        }.orEmpty()
        return ChartBlock(
            id = id,
            kind = kind,
            title = obj.optString("title", "Chart"),
            subtitle = obj.optString("subtitle").takeIf { it.isNotBlank() },
            labels = labels,
            series = series,
            xAxisLabel = obj.optString("x_label").takeIf { it.isNotBlank() },
            yAxisLabel = obj.optString("y_label").takeIf { it.isNotBlank() },
            unit = obj.optString("unit").takeIf { it.isNotBlank() },
            gaugeValue = if (obj.has("value")) obj.optDouble("value") else null,
            gaugeMin = obj.optDouble("min", 0.0),
            gaugeMax = obj.optDouble("max", 100.0),
            heatmapMatrix = heatmap,
            heatmapRowLabels = obj.optJSONArray("row_labels")?.toStringList().orEmpty(),
            candlesticks = candlesticks,
            boxPlots = boxPlots
        )
    }

    private fun parseImageGalleryObject(obj: JSONObject, nextId: (String) -> String): ImageGalleryBlock {
        val arr = obj.optJSONArray("images")
        val items = if (arr != null) {
            (0 until arr.length()).mapNotNull { i ->
                val im = arr.optJSONObject(i) ?: return@mapNotNull null
                val url = im.optString("url", im.optString("original_url"))
                val thumb = im.optString("thumbnail_url", url)
                if (url.isBlank() && thumb.isBlank()) return@mapNotNull null
                VisualImageItem(
                    id = im.optString("id").ifBlank { nextId("img") },
                    thumbnailUrl = thumb.takeIf { it.isNotBlank() },
                    originalUrl = url.takeIf { it.isNotBlank() },
                    sourcePageUrl = im.optString("source_page_url").takeIf { it.isNotBlank() },
                    title = im.optString("title", "Image"),
                    caption = im.optString("caption").takeIf { it.isNotBlank() },
                    provider = im.optString("provider").takeIf { it.isNotBlank() },
                    license = im.optString("license").takeIf { it.isNotBlank() },
                    attribution = im.optString("attribution").takeIf { it.isNotBlank() },
                    isGenerated = im.optBoolean("generated", false)
                )
            }
        } else {
            val url = obj.optString("url", obj.optString("original_url"))
            if (url.isNotBlank()) {
                listOf(
                    VisualImageItem(
                        id = nextId("img"),
                        thumbnailUrl = obj.optString("thumbnail_url", url),
                        originalUrl = url,
                        title = obj.optString("title", "Image"),
                        caption = obj.optString("caption").takeIf { it.isNotBlank() },
                        isGenerated = obj.optBoolean("generated", false)
                    )
                )
            } else emptyList()
        }
        val layoutRaw = obj.optString("layout", "gallery").uppercase()
        val layout = ImageLayoutMode.entries.firstOrNull { it.name == layoutRaw }
            ?: if (items.size > 1) ImageLayoutMode.GALLERY else ImageLayoutMode.SINGLE
        return ImageGalleryBlock(
            id = obj.optString("id").ifBlank { nextId("gal") },
            images = items,
            title = obj.optString("title").takeIf { it.isNotBlank() },
            layout = layout
        )
    }

    private fun parseMapObject(obj: JSONObject, nextId: (String) -> String): MapBlock {
        val arr = obj.optJSONArray("markers") ?: obj.optJSONArray("locations")
        val markers = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            val m = arr?.optJSONObject(i) ?: return@mapNotNull null
            val lat = m.optDouble("lat", m.optDouble("latitude", Double.NaN))
            val lon = m.optDouble("lon", m.optDouble("longitude", m.optDouble("lng", Double.NaN)))
            if (!lat.isFinite() || !lon.isFinite()) return@mapNotNull null
            MapMarker(
                id = m.optString("id").ifBlank { nextId("mk") },
                label = m.optString("label", m.optString("name", "Location ${i + 1}")),
                latitude = lat.coerceIn(-90.0, 90.0),
                longitude = lon.coerceIn(-180.0, 180.0),
                description = m.optString("description").takeIf { it.isNotBlank() },
                value = if (m.has("value")) m.optDouble("value") else null,
                unit = m.optString("unit").takeIf { it.isNotBlank() }
            )
        }
        return MapBlock(
            id = obj.optString("id").ifBlank { nextId("map") },
            title = obj.optString("title", "Map"),
            subtitle = obj.optString("subtitle").takeIf { it.isNotBlank() },
            markers = markers
        )
    }

    private fun parseTimelineObject(obj: JSONObject, nextId: (String) -> String): TimelineBlock {
        val arr = obj.optJSONArray("events")
        val events = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            val e = arr?.optJSONObject(i) ?: return@mapNotNull null
            TimelineEvent(
                id = e.optString("id").ifBlank { nextId("tl_ev") },
                timeLabel = e.optString("time", e.optString("date", e.optString("timestamp", "${i + 1}"))),
                title = e.optString("title", "Event ${i + 1}"),
                detail = e.optString("detail", e.optString("description")),
                badge = e.optString("badge").takeIf { it.isNotBlank() }
            )
        }
        return TimelineBlock(
            id = obj.optString("id").ifBlank { nextId("tl") },
            title = obj.optString("title", "Timeline"),
            events = events
        )
    }

    private fun parseVideoObject(obj: JSONObject, id: String): VideoBlock {
        val scenesArr = obj.optJSONArray("scenes")
        val scenes = (0 until (scenesArr?.length() ?: 0)).mapNotNull { i ->
            val s = scenesArr?.optJSONObject(i) ?: return@mapNotNull null
            val startMs = s.optLong("start_ms", s.optLong("timestamp_ms", 0L))
            VideoSceneItem(
                id = s.optString("id").ifBlank { "sc_$i" },
                index = i + 1,
                timestampLabel = s.optString("timestamp", formatMs(startMs)),
                startMs = startMs,
                title = s.optString("title", "Scene ${i + 1}"),
                summary = s.optString("summary", s.optString("description")),
                characters = s.optJSONArray("characters")?.toStringList().orEmpty(),
                location = s.optString("location").takeIf { it.isNotBlank() },
                action = s.optString("action").takeIf { it.isNotBlank() },
                visualDetails = s.optString("visual_details").takeIf { it.isNotBlank() },
                audioDialogue = s.optString("audio", s.optString("dialogue")).takeIf { it.isNotBlank() },
                transition = s.optString("transition").takeIf { it.isNotBlank() },
                theme = s.optString("theme").takeIf { it.isNotBlank() }
            )
        }
        return VideoBlock(
            id = id,
            title = obj.optString("title", "Video"),
            videoUrl = obj.optString("url", obj.optString("video_url")).takeIf { it.isNotBlank() },
            thumbnailUrl = obj.optString("thumbnail_url").takeIf { it.isNotBlank() },
            durationMs = obj.optLong("duration_ms", 0L),
            subtitleText = obj.optString("subtitles", obj.optString("caption")).takeIf { it.isNotBlank() },
            scenes = scenes,
            audioCoverageNote = obj.optString("audio_coverage_note").takeIf { it.isNotBlank() }
        )
    }

    private fun parseAudioObject(obj: JSONObject, nextId: (String) -> String): AudioBlock {
        val tArr = obj.optJSONArray("transcript")
        val segments = (0 until (tArr?.length() ?: 0)).mapNotNull { i ->
            val seg = tArr?.optJSONObject(i) ?: return@mapNotNull null
            val startMs = seg.optLong("start_ms", 0L)
            AudioTranscriptSegment(
                id = nextId("seg"),
                timestampLabel = seg.optString("timestamp", formatMs(startMs)),
                startMs = startMs,
                speaker = seg.optString("speaker").takeIf { it.isNotBlank() },
                text = seg.optString("text")
            )
        }
        return AudioBlock(
            id = obj.optString("id").ifBlank { nextId("aud") },
            title = obj.optString("title", "Audio"),
            audioUrl = obj.optString("url", obj.optString("audio_url")).takeIf { it.isNotBlank() },
            durationMs = obj.optLong("duration_ms", 0L),
            artist = obj.optString("artist").takeIf { it.isNotBlank() },
            transcript = segments
        )
    }

    private fun parseDocumentObject(obj: JSONObject, id: String): DocumentPreviewBlock {
        return DocumentPreviewBlock(
            id = id,
            title = obj.optString("title", obj.optString("file_name", "Document")),
            fileName = obj.optString("file_name", obj.optString("title", "document")),
            mimeType = obj.optString("mime_type").takeIf { it.isNotBlank() },
            uriString = obj.optString("uri", obj.optString("url")).takeIf { it.isNotBlank() },
            sizeBytes = if (obj.has("size_bytes")) obj.optLong("size_bytes") else null,
            pageCount = if (obj.has("page_count")) obj.optInt("page_count") else null,
            contentPreview = obj.optString("preview", obj.optString("content")).takeIf { it.isNotBlank() },
            csvHeaders = obj.optJSONArray("headers")?.toStringList().orEmpty(),
            csvRows = obj.optJSONArray("rows")?.let { r ->
                (0 until r.length()).mapNotNull { i -> r.optJSONArray(i)?.toStringList() }
            }.orEmpty(),
            archiveEntries = obj.optJSONArray("entries")?.toStringList().orEmpty()
        )
    }

    private fun parseComparisonObject(obj: JSONObject, id: String): ComparisonCardBlock {
        val arr = obj.optJSONArray("items")
        val items = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            val itObj = arr?.optJSONObject(i) ?: return@mapNotNull null
            val attrsObj = itObj.optJSONObject("attributes")
            val attrs = mutableListOf<Pair<String, String>>()
            attrsObj?.keys()?.forEach { k -> attrs.add(k to attrsObj.optString(k)) }
            ComparisonItem(
                title = itObj.optString("title", "Option ${i + 1}"),
                badge = itObj.optString("badge").takeIf { b -> b.isNotBlank() },
                attributes = attrs
            )
        }
        return ComparisonCardBlock(
            id = id,
            title = obj.optString("title", "Comparison"),
            items = items
        )
    }

    private fun parseInfographicObject(obj: JSONObject, id: String): InfographicBlock {
        val mArr = obj.optJSONArray("metrics")
        val metrics = (0 until (mArr?.length() ?: 0)).mapNotNull { i ->
            val m = mArr?.optJSONObject(i) ?: return@mapNotNull null
            InfographicMetric(
                label = m.optString("label", "Metric"),
                value = m.optString("value", "0"),
                detail = m.optString("detail").takeIf { it.isNotBlank() }
            )
        }
        return InfographicBlock(
            id = id,
            title = obj.optString("title", "Summary"),
            subtitle = obj.optString("subtitle").takeIf { it.isNotBlank() },
            metrics = metrics,
            highlights = obj.optJSONArray("highlights")?.toStringList().orEmpty()
        )
    }

    private fun JSONArray.toStringList(): List<String> =
        (0 until length()).map { optString(it, "") }

    private fun JSONArray.toDoubleList(): List<Double> =
        (0 until length()).map { i -> optDouble(i, 0.0).takeIf { it.isFinite() } ?: 0.0 }

    fun formatMs(ms: Long): String {
        val totalSec = (ms.coerceAtLeast(0L) / 1000L)
        val hrs = totalSec / 3600L
        val mins = (totalSec % 3600L) / 60L
        val secs = totalSec % 60L
        return if (hrs > 0) "%d:%02d:%02d".format(hrs, mins, secs) else "%02d:%02d".format(mins, secs)
    }
}
