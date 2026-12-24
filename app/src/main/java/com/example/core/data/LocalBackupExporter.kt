package com.example.core.data

import android.content.Context
import android.content.Intent
import android.os.StatFs
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class LocalStorageUsageReport(
    val databaseBytes: Long,
    val creationsBytes: Long,
    val stagedFilesBytes: Long,
    val exportsBytes: Long,
    val freeDeviceBytes: Long,
    val conversationCount: Int,
    val turnCount: Int,
    val memoryItemCount: Int,
    val stagedFileCount: Int
) {
    val totalAciPrivateBytes: Long get() = databaseBytes + creationsBytes + stagedFilesBytes + exportsBytes
}

data class LocalBackupImportResult(
    val conversationsMerged: Int,
    val turnsMerged: Int,
    val memoriesMerged: Int,
    val stagedFilesMerged: Int
)

/**
 * Local-first backup, storage inspection, and non-destructive JSON restore helper.
 *
 * Retention policy: ACI never automatically deletes stored conversations, memories,
 * staged file metadata, or creations before the owner explicitly exports or deletes them.
 */
object LocalBackupExporter {

    private const val BACKUP_SCHEMA_VERSION = 1

    suspend fun inspectStorageUsage(context: Context): LocalStorageUsageReport =
        withContext(Dispatchers.IO) {
            val appContext = context.applicationContext
            val dbFile = appContext.getDatabasePath("aci_local.db")
            val walFile = File(dbFile.path + "-wal")
            val shmFile = File(dbFile.path + "-shm")
            val dbBytes = listOf(dbFile, walFile, shmFile)
                .sumOf { if (it.exists()) it.length() else 0L }

            val creationsBytes = directorySizeBytes(File(appContext.filesDir, "creations"))
            val stagedFilesBytes = directorySizeBytes(File(appContext.filesDir, "staged_files")) +
                directorySizeBytes(File(appContext.filesDir, "staged_downloads"))
            val exportsBytes = directorySizeBytes(File(appContext.cacheDir, "exports"))
            val freeBytes = runCatching {
                StatFs(appContext.filesDir.absolutePath).availableBytes.coerceAtLeast(0L)
            }.getOrDefault(0L)

            val db = AciDatabase.getInstance(appContext)
            val sqlite = db.openHelper.readableDatabase
            val convCount = queryCount(sqlite, "cached_conversations")
            val turnCount = queryCount(sqlite, "cached_turns")
            val memCount = queryCount(sqlite, "cached_memory_items")
            val fileCount = queryCount(sqlite, "staged_files")

            LocalStorageUsageReport(
                databaseBytes = dbBytes,
                creationsBytes = creationsBytes,
                stagedFilesBytes = stagedFilesBytes,
                exportsBytes = exportsBytes,
                freeDeviceBytes = freeBytes,
                conversationCount = convCount,
                turnCount = turnCount,
                memoryItemCount = memCount,
                stagedFileCount = fileCount
            )
        }

    suspend fun buildBackupJson(context: Context, nowMillis: Long = System.currentTimeMillis()): String =
        withContext(Dispatchers.IO) {
            val db = AciDatabase.getInstance(context.applicationContext)
            val sqlite = db.openHelper.readableDatabase

            val root = JSONObject().apply {
                put("schema_version", BACKUP_SCHEMA_VERSION)
                put("app_id", context.packageName)
                put("exported_at_millis", nowMillis)
                put(
                    "notice",
                    "Local-only ACI backup. Contains cached conversations, turns, memories, and staged file metadata. Excludes OwnerAuth tokens and secrets."
                )
                put("conversations", dumpTableRows(sqlite, "cached_conversations"))
                put("turns", dumpTableRows(sqlite, "cached_turns"))
                put("memory_items", dumpTableRows(sqlite, "cached_memory_items"))
                put("staged_files", dumpTableRows(sqlite, "staged_files"))
            }
            root.toString(2)
        }

