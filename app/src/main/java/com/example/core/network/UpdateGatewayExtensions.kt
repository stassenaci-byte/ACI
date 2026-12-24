package com.example.core.network

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

suspend fun BackendGateway.checkForAppUpdate(
    rawUrl: String,
    timeoutSeconds: Int,
    currentVersionCode: Int
): Result<UpdateCheckResponse> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(15))
            .checkLatestUpdate(currentVersionCode)
        val body = response.body()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Result.failure(error)
    }
}

data class DownloadedApkResult(
    val file: File,
    val bytesWritten: Long,
    val headerSha256: String?
)

/**
 * Streams the official signed APK through the authenticated Cloudflare Worker into a
 * `.tmp` file in app-private storage, enforcing cooperative cancellation and cleaning up
 * partial files on any failure or interruption.
 */
suspend fun BackendGateway.downloadAppUpdateApk(
    rawUrl: String,
    timeoutSeconds: Int,
    tagName: String,
    expectedSizeBytes: Long,
    destinationFile: File,
    onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit
): Result<DownloadedApkResult> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()

    val parent = destinationFile.parentFile
        ?: return@withContext Result.failure(IllegalArgumentException("Invalid APK destination path."))
    if (!parent.exists() && !parent.mkdirs()) {
        return@withContext Result.failure(IOException("Unable to create app-private update directory."))
    }

    val tempFile = File(parent, "${destinationFile.name}.tmp")
    if (tempFile.exists()) tempFile.delete()

    try {
        // Large APK downloads get at least 180 seconds read timeout.
        val api = createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(180))
        val response = api.downloadUpdateApk(tagName)
        if (!response.isSuccessful) {
            return@withContext Result.failure(handleProtectedFailure(response))
        }
        val body = response.body()
            ?: return@withContext Result.failure(IOException("Empty APK response body from update server."))

        val headerSha = response.headers()["X-ACI-APK-SHA256"]?.trim()?.lowercase()
        val headerLength = response.headers()["Content-Length"]?.toLongOrNull() ?: body.contentLength()
        val totalBytes = when {
            expectedSizeBytes > 0L -> expectedSizeBytes
            headerLength > 0L -> headerLength
            else -> -1L
        }

        var downloaded = 0L
        var lastReportedPercent = -1
        body.byteStream().use { input ->
            FileOutputStream(tempFile).use { output ->
                val buffer = ByteArray(32 * 1024)
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val read = input.read(buffer)
                    if (read == -1) break
                    output.write(buffer, 0, read)
                    downloaded += read
                    if (totalBytes > 0L) {
                        val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                        if (pct != lastReportedPercent || downloaded == totalBytes) {
                            lastReportedPercent = pct
                            onProgress(downloaded, totalBytes)
                        }
                    } else {
                        onProgress(downloaded, -1L)
                    }
                }
                output.flush()
            }
        }

        if (downloaded <= 0L) {
            tempFile.delete()
            return@withContext Result.failure(IOException("Downloaded APK is empty."))
        }
        if (expectedSizeBytes > 0L && downloaded != expectedSizeBytes) {
            tempFile.delete()
            return@withContext Result.failure(
                IOException("Download interrupted: received $downloaded of $expectedSizeBytes bytes.")
            )
        }

        if (destinationFile.exists() && !destinationFile.delete()) {
            tempFile.delete()
            return@withContext Result.failure(IOException("Could not replace previous downloaded APK file."))
        }
        if (!tempFile.renameTo(destinationFile)) {
            tempFile.copyTo(destinationFile, overwrite = true)
            tempFile.delete()
        }

        Result.success(
            DownloadedApkResult(
                file = destinationFile,
                bytesWritten = downloaded,
                headerSha256 = headerSha
            )
        )
    } catch (cancelled: CancellationException) {
        tempFile.delete()
        throw cancelled
    } catch (error: Exception) {
        tempFile.delete()
        Result.failure(error)
    }
}
