package com.example

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import com.example.core.media.MovieUnderstandingResult
import com.example.ui.components.MovieReportCard
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MovieReportCardTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun rendersSceneTimelineCharactersAndCoverage() {
        val report = MovieUnderstandingResult(
            title = "Sample film",
            durationMs = 5_000L,
            sampledFrameCount = 2,
            reportJson = """
                {
                  "asset_type": "aci_movie_understanding_report",
                  "title": "Sample film",
                  "coverage": {
                    "sampled_frames": 2,
                    "scene_count": 1,
                    "sampled_span_percent": 80
                  },
                  "outline": {
                    "synopsis": "A concise evidence-grounded sample outline."
                  },
                  "scenes": [{
                    "scene_number": 1,
                    "start_ms": 0,
                    "end_ms": 5000,
                    "visual_summary": "A character enters a bright room.",
                    "setting": "Interior, daytime",
                    "actions": ["Enters the room"],
                    "characters": ["Lead"],
                    "dialogue": ["Hello there."]
                  }],
                  "characters": [{
                    "name": "Lead",
                    "appearances": 1
                  }],
                  "searchable_moments": [{
                    "timestamp_ms": 1000,
                    "description": "The lead enters the room."
                  }],
                  "themes_and_interpretations": ["Identity and belonging."],
                  "limitations": ["Visual sampling only."]
                }
            """.trimIndent()
        )

        composeRule.setContent {
            MaterialTheme {
                MovieReportCard(report = report)
            }
        }

        composeRule.onNodeWithText("Sample film").assertIsDisplayed()
        composeRule.onNodeWithText("A concise evidence-grounded sample outline.").assertIsDisplayed()
        composeRule.onNodeWithText("Scene 1 · 00:00:00–00:00:05").assertIsDisplayed()
        composeRule.onNodeWithText("A character enters a bright room.").assertIsDisplayed()
        composeRule.onNodeWithText("Observed characters").assertIsDisplayed()
        composeRule.onNodeWithText("Searchable moments").assertIsDisplayed()
        composeRule.onNodeWithText("Themes & interpretation").assertIsDisplayed()
        composeRule.onNodeWithText("• Identity and belonging.").assertIsDisplayed()
    }
}
