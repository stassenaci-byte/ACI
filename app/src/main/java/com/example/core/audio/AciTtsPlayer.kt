package com.example.core.audio

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.util.Locale
import java.util.UUID

/**
 * Zero-cost, zero-permission on-device TextToSpeech reader for ACI replies and creations.
 */
class AciTtsPlayer(context: Context) {
    private val appContext = context.applicationContext
    private var tts: TextToSpeech? = null
    private var isReady = false
    private var pendingText: String? = null
    var isSpeaking: Boolean by mutableStateOf(false)
        private set
    var activeUtteranceId: String? by mutableStateOf(null)
        private set

    init {
        runCatching {
            tts = TextToSpeech(appContext) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    tts?.language = Locale.getDefault()
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            isSpeaking = true
                            activeUtteranceId = utteranceId
                        }

                        override fun onDone(utteranceId: String?) {
                            isSpeaking = false
                            activeUtteranceId = null
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            isSpeaking = false
                            activeUtteranceId = null
                        }
                    })
                    isReady = true
                    pendingText?.let {
                        pendingText = null
                        speak(it)
                    }
                }
            }
        }
    }

    fun speak(text: String, tagId: String = UUID.randomUUID().toString()) {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return
        if (!isReady) {
            pendingText = cleaned
            return
        }
        val engine = tts ?: return
        activeUtteranceId = tagId
        isSpeaking = true
        engine.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, tagId)
    }

    fun stop() {
        pendingText = null
        runCatching { tts?.stop() }
        isSpeaking = false
        activeUtteranceId = null
    }

    fun shutdown() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
        isReady = false
    }
}

@Composable
fun rememberAciTtsPlayer(): AciTtsPlayer {
    val context = LocalContext.current
    val player = remember(context) { AciTtsPlayer(context) }
    DisposableEffect(player) {
        onDispose { player.shutdown() }
    }
    return player
}
