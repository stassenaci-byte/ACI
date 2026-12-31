package com.example.ui.visual

/**
 * Provider-independent universal content-block model for ACI's conversational
 * visual intelligence layer. Every AI provider (Gemini, OpenAI, local engines,
 * Composio tools, or persisted Room history) resolves into this single schema.
 */
sealed interface VisualBlock {
    val id: String
    val accessibleDescription: String
}

data class RichTextBlock(
    override val id: String,
    val markdown: String,
    val headingLevel: Int? = null,
    val isBlockquote: Boolean = false,
    val isDivider: Boolean = false,
    override val accessibleDescription: String = markdown.take(120)
) : VisualBlock

data class CodeBlock(
    override val id: String,
    val code: String,
    val language: String = "text",
    val caption: String? = null,
    override val accessibleDescription: String = "Code snippet in $language"
) : VisualBlock

data class TableBlock(
    override val id: String,
    val headers: List<String>,
    val rows: List<List<String>>,
    val caption: String? = null,
    val pairedChart: ChartBlock? = null,
    override val accessibleDescription: String = "Table with ${headers.size} columns and ${rows.size} rows"
) : VisualBlock

enum class ChartKind(val label: String) {
    BAR("Bar"),
    HORIZONTAL_BAR("Horizontal Bar"),
    GROUPED_BAR("Grouped Bar"),
    STACKED_BAR("Stacked Bar"),
    LINE("Line"),
    MULTI_LINE("Multi-Line"),
    AREA("Area"),
    STACKED_AREA("Stacked Area"),
    PIE("Pie"),
    DONUT("Donut"),
    SCATTER("Scatter"),
    BUBBLE("Bubble"),
    HISTOGRAM("Histogram"),
    HEATMAP("Heatmap"),
    RADAR("Radar"),
    WATERFALL("Waterfall"),
    FUNNEL("Funnel"),
    TREEMAP("Treemap"),
    BOX_PLOT("Box Plot"),
    CANDLESTICK("Candlestick"),
    GEO_BAR("Regional Data"),
    GAUGE("Gauge"),
    TIME_SERIES("Time Series"),
    SCIENTIFIC_PLOT("Scientific Plot")
}

data class ChartSeries(
    val name: String,
    val values: List<Double>,
    val unit: String? = null,
    val xValues: List<Double> = emptyList(),
    val sizes: List<Double> = emptyList()
)

data class CandlestickPoint(
    val label: String,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double
)

data class BoxPlotPoint(
    val label: String,
    val min: Double,
    val q1: Double,
    val median: Double,
    val q3: Double,
    val max: Double
)

data class ChartBlock(
    override val id: String,
    val kind: ChartKind,
    val title: String,
    val subtitle: String? = null,
    val labels: List<String>,
    val series: List<ChartSeries>,
    val xAxisLabel: String? = null,
    val yAxisLabel: String? = null,
    val unit: String? = null,
    val gaugeValue: Double? = null,
    val gaugeMin: Double = 0.0,
    val gaugeMax: Double = 100.0,
    val heatmapMatrix: List<List<Double>> = emptyList(),
    val heatmapRowLabels: List<String> = emptyList(),
    val candlesticks: List<CandlestickPoint> = emptyList(),
    val boxPlots: List<BoxPlotPoint> = emptyList(),
    val rawTableHeaders: List<String> = emptyList(),
    val rawTableRows: List<List<String>> = emptyList(),
    override val accessibleDescription: String = "$title (${kind.label} chart with ${labels.size} points)"
) : VisualBlock

enum class DiagramKind(val label: String) {
    FLOWCHART("Flowchart"),
    PROCESS("Process"),
    DECISION_TREE("Decision Tree"),
    ARCHITECTURE("Architecture"),
    NETWORK("Network"),
    MIND_MAP("Mind Map"),
    SEQUENCE("Sequence Diagram"),
    ER("ER Diagram"),
    UML("UML / Class"),
    WORKFLOW("Workflow"),
    SCIENTIFIC("Scientific Diagram"),
    CONCEPT_MAP("Concept Map"),
    HIERARCHY("Hierarchy")
}

data class DiagramNode(
    val id: String,
    val label: String,
    val shape: String = "rect",
    val level: Int = 0
)

data class DiagramEdge(
    val fromId: String,
    val toId: String,
    val label: String? = null,
    val dashed: Boolean = false
)

data class DiagramBlock(
    override val id: String,
    val kind: DiagramKind,
    val title: String,
    val rawSource: String,
    val direction: String = "TD",
    val nodes: List<DiagramNode> = emptyList(),
    val edges: List<DiagramEdge> = emptyList(),
    override val accessibleDescription: String = "$title (${kind.label} with ${nodes.size} nodes)"
) : VisualBlock

