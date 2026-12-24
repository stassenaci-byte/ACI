package com.example.core.audio

import android.content.Context
import android.os.Handler
import android.os.Looper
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
 * Dispatches UtteranceProgressListener callbacks onto the main thread and guards against
 * stale utterance callbacks overwriting a newer utterance's state.
 */
class AciTtsPlayer(context: Context) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var isReady = false
    private var pendingText: String? = null
    private var pendingTagId: String? = null
    var isSpeaking: Boolean by mutableStateOf(false)
        private set
    var activeUtteranceId: String? by mutableStateOf(null)
        private set

    init {
        runCatching {
            tts = TextToSpeech(appContext) { status ->
                mainHandler.post {
                    if (status == TextToSpeech.SUCCESS) {
                        tts?.language = Locale.getDefault()
                        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                            override fun onStart(utteranceId: String?) {
                                mainHandler.post {
                                    isSpeaking = true
                                    activeUtteranceId = utteranceId
                                }
                            }

                            override fun onDone(utteranceId: String?) {
                                mainHandler.post {
                                    if (activeUtteranceId == null || activeUtteranceId == utteranceId) {
                                        isSpeaking = false
                                        activeUtteranceId = null
                                    }
                                }
                            }

                            @Deprecated("Deprecated in Java")
                            override fun onError(utteranceId: String?) {
                                mainHandler.post {
                                    if (activeUtteranceId == null || activeUtteranceId == utteranceId) {
                                        isSpeaking = false
                                        activeUtteranceId = null
                                    }
                                }
                            }
                        })
                        isReady = true
                        val queuedText = pendingText
                        val queuedTag = pendingTagId
                        pendingText = null
                        pendingTagId = null
                        if (queuedText != null) {
                            speak(queuedText, queuedTag ?: UUID.randomUUID().toString())
                        }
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
            pendingTagId = tagId
            return
        }
        val engine = tts ?: return
        activeUtteranceId = tagId
        isSpeaking = true
        engine.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, tagId)
    }

    fun stop() {
        pendingText = null
        pendingTagId = null
        runCatching { tts?.stop() }
        isSpeaking = false
        activeUtteranceId = null
    }

    fun shutdown() {
        stop()
        mainHandler.removeCallbacksAndMessages(null)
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
