package com.example.core.audio

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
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
data class AciVoiceOption(val name: String, val localeLabel: String, val quality: Int, val requiresNetwork: Boolean)
data class AciSpeechRange(val startChar: Int, val endChar: Int, val audioFrame: Int)

class AciTtsPlayer(context: Context) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val preferences = appContext.getSharedPreferences("aci_voice_preferences", Context.MODE_PRIVATE)
    private var tts: TextToSpeech? = null
    private var isReady = false
    private var pendingText: String? = null
    private var pendingTagId: String? = null
    var isSpeaking: Boolean by mutableStateOf(false)
        private set
    var activeUtteranceId: String? by mutableStateOf(null)
        private set
    var availableVoices: List<AciVoiceOption> by mutableStateOf(emptyList())
        private set
    var selectedVoiceName: String? by mutableStateOf(null)
        private set
    var speechRate: Float by mutableStateOf(1.0f)
        private set
    var pitch: Float by mutableStateOf(1.0f)
        private set
    var speechRanges: List<AciSpeechRange> by mutableStateOf(emptyList())
        private set

    init {
        runCatching {
            tts = TextToSpeech(appContext) { status ->
                mainHandler.post {
                    if (status == TextToSpeech.SUCCESS) {
                        tts?.language = Locale.getDefault()
                        refreshVoices()
                        applySpeechRate(preferences.getFloat("speech_rate", 1.0f))
                        applyPitch(preferences.getFloat("pitch", 1.0f))
                        preferences.getString("voice_name", null)?.let(::selectVoice)
                        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                            override fun onStart(utteranceId: String?) {
                                mainHandler.post {
                                    isSpeaking = true
                                    activeUtteranceId = utteranceId
                                }
                            }

                            override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) {
                                mainHandler.post {
                                    if (activeUtteranceId == null || activeUtteranceId == utteranceId) {
                                        speechRanges = speechRanges + AciSpeechRange(start, end, frame)
                                    }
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

    fun refreshVoices() {
        val engine = tts ?: return
        availableVoices = runCatching {
            engine.voices.orEmpty().map { voice ->
                AciVoiceOption(voice.name, voice.locale.toLanguageTag(), voice.quality, voice.isNetworkConnectionRequired)
            }.sortedWith(compareBy<AciVoiceOption> { it.requiresNetwork }.thenByDescending { it.quality }.thenBy { it.localeLabel })
        }.getOrDefault(emptyList())
    }

    fun selectVoice(name: String): Boolean {
        val voice: Voice = tts?.voices?.firstOrNull { it.name == name } ?: return false
        val result = tts?.setVoice(voice) == TextToSpeech.SUCCESS
        if (result) {
            selectedVoiceName = name
            preferences.edit().putString("voice_name", name).apply()
        }
        return result
    }

    fun applySpeechRate(value: Float) {
        speechRate = value.coerceIn(0.75f, 1.25f)
        tts?.applySpeechRate(speechRate)
        preferences.edit().putFloat("speech_rate", speechRate).apply()
    }

    fun applyPitch(value: Float) {
        pitch = value.coerceIn(0.85f, 1.15f)
        tts?.applyPitch(pitch)
        preferences.edit().putFloat("pitch", pitch).apply()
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
        speechRanges = emptyList()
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
