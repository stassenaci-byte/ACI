package com.example

import com.example.core.media.formatYouTubeCaptionVtt
import org.junit.Assert.assertTrue
import org.junit.Test

class YouTubeCaptionFormatterTest {
    @Test
    fun addsMetadataWithoutBreakingWebVttHeaderOrCueTiming() {
        val result = formatYouTubeCaptionVtt(
            title = "Research film",
            author = "ACI channel",
            watchUrl = "https://www.youtube.com/watch?v=abcdefghijk",
            language = "en",
            transcript = "WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:00:01.000 --> 00:00:03.000\nCaption evidence."
        )

        assertTrue(result.startsWith("WEBVTT\n\nNOTE ACI source metadata"))
        assertTrue(result.contains("00:00:01.000 --> 00:00:03.000"))
        assertTrue(result.contains("Caption evidence."))
        assertTrue(!result.contains("X-TIMESTAMP-MAP"))
        assertTrue(result.contains("Title: Research film"))
        assertTrue(result.contains("Rights: captions do not grant rights to reuse the source video footage."))
    }
}
