package com.example.core.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.os.Build
import com.example.core.model.ImageCropPreset
import com.example.core.model.LocalImageOutputFormat
import com.example.core.model.LocalImageProcessOptions
import com.example.core.model.LocalImageProcessResult
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Zero-cost on-device image processor using Android built-in Bitmap/Matrix APIs.
 * Always preserves the original byte array / source file and writes derived outputs separately.
 */
object LocalImageProcessor {

    fun processBytes(
        originalBytes: ByteArray,
        options: LocalImageProcessOptions,
        outputDirectory: File,
        baseName: String = "aci_processed"
    ): Result<LocalImageProcessResult> = runCatching {
        require(originalBytes.isNotEmpty()) { "Input image bytes are empty." }

        val decoded = BitmapFactory.decodeByteArray(originalBytes, 0, originalBytes.size)
            ?: error("Could not decode image bytes.")

        val origW = decoded.width
        val origH = decoded.height
        val origSize = originalBytes.size.toLong()

        var working: Bitmap = decoded
        try {
            // 1. Center crop if preset requested
            val targetRatio = options.cropPreset.aspectRatio
            if (targetRatio != null && options.cropPreset != ImageCropPreset.NONE) {
                val cropped = cropToAspectRatio(working, targetRatio)
                if (cropped !== working) {
                    if (working !== decoded) working.recycle()
                    working = cropped
                }
            }

            // 2. Rotate / horizontal flip via Matrix
            val normRotation = ((options.rotationDegrees % 360) + 360) % 360
            if (normRotation != 0 || options.flipHorizontal) {
                val matrix = Matrix()
                if (options.flipHorizontal) {
                    matrix.postScale(-1f, 1f)
                }
                if (normRotation != 0) {
                    matrix.postRotate(normRotation.toFloat())
                }
                val transformed = Bitmap.createBitmap(
                    working,
                    0,
                    0,
                    working.width,
                    working.height,
                    matrix,
                    true
                )
                if (transformed !== working) {
                    if (working !== decoded) working.recycle()
                    working = transformed
                }
            }

            // 3. Resize down to maxDimensionPx if larger (never upscales)
            val maxDim = options.maxDimensionPx.coerceIn(128, 4096)
            val longest = max(working.width, working.height)
            if (longest > maxDim) {
                val scale = maxDim.toFloat() / longest.toFloat()
                val newW = (working.width * scale).roundToInt().coerceAtLeast(1)
                val newH = (working.height * scale).roundToInt().coerceAtLeast(1)
                val scaled = Bitmap.createScaledBitmap(working, newW, newH, true)
                if (scaled !== working) {
                    if (working !== decoded) working.recycle()
                    working = scaled
                }
            }

            // 4. Compress to selected format
            val compressFormat = when (options.format) {
                LocalImageOutputFormat.JPEG -> Bitmap.CompressFormat.JPEG
                LocalImageOutputFormat.PNG -> Bitmap.CompressFormat.PNG
                LocalImageOutputFormat.WEBP -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        Bitmap.CompressFormat.WEBP_LOSSY
                    } else {
                        @Suppress("DEPRECATION")
                        Bitmap.CompressFormat.WEBP
                    }
                }
            }
            val safeQuality = options.quality.coerceIn(20, 100)
            val outStream = ByteArrayOutputStream()
            val encodedOk = working.compress(compressFormat, safeQuality, outStream)
            check(encodedOk) { "Failed to encode image as ${options.format.label}." }
            val encodedBytes = outStream.toByteArray()

            val derivedDir = File(outputDirectory, "derived_images").apply { mkdirs() }
            val safeName = baseName.replace(Regex("[^A-Za-z0-9_-]"), "_").take(32).ifBlank { "image" }
            val outFile = File(derivedDir, "${safeName}_${System.currentTimeMillis()}.${options.format.extension}")
            FileOutputStream(outFile).use { fos ->
                fos.write(encodedBytes)
            }

            val outW = working.width
            val outH = working.height
            val outSize = encodedBytes.size.toLong()
            val savingsPct = if (origSize > 0L) {
                (((origSize - outSize) * 100.0) / origSize).roundToInt()
            } else {
                0
            }

            LocalImageProcessResult(
                outputPath = outFile.absolutePath,
                format = options.format,
                originalWidth = origW,
                originalHeight = origH,
                originalBytes = origSize,
                outputWidth = outW,
                outputHeight = outH,
                outputBytes = outSize,
                bytesSavedPct = savingsPct,
                originalPreserved = true
            )
        } finally {
            if (working !== decoded && !working.isRecycled) {
                working.recycle()
            }
            if (!decoded.isRecycled) {
                decoded.recycle()
            }
        }
    }

    private fun cropToAspectRatio(source: Bitmap, targetRatio: Float): Bitmap {
        val w = source.width
        val h = source.height
        val currentRatio = w.toFloat() / h.toFloat().coerceAtLeast(1f)
        if (kotlin.math.abs(currentRatio - targetRatio) < 0.01f) return source

        return if (currentRatio > targetRatio) {
            val newW = (h * targetRatio).roundToInt().coerceIn(1, w)
            val x = ((w - newW) / 2).coerceAtLeast(0)
            Bitmap.createBitmap(source, x, 0, newW, h)
        } else {
            val newH = (w / targetRatio).roundToInt().coerceIn(1, h)
            val y = ((h - newH) / 2).coerceAtLeast(0)
            Bitmap.createBitmap(source, 0, y, w, newH)
        }
    }
}
