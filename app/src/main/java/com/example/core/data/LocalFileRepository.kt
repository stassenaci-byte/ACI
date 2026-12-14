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
import java.util.Locale
import java.util.UUID

class LocalFileRepository(private val context: Context) {

    private val dao = AciDatabase.getInstance(context).stagedFileDao()

    val stagedFilesFlow: Flow<List<StagedFile>> = dao.observeAll().map { entities ->
        entities.map { it.toModel() }
    }

    suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>> = withContext(Dispatchers.IO) {
        if (uris.isEmpty()) return@withContext Result.success(emptyList())
        val entities = mutableListOf<StagedFileEntity>()
        val now = System.currentTimeMillis()
        for (uri in uris) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            val metadata = queryFileMetadata(uri)
            val existing = dao.findByUri(uri.toString())
            entities.add(
                StagedFileEntity(
                    id = existing?.id ?: UUID.randomUUID().toString(),
                    uriString = uri.toString(),
                    displayName = metadata.displayName,
                    mimeType = metadata.mimeType,
                    sizeBytes = metadata.sizeBytes,
                    addedAtMillis = now,
                    syncState = existing?.syncState ?: FileSyncState.StagedLocally.name
                )
            )
        }
        dao.upsertAll(entities)
        Result.success(entities.map { it.toModel() })
    }

    suspend fun removeFile(id: String) = withContext(Dispatchers.IO) {
        dao.deleteById(id)
    }

    suspend fun clearAll() = withContext(Dispatchers.IO) {
        dao.clearAll()
    }

    private data class UriMetadata(
        val displayName: String,
        val mimeType: String,
        val sizeBytes: Long
    )

    private fun queryFileMetadata(uri: Uri): UriMetadata {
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
