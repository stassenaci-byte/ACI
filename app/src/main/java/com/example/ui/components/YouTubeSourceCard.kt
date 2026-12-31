package com.example.ui.components

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
fun YouTubeSourceCard(
    resultText: String?,
    onResolve: (String, String) -> Unit,
    isLoading: Boolean = false,
    modifier: Modifier = Modifier
) {
    var url by remember { mutableStateOf("") }
    var language by remember { mutableStateOf("en") }
    AciCard(modifier = modifier.testTag("youtube_caption_import_card")) {
        Text("YouTube Research Import", style = MaterialTheme.typography.titleMedium)
        Text(
            "Resolve public video metadata and captions without a YouTube API key. Captions are saved locally for research and script development; footage reuse still requires rights or permission.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = url,
            onValueChange = { url = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("YouTube video URL") },
            singleLine = true
        )
        OutlinedTextField(value = language, onValueChange = { language = it.take(8) }, label = { Text("Caption language (en, es, fr…)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        Button(onClick = { onResolve(url, language) }, enabled = url.isNotBlank() && !isLoading) {
            androidx.compose.material3.Icon(Icons.Outlined.PlayCircle, contentDescription = null)
            Text(if (isLoading) "Resolving captions…" else "Import video captions")
        }
        if (!resultText.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(resultText, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
