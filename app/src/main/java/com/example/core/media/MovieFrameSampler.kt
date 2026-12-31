package com.example.core.media

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

data class MovieFrameSample(
    val timestampMs: Long,
    val imageBase64: String,
    val mimeType: String = "image/jpeg"
)

data class MovieFrameBatch(
    val durationMs: Long,
    val frames: List<MovieFrameSample>
)

/**
 * Extracts a small, evenly distributed visual sample from a user-selected movie.
 * It does not upload or retain the source video. Each decoded bitmap is scaled,
 * compressed and released before the next frame is processed.
 */
class MovieFrameSampler(private val context: Context) {
    suspend fun sample(
        uri: Uri,
        maxFrames: Int = 24,
        maxDimension: Int = 512,
        jpegQuality: Int = 68
    ): MovieFrameBatch = withContext(Dispatchers.IO) {
        require(maxFrames in 2..24) { "Movie sampling is limited to 2–24 frames per batch." }
        require(maxDimension in 128..1024) { "Frame dimension must be between 128 and 1024 pixels." }
        require(jpegQuality in 40..90) { "JPEG quality must be between 40 and 90." }

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(context, uri)
            val durationMs = retriever.extractMetadata(
                MediaMetadataRetriever.METADATA_KEY_DURATION
            )?.toLongOrNull() ?: throw IllegalArgumentException("Unable to read movie duration.")
            require(durationMs > 0L) { "The selected movie has no readable duration." }

            val samples = ArrayList<MovieFrameSample>(maxFrames)
            val seenTimestamps = HashSet<Long>()
            for (index in 0 until maxFrames) {
                val timestampMs = if (index == maxFrames - 1) durationMs - 1L
                    else ((durationMs - 1L).coerceAtLeast(0L) * index / (maxFrames - 1)).coerceAtLeast(0L)
                if (!seenTimestamps.add(timestampMs)) continue
                val bitmap = retriever.getFrameAtTime(
                    timestampMs * 1_000L,
                    MediaMetadataRetriever.OPTION_CLOSEST_SYNC
                ) ?: continue
                try {
                    val scale = minOf(1.0, maxDimension.toDouble() / max(bitmap.width, bitmap.height).toDouble())
                    val width = max(1, (bitmap.width * scale).roundToInt())
                    val height = max(1, (bitmap.height * scale).roundToInt())
                    val scaled = if (width == bitmap.width && height == bitmap.height) bitmap
                        else Bitmap.createScaledBitmap(bitmap, width, height, true)
                    try {
                        val output = ByteArrayOutputStream()
                        if (!scaled.compress(Bitmap.CompressFormat.JPEG, jpegQuality, output)) {
                            throw IllegalStateException("Could not encode a sampled movie frame.")
                        }
                        samples += MovieFrameSample(
                            timestampMs = timestampMs,
                            imageBase64 = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
                        )
                    } finally {
                        if (scaled !== bitmap) scaled.recycle()
                    }
                } finally {
                    bitmap.recycle()
                }
            }
            require(samples.size >= 2) { "The movie decoder returned fewer than two usable frames." }
            MovieFrameBatch(durationMs, samples)
        } finally {
            retriever.release()
        }
    }
}