    suspend fun exportBackupToFile(context: Context, nowMillis: Long = System.currentTimeMillis()): File =
        withContext(Dispatchers.IO) {
            val json = buildBackupJson(context, nowMillis)
            val exportDir = File(context.applicationContext.cacheDir, "exports").apply { mkdirs() }
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date(nowMillis))
            val outFile = File(exportDir, "aci-local-backup-$stamp.json")
            outFile.writeText(json, Charsets.UTF_8)
            outFile
        }

    fun buildShareIntent(context: Context, backupFile: File): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            backupFile
        )
        return Intent(Intent.ACTION_SEND).apply {
            type = "application/json"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "ACI Local Backup (${backupFile.name})")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    /**
     * Non-destructively merges a previously exported ACI local backup JSON into Room.
     * Never clears or deletes existing records.
     */
    suspend fun mergeBackupJson(context: Context, rawJson: String): LocalBackupImportResult =
        withContext(Dispatchers.IO) {
            val root = JSONObject(rawJson)
            val version = root.optInt("schema_version", -1)
            require(version == BACKUP_SCHEMA_VERSION) {
                "Unsupported backup schema_version: $version"
            }

            val db = AciDatabase.getInstance(context.applicationContext)
            val chatDao = db.cachedChatDao()
            val memoryDao = db.cachedMemoryDao()
            val fileDao = db.stagedFileDao()

            val convArr = root.optJSONArray("conversations") ?: JSONArray()
            val convEntities = (0 until convArr.length()).mapNotNull { i ->
                val o = convArr.optJSONObject(i) ?: return@mapNotNull null
                val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                CachedConversationEntity(
                    id = id,
                    title = o.optString("title", "Conversation"),
                    defaultModel = o.optNullableString("defaultModel"),
                    turnCount = o.optInt("turnCount", 0),
                    lastMessagePreview = o.optNullableString("lastMessagePreview"),
                    archived = o.optInt("archived", 0) != 0,
                    updatedAtMillis = o.optLong("updatedAtMillis", 0L)
                )
            }
            if (convEntities.isNotEmpty()) chatDao.upsertConversations(convEntities)

            val turnArr = root.optJSONArray("turns") ?: JSONArray()
            val turnEntities = (0 until turnArr.length()).mapNotNull { i ->
                val o = turnArr.optJSONObject(i) ?: return@mapNotNull null
                val localId = o.optString("localId").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val convId = o.optString("conversationId").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                CachedTurnEntity(
                    localId = localId,
                    serverTurnId = o.optNullableString("serverTurnId"),
                    clientMessageId = o.optNullableString("clientMessageId"),
                    conversationId = convId,
                    role = o.optString("role", "User"),
                    content = o.optString("content", ""),
                    attachedFileNamesJson = o.optString("attachedFileNamesJson", "[]"),
                    timestampMillis = o.optLong("timestampMillis", 0L),
                    status = o.optString("status", "Sent"),
                    errorDetail = o.optNullableString("errorDetail"),
                    model = o.optNullableString("model"),
                    promptTokens = o.optNullableInt("promptTokens"),
                    candidatesTokens = o.optNullableInt("candidatesTokens"),
                    totalTokens = o.optNullableInt("totalTokens"),
                    latencyMs = o.optNullableLong("latencyMs"),
                    sourcesJson = o.optString("sourcesJson", "[]"),
                    warningsJson = o.optString("warningsJson", "[]"),
                    savedToDriveFileName = o.optNullableString("savedToDriveFileName"),
                    evalScore = o.optNullableInt("evalScore"),
                    evalVerdict = o.optNullableString("evalVerdict"),
                    evalFlagsJson = o.optNullableString("evalFlagsJson"),
                    evalIssuesJson = o.optNullableString("evalIssuesJson"),
                    evalProposalId = o.optNullableString("evalProposalId"),
                    retrievedMemoryCount = o.optInt("retrievedMemoryCount", 0)
                )
            }
            if (turnEntities.isNotEmpty()) chatDao.upsertTurns(turnEntities)

            val memArr = root.optJSONArray("memory_items") ?: JSONArray()
            val memEntities = (0 until memArr.length()).mapNotNull { i ->
                val o = memArr.optJSONObject(i) ?: return@mapNotNull null
                val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                CachedMemoryEntity(
                    id = id,
                    memoryType = o.optString("memoryType", "Note"),
                    title = o.optString("title", "Memory"),
                    content = o.optString("content", ""),
                    sourceType = o.optString("sourceType", "owner"),
                    sourceRef = o.optNullableString("sourceRef"),
                    confidence = o.optInt("confidence", 80),
                    verificationStatus = o.optString("verificationStatus", "Unverified"),
                    tagsJson = o.optString("tagsJson", "[]"),
                    updatedAtMillis = o.optLong("updatedAtMillis", 0L),
                    syncedWithCloud = o.optInt("syncedWithCloud", 0) != 0
                )
            }
            if (memEntities.isNotEmpty()) memoryDao.upsertAll(memEntities)

            val fileArr = root.optJSONArray("staged_files") ?: JSONArray()
            val fileEntities = (0 until fileArr.length()).mapNotNull { i ->
                val o = fileArr.optJSONObject(i) ?: return@mapNotNull null
                val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val uri = o.optString("uriString").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                StagedFileEntity(
                    id = id,
                    uriString = uri,
                    displayName = o.optString("displayName", "file"),
                    mimeType = o.optString("mimeType", "application/octet-stream"),
                    sizeBytes = o.optLong("sizeBytes", 0L),
                    addedAtMillis = o.optLong("addedAtMillis", 0L),
                    syncState = o.optString("syncState", "StagedLocally")
                )
            }
            if (fileEntities.isNotEmpty()) fileDao.upsertAll(fileEntities)

            LocalBackupImportResult(
                conversationsMerged = convEntities.size,
                turnsMerged = turnEntities.size,
                memoriesMerged = memEntities.size,
                stagedFilesMerged = fileEntities.size
            )
        }

    private fun directorySizeBytes(dir: File): Long {
        if (!dir.exists()) return 0L
        if (dir.isFile) return dir.length()
        return dir.listFiles()?.sumOf { directorySizeBytes(it) } ?: 0L
    }

    private fun queryCount(db: androidx.sqlite.db.SupportSQLiteDatabase, table: String): Int =
        runCatching {
            db.query("SELECT COUNT(*) FROM $table").use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else 0
            }
        }.getOrDefault(0)

    private fun dumpTableRows(db: androidx.sqlite.db.SupportSQLiteDatabase, table: String): JSONArray {
        val out = JSONArray()
        runCatching {
            db.query("SELECT * FROM $table").use { cursor ->
                val colCount = cursor.columnCount
                while (cursor.moveToNext()) {
                    val obj = JSONObject()
                    for (idx in 0 until colCount) {
                        val name = cursor.getColumnName(idx)
                        when (cursor.getType(idx)) {
                            android.database.Cursor.FIELD_TYPE_NULL -> obj.put(name, JSONObject.NULL)
                            android.database.Cursor.FIELD_TYPE_INTEGER -> obj.put(name, cursor.getLong(idx))
                            android.database.Cursor.FIELD_TYPE_FLOAT -> obj.put(name, cursor.getDouble(idx))
                            android.database.Cursor.FIELD_TYPE_STRING -> obj.put(name, cursor.getString(idx))
                            android.database.Cursor.FIELD_TYPE_BLOB -> obj.put(name, JSONObject.NULL)
                        }
                    }
                    out.put(obj)
                }
            }
        }
        return out
    }

    private fun JSONObject.optNullableString(key: String): String? =
        if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }

    private fun JSONObject.optNullableInt(key: String): Int? =
        if (isNull(key)) null else optInt(key)

    private fun JSONObject.optNullableLong(key: String): Long? =
        if (isNull(key)) null else optLong(key)

    fun formatBytes(bytes: Long): String = when {
        bytes < 1024L -> "$bytes B"
        bytes < 1024L * 1024L -> "${"%.1f".format(Locale.US, bytes / 1024.0)} KB"
        bytes < 1024L * 1024L * 1024L -> "${"%.1f".format(Locale.US, bytes / (1024.0 * 1024.0))} MB"
        else -> "${"%.2f".format(Locale.US, bytes / (1024.0 * 1024.0 * 1024.0))} GB"
    }
}
