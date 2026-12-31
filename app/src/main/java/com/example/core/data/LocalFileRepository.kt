package com.example.core.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import com.example.core.model.FileSyncState
import com.example.core.model.StagedFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.zip.DeflaterOutputStream
import java.util.Locale
import java.util.UUID

data class LocalUploadPayload(
    val displayName: String,
    val mimeType: String,
    val bytes: ByteArray
)

class LocalFileRepository(private val context: Context) {

    private val dao = AciDatabase.getInstance(context).stagedFileDao()

    val stagedFilesFlow: Flow<List<StagedFile>> = dao.observeAll().map { entities ->
        entities.map { it.toModel() }
    }

    suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>> = withContext(Dispatchers.IO) {
        if (uris.isEmpty()) return@withContext Result.success(emptyList())
        val entities = mutableListOf<StagedFileEntity>()
        val now = System.currentTimeMillis()
        for (sourceUri in uris) {
            val metadata = queryFileMetadata(sourceUri)
            val stableKey = MessageDigest.getInstance("SHA-256")
                .digest(sourceUri.toString().toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(Locale.US, it) }
            val safeName = metadata.displayName
                .replace(Regex("[/\\\\:*?\"<>|\\r\\n]"), "_")
                .take(120)
                .ifBlank { "stored_file" }
            val archiveDir = File(context.filesDir, "staged_files").apply { mkdirs() }
            val target = File(archiveDir, "${stableKey}_${safeName}")
            val localUri = Uri.fromFile(target).toString()
            val duplicateInBatch = entities.firstOrNull { it.uriString == localUri }
            if (duplicateInBatch != null) continue

            val existing = dao.findByUri(localUri)
            if (!target.exists()) {
                try {
                    val input = context.contentResolver.openInputStream(sourceUri)
                        ?: throw IllegalStateException("Unable to open selected file for private archiving.")
                    input.use { source ->
                        target.outputStream().buffered().use { output ->
                            val buffer = ByteArray(64 * 1024)
                            var total = 0L
                            while (true) {
                                val count = source.read(buffer)
                                if (count < 0) break
                                total += count
                                if (total > MAX_LOCAL_ARCHIVE_BYTES) {
                                    throw IllegalArgumentException(
                                        "File exceeds the ACI local archive limit of ${formatBytes(MAX_LOCAL_ARCHIVE_BYTES)}."
                                    )
                                }
                                output.write(buffer, 0, count)
                            }
                        }
                    }
                } catch (error: Throwable) {
                    target.delete()
                    throw error
                }
            }
            // Keep originals on the device. A compact sidecar records a whole-file digest,
            // byte-frequency profile and entropy without copying the file to cloud storage.
            writeCompactSignalSidecar(target)
            entities.add(
                StagedFileEntity(
                    id = existing?.id ?: UUID.randomUUID().toString(),
                    uriString = localUri,
                    displayName = safeName,
                    mimeType = metadata.mimeType,
                    sizeBytes = target.length(),
                    addedAtMillis = existing?.addedAtMillis ?: now,
                    syncState = existing?.syncState ?: FileSyncState.StagedLocally.name
                )
            )
        }
        dao.upsertAll(entities)
        Result.success(entities.map { it.toModel() })
    }

    suspend fun stageDownloadedFile(
        displayName: String,
        mimeType: String,
        bytes: ByteArray
    ): Result<StagedFile> = withContext(Dispatchers.IO) {
        runCatching {
            val dir = File(context.filesDir, "staged_downloads").apply { mkdirs() }
            val safeName = displayName.replace(Regex("[/\\\\:*?\"<>|\\r\\n]"), "_").ifBlank { "download.bin" }
            val target = File(dir, "${System.currentTimeMillis()}_$safeName")
            target.writeBytes(bytes)
            val uriString = Uri.fromFile(target).toString()
            val entity = StagedFileEntity(
                id = UUID.randomUUID().toString(),
                uriString = uriString,
                displayName = safeName,
                mimeType = mimeType,
                sizeBytes = bytes.size.toLong(),
                addedAtMillis = System.currentTimeMillis(),
                syncState = FileSyncState.StagedLocally.name
            )
            dao.upsertAll(listOf(entity))
            entity.toModel()
        }
    }

