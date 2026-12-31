package com.example.ui.components

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun LongFormVideoCard(
    status: String?,
    onBuildTimeline: (String, String, Int) -> Unit,
    modifier: Modifier = Modifier
) {
    var title by remember { mutableStateOf("Long-form Trading Education") }
    var script by remember { mutableStateOf("") }
    var duration by remember { mutableFloatStateOf(90f) }
    AciCard(modifier = modifier) {
        Text("Long-form Film & Video Studio", style = MaterialTheme.typography.titleMedium)
        Text(
            "Build 90-minute to 6-hour editorial timelines with scene blocks, narration coverage, subtitle drafts and continuity checks. Choose recorded-user-voice mode for your narration plan; final audio binding still requires the render stage. ACI will not slow speech to fill runtime.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Production title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            value = script, onValueChange = { script = it }, label = { Text("Full narration script") },
            minLines = 4, maxLines = 8, modifier = Modifier.fillMaxWidth()
        )
        Text("Target length: ${duration.toInt()} minutes", style = MaterialTheme.typography.labelMedium)
        Slider(value = duration, onValueChange = { duration = it }, valueRange = 90f..360f, steps = 8)
        Button(onClick = { onBuildTimeline(title, script, duration.toInt()) }, enabled = title.isNotBlank() && script.isNotBlank()) {
            androidx.compose.material3.Icon(Icons.Outlined.Movie, contentDescription = null)
            Text("Build long-form edit timeline")
        }
        if (!status.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
