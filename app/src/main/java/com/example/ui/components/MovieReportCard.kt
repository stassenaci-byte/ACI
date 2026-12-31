package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.core.media.MovieUnderstandingResult
import org.json.JSONArray
import org.json.JSONObject

@Composable
fun MovieReportCard(
    report: MovieUnderstandingResult,
    modifier: Modifier = Modifier
) {
    val parsed = remember(report.reportJson) {
        runCatching { JSONObject(report.reportJson) }.getOrNull()
    }
    val outline = parsed?.optJSONObject("outline")
    val coverage = parsed?.optJSONObject("coverage")
    val scenes = parsed?.optJSONArray("scenes")
    val characters = parsed?.optJSONArray("characters")
    val moments = parsed?.optJSONArray("searchable_moments")
    val themes = parsed?.optJSONArray("themes_and_interpretations")
    val limitations = parsed?.optJSONArray("limitations")

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            text = parsed?.optString("title")?.takeIf { it.isNotBlank() } ?: report.title,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground
        )
        Text(
            text = "${coverage?.optInt("sampled_frames", report.sampledFrameCount) ?: report.sampledFrameCount} frames · ${coverage?.optInt("scene_count", scenes?.length() ?: 0) ?: (scenes?.length() ?: 0)} scenes · ${coverage?.optInt("sampled_span_percent", 0) ?: 0}% of movie timeline sampled · visual-only",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        outline?.optString("synopsis")?.takeIf { it.isNotBlank() }?.let { synopsis ->
            Text("Evidence-grounded outline", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            Text(synopsis, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
        }
        val storyArc = listOf(
            "Opening" to outline?.optString("opening").orEmpty(),
            "Development" to outline?.optString("development").orEmpty(),
            "Climax candidate" to outline?.optString("climax_candidate").orEmpty(),
            "Resolution candidate" to outline?.optString("resolution_candidate").orEmpty()
        ).filter { it.second.isNotBlank() }
        if (storyArc.isNotEmpty()) {
            Text("Story arc", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            storyArc.forEach { (label, detail) ->
                Text("$label: $detail", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface)
            }
        }
        if (scenes != null && scenes.length() > 0) {
            Text("Scene timeline", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            for (index in 0 until scenes.length()) {
                val scene = scenes.optJSONObject(index) ?: continue
                val start = formatMovieTime(scene.optLong("start_ms"))
                val end = formatMovieTime(scene.optLong("end_ms"))
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Text(
                        "Scene ${scene.optInt("scene_number", index + 1)} · $start–$end",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        scene.optString("visual_summary", "No visual summary supplied."),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    val setting = scene.optString("setting").takeIf { it.isNotBlank() }
                    if (setting != null) Text("Setting: $setting", style = MaterialTheme.typography.bodySmall)
                    val actions = scene.optJSONArray("actions").toTextList()
                    if (actions.isNotEmpty()) Text("Actions: ${actions.joinToString("; ")}", style = MaterialTheme.typography.bodySmall)
                    val names = scene.optJSONArray("characters").toTextList()
                    if (names.isNotEmpty()) Text("Characters: ${names.joinToString(", ")}", style = MaterialTheme.typography.bodySmall)
                    val dialogue = scene.optJSONArray("dialogue").toTextList()
                    if (dialogue.isNotEmpty()) Text("Dialogue: ${dialogue.joinToString(" · ")}", style = MaterialTheme.typography.bodySmall)
                    val audioEvents = scene.optJSONArray("audio_events")
                    if (audioEvents != null && audioEvents.length() > 0) {
                        val eventLabels = buildList {
                            for (eventIndex in 0 until audioEvents.length()) {
                                val event = audioEvents.optJSONObject(eventIndex) ?: continue
                                val kind = event.optString("kind").takeIf { it.isNotBlank() }
                                val detail = event.optString("text").takeIf { it.isNotBlank() } ?: continue
                                add(if (kind == null) detail else "$kind: $detail")
                            }
                        }
                        if (eventLabels.isNotEmpty()) Text("Audio: ${eventLabels.joinToString(" · ")}", style = MaterialTheme.typography.bodySmall)
                    }
                    val evidenceFrames = scene.optJSONArray("evidence_frame_timestamps_ms")
                    if (evidenceFrames != null && evidenceFrames.length() > 0) {
                        val evidenceTimes = buildList {
                            for (frameIndex in 0 until evidenceFrames.length()) add(formatMovieTime(evidenceFrames.optLong(frameIndex)))
                        }
                        Text("Evidence frames: ${evidenceTimes.joinToString(", ")}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    val confidence = scene.optDouble("confidence", Double.NaN)
                    if (confidence.isFinite()) Text("Confidence: ${(confidence * 100).toInt().coerceIn(0, 100)}%", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        if (characters != null && characters.length() > 0) {
            Text("Observed characters", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            for (index in 0 until characters.length()) {
                val character = characters.optJSONObject(index) ?: continue
                Text(
                    "${character.optString("name")} · ${character.optInt("appearances")} scene(s)",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
        if (moments != null && moments.length() > 0) {
            Text("Searchable moments", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            for (index in 0 until minOf(moments.length(), 8)) {
                val moment = moments.optJSONObject(index) ?: continue
                Text(
                    "${formatMovieTime(moment.optLong("timestamp_ms"))} · ${moment.optString("description")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
        if (themes != null && themes.length() > 0) {
            Text("Themes & interpretation", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            themes.toTextList().forEach { theme ->
                Text("• $theme", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface)
            }
        }
        if (limitations != null && limitations.length() > 0) {
            Text("Analysis limits", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            limitations.toTextList().forEach { limit ->
                Text("• $limit", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (parsed == null) {
            Spacer(Modifier.height(4.dp))
            Text(report.reportJson.take(6000), style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun JSONArray?.toTextList(): List<String> {
    if (this == null) return emptyList()
    return buildList {
        for (index in 0 until length()) {
            val value = optString(index).trim()
            if (value.isNotEmpty() && value != "null") add(value)
        }
    }
}

private fun formatMovieTime(milliseconds: Long): String {
    val totalSeconds = (milliseconds.coerceAtLeast(0) / 1000)
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return "%02d:%02d:%02d".format(hours, minutes, seconds)
}
