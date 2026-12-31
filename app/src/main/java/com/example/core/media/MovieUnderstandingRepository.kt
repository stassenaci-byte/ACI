package com.example.core.media

import android.net.Uri
import com.example.core.network.AciBackendApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

data class MovieUnderstandingResult(
    val title: String,
    val durationMs: Long,
    val sampledFrameCount: Int,
    val reportJson: String
)

/**
 * Coordinates local frame decoding, bounded server-side vision analysis and
 * evidence fusion. Audio is currently absent, so the returned outline explicitly
 * carries the backend's audio-coverage limitations.
 */
class MovieUnderstandingRepository(
    private val api: AciBackendApi,
    private val sampler: MovieFrameSampler
) {
    suspend fun analyse(uri: Uri, title: String = "Untitled movie"): MovieUnderstandingResult {
        val batch = sampler.sample(uri)
        val frames = JSONArray()
        batch.frames.forEach { frame ->
            frames.put(
                JSONObject()
                    .put("timestamp_ms", frame.timestampMs)
                    .put("image_base64", frame.imageBase64)
                    .put("mime_type", frame.mimeType)
            )
        }
        val mediaType = "application/json; charset=utf-8".toMediaType()
        val frameRequest = JSONObject()
            .put("duration_ms", batch.durationMs)
            .put("frames", frames)
            .toString()
            .toRequestBody(mediaType)
        val visionResponse = api.analyzeMovieFrames(frameRequest)
        val visionJson = visionResponse.body()?.string()
            ?: throw IllegalStateException(visionResponse.errorBody()?.string() ?: "Movie frame vision analysis returned no response.")
        if (!visionResponse.isSuccessful) {
            throw IllegalStateException("Movie frame vision analysis failed: $visionJson")
        }
        val observations = JSONObject(visionJson).optJSONArray("frames")
            ?: throw IllegalStateException("Movie frame analysis returned no frame observations.")
        val reportRequest = JSONObject()
            .put("title", title)
            .put("duration_ms", batch.durationMs)
            .put("frames", observations)
            .put("audio", JSONArray())
            .toString()
            .toRequestBody(mediaType)
        val reportResponse = api.understandMovie(reportRequest)
        val reportJson = reportResponse.body()?.string()
            ?: throw IllegalStateException(reportResponse.errorBody()?.string() ?: "Movie understanding returned no report.")
        if (!reportResponse.isSuccessful) {
            throw IllegalStateException("Movie understanding failed: $reportJson")
        }
        return MovieUnderstandingResult(title, batch.durationMs, batch.frames.size, reportJson)
    }
}
