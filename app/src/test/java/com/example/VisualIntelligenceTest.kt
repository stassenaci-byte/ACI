package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.core.model.ChatRetrievedImage
import com.example.core.model.ChatSourceCitation
import com.example.ui.theme.AciTheme
import com.example.ui.visual.AudioBlock
import com.example.ui.visual.ChartBlock
import com.example.ui.visual.ChartKind
import com.example.ui.visual.CodeBlock
import com.example.ui.visual.ComparisonCardBlock
import com.example.ui.visual.DiagramBlock
import com.example.ui.visual.DiagramKind
import com.example.ui.visual.DocumentPreviewBlock
import com.example.ui.visual.ImageGalleryBlock
import com.example.ui.visual.InfographicBlock
import com.example.ui.visual.InteractiveCalloutBlock
import com.example.ui.visual.MapBlock
import com.example.ui.visual.RichTextBlock
import com.example.ui.visual.TableBlock
import com.example.ui.visual.TimelineBlock
import com.example.ui.visual.UnsupportedFallbackBlock
import com.example.ui.visual.VideoBlock
import com.example.ui.visual.VisualBlockParser
import com.example.ui.visual.VisualResponseView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VisualIntelligenceTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun `1 markdown headings, blockquotes, callouts, and dividers parse accurately`() {
        val md = """
            # Executive Summary
            
            Normal conversational **bold** and `inline code`.
            
            > [!TIP] Focus on clarity over clutter.
            
            > A plain quoted remark.
            
            ---
        """.trimIndent()

        val result = VisualBlockParser.parseResponse(md)
        assertTrue(result.blocks.any { it is RichTextBlock && it.headingLevel == 1 && it.markdown == "Executive Summary" })
        assertTrue(result.blocks.any { it is InteractiveCalloutBlock && it.variant == "tip" && it.body.contains("Focus on clarity") })
        assertTrue(result.blocks.any { it is RichTextBlock && it.isBlockquote && it.markdown.contains("plain quoted remark") })
        assertTrue(result.blocks.any { it is RichTextBlock && it.isDivider })
    }

    @Test
    fun `2 numeric markdown table is promoted to chart without duplicating raw table`() {
        val md = """
            ## Quarterly Output
            
            | Quarter | Units |
            | --- | --- |
            | Q1 | 120 |
            | Q2 | 165 |
            | Q3 | 210 |
            | Q4 | 250 |
        """.trimIndent()

        val result = VisualBlockParser.parseResponse(md)
        val charts = result.blocks.filterIsInstance<ChartBlock>()
        val tables = result.blocks.filterIsInstance<TableBlock>()

        assertEquals("Numeric table should be promoted to a single chart", 1, charts.size)
        assertEquals("Raw duplicate table must NOT also be emitted", 0, tables.size)
        assertEquals(ChartKind.LINE, charts.first().kind)
        assertEquals(listOf("Quarter", "Units"), charts.first().rawTableHeaders)
        assertEquals(4, charts.first().rawTableRows.size)
        assertTrue(result.hasVisualElements)
    }

    @Test
    fun `3 automatic chart detection selects appropriate kinds for share, geo, multi-series, long labels, and prompt hints`() {
        val shareChart = VisualBlockParser.tryAutoChartFromTable(
            id = "c1",
            headers = listOf("Segment", "Share"),
            rows = listOf(listOf("Mobile", "55%"), listOf("Web", "30%"), listOf("Desktop", "15%")),
            title = "Traffic Share"
        )
        assertEquals(ChartKind.DONUT, shareChart?.kind)

        val geoChart = VisualBlockParser.tryAutoChartFromTable(
            id = "c2",
            headers = listOf("Country", "Users"),
            rows = listOf(listOf("Kenya", "420"), listOf("Nigeria", "610"), listOf("South Africa", "530")),
            title = "Regional Users"
        )
        assertEquals(ChartKind.GEO_BAR, geoChart?.kind)

        val multiChart = VisualBlockParser.tryAutoChartFromTable(
            id = "c3",
            headers = listOf("Team", "Alpha", "Beta"),
            rows = listOf(listOf("A", "12", "18"), listOf("B", "22", "19")),
            title = "Scores"
        )
        assertEquals(ChartKind.GROUPED_BAR, multiChart?.kind)

        val longLabelChart = VisualBlockParser.tryAutoChartFromTable(
            id = "c4",
            headers = listOf("Initiative", "Points"),
            rows = listOf(listOf("Long Infrastructure Upgrade Initiative", "40"), listOf("Second Very Long Initiative Label", "25")),
            title = "Priorities"
        )
        assertEquals(ChartKind.HORIZONTAL_BAR, longLabelChart?.kind)

        val hintChart = VisualBlockParser.tryAutoChartFromTable(
            id = "c5",
            headers = listOf("Skill", "Score"),
            rows = listOf(listOf("Speed", "8"), listOf("Accuracy", "9"), listOf("Cost", "7")),
            title = "Capabilities",
            userPromptHint = "Show this as a radar chart"
        )
        assertEquals(ChartKind.RADAR, hintChart?.kind)
    }

    @Test
    fun `4 structured JSON parses multiple specialized chart types`() {
        val kinds = listOf(
            "bar", "line", "area", "pie", "donut", "scatter", "bubble",
            "histogram", "heatmap", "radar", "waterfall", "funnel", "treemap",
            "box_plot", "candlestick", "gauge"
        )
        val blocksJson = kinds.joinToString(",") { k ->
            when (k) {
                "gauge" -> """{"type":"chart","chart_type":"gauge","title":"Health","value":82,"min":0,"max":100,"unit":"%"}"""
                "heatmap" -> """{"type":"chart","chart_type":"heatmap","title":"Matrix","labels":["A","B"],"row_labels":["R1","R2"],"matrix":[[1,2],[3,4]]}"""
                "candlestick" -> """{"type":"chart","chart_type":"candlestick","title":"Price","candlesticks":[{"label":"D1","open":10,"high":14,"low":9,"close":13}]}"""
                "box_plot" -> """{"type":"chart","chart_type":"box_plot","title":"Latency","box_plots":[{"label":"API","min":5,"q1":12,"median":20,"q3":30,"max":48}]}"""
                else -> """{"type":"chart","chart_type":"$k","title":"$k chart","labels":["A","B","C"],"series":[{"name":"S1","values":[10,20,30]}]}"""
            }
        }
        val result = VisualBlockParser.parseResponse("""{"blocks":[$blocksJson]}""")
        val charts = result.blocks.filterIsInstance<ChartBlock>()
        assertEquals(kinds.size, charts.size)
        assertEquals(82.0, charts.first { it.kind == ChartKind.GAUGE }.gaugeValue)
        assertEquals(2, charts.first { it.kind == ChartKind.HEATMAP }.heatmapMatrix.size)
        assertEquals(1, charts.first { it.kind == ChartKind.CANDLESTICK }.candlesticks.size)
        assertEquals(1, charts.first { it.kind == ChartKind.BOX_PLOT }.boxPlots.size)
    }

    @Test
    fun `5 structured aci-visual fenced envelope and 6 mixed conversational order are preserved`() {
        val mixed = """
            Here is your overview.
            
            ```aci-visual
            {"type":"infographic","title":"KPI Summary","metrics":[{"label":"Latency","value":"42ms"}]}
            ```
            
            ```mermaid
            flowchart TD
              A[Client] --> B[Worker]
              B --> C{Valid?}
            ```
            
            ```kotlin
            fun ping() = "ok"
            ```
            
            Final note.
        """.trimIndent()

        val result = VisualBlockParser.parseResponse(mixed)
        assertEquals(5, result.blocks.size)
        assertTrue(result.blocks[0] is RichTextBlock)
        assertTrue(result.blocks[1] is InfographicBlock)
        assertTrue(result.blocks[2] is DiagramBlock)
        assertTrue(result.blocks[3] is CodeBlock)
        assertTrue(result.blocks[4] is RichTextBlock)
        assertTrue(result.plainTextForCopy.contains("Final note."))
    }

    @Test
    fun `7 image parsing keeps safe HTTPS URLs and drops unsafe schemes`() {
        val md = """
            ![Safe photo](https://example.com/photo.jpg "Caption")
            ![Bad js](javascript:alert(1))
            ![Bad http](http://example.com/insecure.jpg)
            ![Localhost](https://127.0.0.1/secret.png)
        """.trimIndent()

        val result = VisualBlockParser.parseResponse(md)
        val galleries = result.blocks.filterIsInstance<ImageGalleryBlock>()
        assertEquals(1, galleries.size)
        assertEquals("https://example.com/photo.jpg", galleries.first().images.first().originalUrl)
        assertEquals("Caption", galleries.first().images.first().caption)
    }

    @Test
    fun `8 retrieved images from the chat API become visible gallery blocks with source metadata`() {
        val image = ChatRetrievedImage(
            id = "nasa-earth-1",
            title = "Earth from Space",
            thumbnailUrl = "https://images.example.org/earth-thumb.jpg",
            originalUrl = "https://images.example.org/earth.jpg",
            sourcePageUrl = "https://images.example.org/earth",
            provider = "nasa",
            license = "Public domain",
            attribution = "NASA"
        )

        val result = VisualBlockParser.parseResponse(
            content = "Here is the requested image.",
            retrievedImages = listOf(image, image.copy(id = "duplicate-earth"))
        )
        val gallery = result.blocks.filterIsInstance<ImageGalleryBlock>().single()
        assertEquals("Retrieved images", gallery.title)
        assertEquals(1, gallery.images.size)
        assertEquals("https://images.example.org/earth.jpg", gallery.images.single().originalUrl)
        assertEquals("https://images.example.org/earth-thumb.jpg", gallery.images.single().thumbnailUrl)
        assertEquals("https://images.example.org/earth", gallery.images.single().sourcePageUrl)
        assertEquals("NASA", gallery.images.single().attribution)
        assertEquals("Public domain", gallery.images.single().license)
        assertTrue(result.hasVisualElements)
    }

    @Test
    fun `9 mermaid-compatible diagrams parse flowchart, sequence, ER, UML, and mindmap`() {
        val seq = VisualBlockParser.parseMermaidDiagram(
            id = "d1",
            source = """
                sequenceDiagram
                App->>Worker: POST /chat
                Worker-->>App: JSON blocks
            """.trimIndent(),
            explicitTitle = "Chat Flow"
        )
        assertEquals(DiagramKind.SEQUENCE, seq.kind)
        assertEquals(2, seq.nodes.size)
        assertEquals(2, seq.edges.size)

        val mind = VisualBlockParser.parseMermaidDiagram(
            id = "d2",
            source = """
                mindmap
                  Root
                    Branch A
                    Branch B
            """.trimIndent(),
            explicitTitle = null
        )
        assertEquals(DiagramKind.MIND_MAP, mind.kind)
        assertTrue(mind.nodes.size >= 3)

        val er = VisualBlockParser.parseMermaidDiagram(
            id = "d3",
            source = "erDiagram\nUSER ||--o{ NOTE : owns",
            explicitTitle = null
        )
        assertEquals(DiagramKind.ER, er.kind)

        val uml = VisualBlockParser.parseMermaidDiagram(
            id = "d4",
            source = "classDiagram\nParser --> Block",
            explicitTitle = null
        )
        assertEquals(DiagramKind.UML, uml.kind)
    }

    @Test
    fun `9 audio, video, movie scene report, and media links parse accurately`() {
        val movieJson = """
            {
              "title": "Sample Film",
              "duration_ms": 120000,
              "audio_coverage_note": "No audio track detected.",
              "scenes": [
                {
                  "start_ms": 0,
                  "title": "Opening",
                  "summary": "Wide shot of a city skyline.",
                  "characters": ["Maya"],
                  "location": "Roof",
                  "theme": "Isolation"
                }
              ]
            }
        """.trimIndent()
        val movieParsed = VisualBlockParser.parseResponse(movieJson)
        val movieBlock = movieParsed.blocks.filterIsInstance<VideoBlock>().single()
        assertEquals("Sample Film", movieBlock.title)
        assertEquals(1, movieBlock.scenes.size)
        assertEquals("00:00", movieBlock.scenes.first().timestampLabel)

        val links = VisualBlockParser.parseResponse(
            "[Demo Clip](https://example.com/demo.mp4)\n\n[Podcast Ep 1](https://example.com/ep1.mp3)"
        )
        assertEquals(1, links.blocks.filterIsInstance<VideoBlock>().size)
        assertEquals(1, links.blocks.filterIsInstance<AudioBlock>().size)
    }

    @Test
    fun `10 document previews handle PDF, ZIP, CSV links and single PDF source citation`() {
        val linkResult = VisualBlockParser.parseResponse(
            "[Report](https://example.com/report.pdf)\n\n[Bundle](https://example.com/archive.zip)"
        )
        val docs = linkResult.blocks.filterIsInstance<DocumentPreviewBlock>()
        assertEquals(2, docs.size)
        assertEquals("report.pdf", docs[0].fileName)
        assertEquals("archive.zip", docs[1].fileName)

        val withSource = VisualBlockParser.parseResponse(
            content = "Summary of the attached document.",
            sources = listOf(
                ChatSourceCitation(
                    sourceType = "google_drive",
                    fileName = "quarterly.pdf",
                    driveFileId = "drv_1",
                    mimeType = "application/pdf",
                    groundingMode = "excerpt",
                    excerptPreview = "Revenue increased 12%."
                )
            )
        )
        assertEquals(1, withSource.blocks.filterIsInstance<DocumentPreviewBlock>().size)
        assertEquals("quarterly.pdf", withSource.blocks.filterIsInstance<DocumentPreviewBlock>().first().fileName)
    }

    @Test
    fun `11 unsupported block type falls back gracefully without crashing`() {
        val res = VisualBlockParser.parseResponse(
            """{"type":"hologram_3d","title":"Future Widget","content":"Raw fallback text"}"""
        )
        val fb = res.blocks.filterIsInstance<UnsupportedFallbackBlock>().single()
        assertEquals("hologram_3d", fb.rawType)
        assertEquals("Raw fallback text", fb.fallbackText)
    }

    @Test
    fun `12 timeline, map, comparison, and plain conversation behave appropriately`() {
        val plain = VisualBlockParser.parseResponse("Hey, I'm doing well! How can I help you today?")
        assertFalse(plain.hasVisualElements)
        assertEquals(1, plain.blocks.size)
        assertTrue(plain.blocks.first() is RichTextBlock)

        val timeline = VisualBlockParser.parseResponse(
            """
            - 2021: Founded — Initial research prototype
            - 2022: Launch — Released first beta
            - 2024: Scale — Reached global users
            """.trimIndent()
        )
        assertEquals(1, timeline.blocks.filterIsInstance<TimelineBlock>().size)

        val map = VisualBlockParser.parseResponse(
            """
            - Nairobi: -1.2921, 36.8219 - East Africa hub
            - London: 51.5072, -0.1276 - European office
            """.trimIndent()
        )
        assertEquals(1, map.blocks.filterIsInstance<MapBlock>().size)
        assertEquals(2, map.blocks.filterIsInstance<MapBlock>().first().markers.size)

        val cmp = VisualBlockParser.parseResponse(
            """{"type":"comparison","title":"Plans","items":[{"title":"Free","attributes":{"Price":"$0"}},{"title":"Pro","badge":"Best","attributes":{"Price":"$20"}}]}"""
        )
        assertEquals(1, cmp.blocks.filterIsInstance<ComparisonCardBlock>().size)
    }

    @Test
    fun `13 large 100-row table parses cleanly and restores identically from history`() {
        val sb = StringBuilder("| Item | Value |\n| --- | --- |\n")
        for (i in 1..100) sb.append("| Item $i | ${i * 10} |\n")
        val raw = sb.toString()

        val first = VisualBlockParser.parseResponse(raw)
        val restored = VisualBlockParser.parseResponse(raw)
        val chart = first.blocks.filterIsInstance<ChartBlock>().single()
        assertEquals(100, chart.labels.size)
        assertEquals(first.blocks.size, restored.blocks.size)
        assertEquals(raw.trim(), first.plainTextForCopy.trim())
    }

    @Test
    fun `14 compose renders chart with working table toggle and preserves response_text tag`() {
        val md = """
            | Month | Users |
            | --- | --- |
            | Jan | 100 |
            | Feb | 150 |
            | Mar | 210 |
        """.trimIndent()

        var longClickCalled = false
        composeRule.setContent {
            AciTheme {
                VisualResponseView(
                    content = md,
                    retrievedImages = emptyList(),
                    sources = emptyList(),
                    onLongClickCopy = { longClickCalled = true }
                )
            }
        }

        composeRule.onNodeWithTag("response_text").assertIsDisplayed()
        composeRule.onNodeWithTag("chart_toggle_table_chart_0").assertIsDisplayed()
        composeRule.onNodeWithTag("chart_toggle_table_chart_0").performClick()
        composeRule.onNodeWithText("Users").assertIsDisplayed()
        assertNotNull(longClickCalled)
    }

    @Test
    fun `15 compose renders non-numeric table and unsupported fallback safely`() {
        val mixed = """
            ```aci-visual
            {"type":"unknown_xyz","title":"Legacy Block","content":"Readable fallback payload"}
            ```
            
            | Role | Responsibility |
            | --- | --- |
            | Lead | Architecture |
            | QA | Verification |
        """.trimIndent()

        composeRule.setContent {
            AciTheme {
                VisualResponseView(
                    content = mixed,
                    retrievedImages = emptyList(),
                    sources = emptyList(),
                    onLongClickCopy = {}
                )
            }
        }

        composeRule.onNodeWithText("Readable fallback payload").assertIsDisplayed()
        composeRule.onNodeWithText("Architecture").assertIsDisplayed()
    }
}
