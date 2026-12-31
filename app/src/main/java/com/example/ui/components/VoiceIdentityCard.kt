package com.example.ui.components

import android.media.MediaPlayer
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.example.core.audio.rememberAciTtsPlayer
import com.example.core.audio.AciVoiceRecorder
import com.example.core.audio.VoiceSampleInfo
import com.example.core.audio.VoiceVaultRepository

@Composable
fun VoiceIdentityCard(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val repository = remember(context) { VoiceVaultRepository(context) }
    val recorder = remember(context) { AciVoiceRecorder(context) }
    val tts = rememberAciTtsPlayer()
    var samples by remember { mutableStateOf(emptyList<VoiceSampleInfo>()) }
    var isRecording by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("Your recordings stay encrypted on this device.") }
    var player by remember { mutableStateOf<MediaPlayer?>(null) }
    var previewFile by remember { mutableStateOf<java.io.File?>(null) }
    var previewSampleId by remember { mutableStateOf<String?>(null) }
    val latestPlayer by rememberUpdatedState(player)
    val latestPreviewFile by rememberUpdatedState(previewFile)
    LaunchedEffect(repository) { samples = runCatching { repository.listSamples() }.getOrDefault(emptyList()) }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            runCatching { recorder.start(); isRecording = true; status = "Recording your voice. Tap Stop when finished." }
                .onFailure { status = it.message ?: "Could not start recording." }
        } else status = "Microphone permission was not granted. No audio was recorded."
    }
    DisposableEffect(recorder) {
        onDispose {
            runCatching { latestPlayer?.release() }
            latestPreviewFile?.delete()
            recorder.release()
        }
    }
    AciCard(modifier = modifier) {
        Text("Your Voice Library", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground)
        Spacer(Modifier.height(4.dp))
        Text(
            "Record real narration in your own voice for ACI productions. Recording starts only when you tap Record; samples are encrypted with Android Keystore and remain on this phone. This is voice recording, not voice cloning.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (isRecording) {
                Button(onClick = {
                    val file = recorder.stop()
                    isRecording = false
                    if (file != null) {
                        runCatching {
                            repository.saveRecording(file)
                            samples = repository.listSamples()
                            status = "Voice sample encrypted and saved on this device."
                        }.onFailure { file.delete(); status = it.message ?: "Could not save voice sample." }
                    } else status = "Recording was too short or could not be finalized."
                }) {
                    Icon(Icons.Outlined.Stop, null, Modifier.size(18.dp))
                    Text("Stop & Save")
                }
            } else {
                Button(onClick = { permissionLauncher.launch(android.Manifest.permission.RECORD_AUDIO) }) {
                    Icon(Icons.Outlined.Mic, null, Modifier.size(18.dp))
                    Text("Record my voice")
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Installed speech voices", style = MaterialTheme.typography.titleSmall)
        Text("Choose from voices already installed on Android. Local voices are listed before network-dependent voices.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (tts.availableVoices.isEmpty()) {
            Text("Loading available device voices…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            tts.availableVoices.take(8).forEach { voice ->
                OutlinedButton(onClick = {
                    if (tts.selectVoice(voice.name)) {
                        tts.speak("This is a preview of the selected ACI narration voice.")
                        status = "Selected ${voice.localeLabel} device voice."
                    } else status = "This voice could not be selected."
                }, modifier = Modifier.fillMaxWidth()) {
                    Text("${voice.localeLabel} · ${if (voice.requiresNetwork) "Network" else "On-device"} · ${voice.name.take(28)}")
                }
            }
        }
        Text("Narration speed: ${"%.2f".format(tts.speechRate)}×", style = MaterialTheme.typography.labelMedium)
        Slider(value = tts.speechRate, onValueChange = tts::applySpeechRate, valueRange = 0.75f..1.25f)
        Text("Voice pitch: ${"%.2f".format(tts.pitch)}", style = MaterialTheme.typography.labelMedium)
        Slider(value = tts.pitch, onValueChange = tts::applyPitch, valueRange = 0.85f..1.15f)
        Text("${samples.size} encrypted sample(s)", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        samples.forEach { sample ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Voice sample", style = MaterialTheme.typography.bodyMedium)
                    Text("${sample.sizeBytes / 1024} KB", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                IconButton(onClick = {
                    runCatching {
                        runCatching { player?.stop() }
                        runCatching { player?.release() }
                        previewFile?.delete()
                        player = null
                        previewFile = null
                        previewSampleId = null
                        val file = repository.decryptForPlayback(sample.id)
                        try {
                            val media = MediaPlayer.create(context, Uri.fromFile(file))
                                ?: throw IllegalStateException("Android could not open the decrypted voice sample.")
                            previewFile = file
                            previewSampleId = sample.id
                            player = media
                            media.setOnCompletionListener {
                                runCatching { it.release() }
                                file.delete()
                                if (previewSampleId == sample.id) {
                                    player = null
                                    previewFile = null
                                    previewSampleId = null
                                }
                            }
                            media.start()
                            status = "Playing your original recording."
                        } catch (error: Throwable) {
                            runCatching { player?.release() }
                            player = null
                            file.delete()
                            previewFile = null
                            previewSampleId = null
                            throw error
                        }
                    }.onFailure { status = it.message ?: "Unable to play sample." }
                }) { Icon(Icons.Outlined.PlayArrow, "Play voice sample") }
                IconButton(onClick = {
                    runCatching {
                        if (previewSampleId == sample.id) {
                            runCatching { player?.stop() }
                            runCatching { player?.release() }
                            player = null
                            previewFile?.delete()
                            previewFile = null
                            previewSampleId = null
                        }
                        repository.deleteSample(sample.id)
                        samples = repository.listSamples()
                        status = "Voice sample deleted."
                    }.onFailure { status = it.message ?: "Could not delete voice sample." }
                }) { Icon(Icons.Outlined.Delete, "Delete voice sample") }
            }
        }
    }
}