data class VisualImageItem(
    val id: String,
    val thumbnailUrl: String?,
    val originalUrl: String?,
    val sourcePageUrl: String? = null,
    val title: String,
    val caption: String? = null,
    val provider: String? = null,
    val license: String? = null,
    val attribution: String? = null,
    val isGenerated: Boolean = false
)

enum class ImageLayoutMode {
    SINGLE,
    GALLERY,
    COMPARISON
}

data class ImageGalleryBlock(
    override val id: String,
    val images: List<VisualImageItem>,
    val title: String? = null,
    val layout: ImageLayoutMode = if (images.size > 1) ImageLayoutMode.GALLERY else ImageLayoutMode.SINGLE,
    override val accessibleDescription: String = title ?: "Image gallery with ${images.size} image(s)"
) : VisualBlock

data class MapMarker(
    val id: String,
    val label: String,
    val latitude: Double,
    val longitude: Double,
    val description: String? = null,
    val value: Double? = null,
    val unit: String? = null
)

data class MapBlock(
    override val id: String,
    val title: String,
    val subtitle: String? = null,
    val markers: List<MapMarker>,
    override val accessibleDescription: String = "$title (map with ${markers.size} location(s))"
) : VisualBlock

data class TimelineEvent(
    val id: String,
    val timeLabel: String,
    val title: String,
    val detail: String = "",
    val badge: String? = null
)

data class TimelineBlock(
    override val id: String,
    val title: String,
    val events: List<TimelineEvent>,
    override val accessibleDescription: String = "$title (timeline with ${events.size} events)"
) : VisualBlock

data class VideoSceneItem(
    val id: String,
    val index: Int,
    val timestampLabel: String,
    val startMs: Long = 0L,
    val title: String,
    val summary: String,
    val characters: List<String> = emptyList(),
    val location: String? = null,
    val action: String? = null,
    val visualDetails: String? = null,
    val audioDialogue: String? = null,
    val transition: String? = null,
    val theme: String? = null
)

data class VideoBlock(
    override val id: String,
    val title: String,
    val videoUrl: String? = null,
    val thumbnailUrl: String? = null,
    val durationMs: Long = 0L,
    val subtitleText: String? = null,
    val caption: String? = null,
    val scenes: List<VideoSceneItem> = emptyList(),
    val audioCoverageNote: String? = null,
    override val accessibleDescription: String = "$title (video presentation)"
) : VisualBlock

data class AudioTranscriptSegment(
    val id: String,
    val timestampLabel: String,
    val startMs: Long,
    val speaker: String? = null,
    val text: String
)

data class AudioBlock(
    override val id: String,
    val title: String,
    val audioUrl: String? = null,
    val durationMs: Long = 0L,
    val artist: String? = null,
    val transcript: List<AudioTranscriptSegment> = emptyList(),
    override val accessibleDescription: String = "$title (audio player)"
) : VisualBlock

data class DocumentPreviewBlock(
    override val id: String,
    val title: String,
    val fileName: String,
    val mimeType: String? = null,
    val uriString: String? = null,
    val sizeBytes: Long? = null,
    val pageCount: Int? = null,
    val contentPreview: String? = null,
    val csvHeaders: List<String> = emptyList(),
    val csvRows: List<List<String>> = emptyList(),
    val archiveEntries: List<String> = emptyList(),
    override val accessibleDescription: String = "Document preview for $fileName"
) : VisualBlock

data class ComparisonItem(
    val title: String,
    val badge: String? = null,
    val attributes: List<Pair<String, String>>
)

data class ComparisonCardBlock(
    override val id: String,
    val title: String,
    val items: List<ComparisonItem>,
    override val accessibleDescription: String = "Comparison of ${items.size} items"
) : VisualBlock

data class InfographicMetric(
    val label: String,
    val value: String,
    val detail: String? = null
)

data class InfographicBlock(
    override val id: String,
    val title: String,
    val subtitle: String? = null,
    val metrics: List<InfographicMetric>,
    val highlights: List<String> = emptyList(),
    override val accessibleDescription: String = "$title infographic with ${metrics.size} metrics"
) : VisualBlock

data class InteractiveCalloutBlock(
    override val id: String,
    val title: String,
    val body: String,
    val variant: String = "info",
    val initiallyExpanded: Boolean = false,
    override val accessibleDescription: String = title
) : VisualBlock

data class UnsupportedFallbackBlock(
    override val id: String,
    val rawType: String,
    val title: String? = null,
    val fallbackText: String,
    override val accessibleDescription: String = title ?: "Unsupported block ($rawType)"
) : VisualBlock

data class VisualParseResult(
    val blocks: List<VisualBlock>,
    val hasVisualElements: Boolean,
    val plainTextForCopy: String,
    val imagesConsumedInline: Boolean = false
)