    suspend fun readUploadPayload(
        uri: Uri,
        maxBytes: Int = MAX_CLIENT_UPLOAD_READ_BYTES
    ): Result<LocalUploadPayload> = withContext(Dispatchers.IO) {
        runCatching {
            val metadata = queryFileMetadata(uri)
            val stream = context.contentResolver.openInputStream(uri)
                ?: throw IllegalStateException("Unable to read selected file.")
            val bytes = stream.use { input ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > maxBytes) {
                        throw IllegalArgumentException(
                            "File exceeds ${formatBytes(maxBytes.toLong())} Android upload buffer limit."
                        )
                    }
                    out.write(buf, 0, read)
                }
                out.toByteArray()
            }
            LocalUploadPayload(
                displayName = metadata.displayName,
                mimeType = metadata.mimeType,
                bytes = bytes
            )
        }
    }

    suspend fun updateFileSyncState(id: String, syncState: FileSyncState) = withContext(Dispatchers.IO) {
        dao.updateSyncState(id, syncState.name)
    }

    suspend fun removeFile(id: String) = withContext(Dispatchers.IO) {
        dao.deleteById(id)
    }

    suspend fun clearAll() = withContext(Dispatchers.IO) {
        dao.clearAll()
    }

    private fun writeCompactSignalSidecar(file: File) {
        val digest = MessageDigest.getInstance("SHA-256")
        val bins = LongArray(16)
        var total = 0L
        var entropy = 0.0
        file.inputStream().buffered(64 * 1024).use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
                for (index in 0 until count) {
                    bins[(buffer[index].toInt() and 0xff) ushr 4]++
                }
                total += count
            }
        }
        if (total > 0L) {
            for (count in bins) {
                if (count > 0L) {
                    val probability = count.toDouble() / total.toDouble()
                    entropy -= probability * (kotlin.math.ln(probability) / kotlin.math.ln(2.0))
                }
            }
        }
        val hash = digest.digest().joinToString("") { "%02x".format(Locale.US, it) }
        val compact = buildString {
            append("ACI-SIGNAL-1|")
            append(total).append('|').append(hash).append('|')
            append(String.format(Locale.US, "%.4f", entropy)).append('|')
            append(bins.joinToString(","))
        }
        val sidecar = File(file.parentFile, file.name + ".acisig")
        sidecar.outputStream().buffered().use { output ->
            DeflaterOutputStream(output).buffered().use { compressed ->
                compressed.write(compact.toByteArray(Charsets.UTF_8))
            }
        }
    }

    private data class UriMetadata(
        val displayName: String,
        val mimeType: String,
        val sizeBytes: Long
    )

    private fun queryFileMetadata(uri: Uri): UriMetadata {
        if (uri.scheme == "file") {
            val f = uri.path?.let(::File)
            return UriMetadata(
                displayName = f?.name ?: "local_file",
                mimeType = "application/octet-stream",
                sizeBytes = f?.length() ?: -1L
            )
        }
        val resolver = context.contentResolver
        val mimeType = resolver.getType(uri) ?: "application/octet-stream"
        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "selected_file"
        var size = -1L

        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIdx >= 0) {
                        cursor.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { name = it }
                    }
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        size = cursor.getLong(sizeIdx)
                    }
                }
            }

        return UriMetadata(
            displayName = name,
            mimeType = mimeType,
            sizeBytes = size
        )
    }

    companion object {
        private const val MAX_CLIENT_UPLOAD_READ_BYTES = 24 * 1024 * 1024
        private const val MAX_LOCAL_ARCHIVE_BYTES = 512L * 1024 * 1024

        fun formatBytes(bytes: Long): String {
            if (bytes < 0) return "Unknown size"
            if (bytes < 1024) return "$bytes B"
            val kb = bytes / 1024.0
            if (kb < 1024) return String.format(Locale.US, "%.1f KB", kb)
            val mb = kb / 1024.0
            if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb)
            val gb = mb / 1024.0
            return String.format(Locale.US, "%.2f GB", gb)
        }
    }
}
