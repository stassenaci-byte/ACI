package com.example.core.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.example.core.model.FileSyncState
import com.example.core.model.StagedFile
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "staged_files")
data class StagedFileEntity(
    @PrimaryKey val id: String,
    val uriString: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val addedAtMillis: Long,
    val syncState: String
) {
    fun toModel(): StagedFile = StagedFile(
        id = id,
        uriString = uriString,
        displayName = displayName,
        mimeType = mimeType,
        sizeBytes = sizeBytes,
        addedAtMillis = addedAtMillis,
        syncState = runCatching { FileSyncState.valueOf(syncState) }
            .getOrDefault(FileSyncState.StagedLocally)
    )
}

@Entity(tableName = "cached_conversations")
data class CachedConversationEntity(
    @PrimaryKey val id: String,
    val title: String,
    val defaultModel: String?,
    val turnCount: Int,
    val lastMessagePreview: String?,
    val archived: Boolean,
    val updatedAtMillis: Long
)

@Entity(tableName = "cached_turns")
data class CachedTurnEntity(
    @PrimaryKey val localId: String,
    val serverTurnId: String?,
    val clientMessageId: String?,
    val conversationId: String,
    val role: String,
    val content: String,
    val attachedFileNamesJson: String,
    val timestampMillis: Long,
    val status: String,
    val errorDetail: String?,
    val model: String?,
    val promptTokens: Int?,
    val candidatesTokens: Int?,
    val totalTokens: Int?,
    val latencyMs: Long?,
    val sourcesJson: String,
    val warningsJson: String,
    val savedToDriveFileName: String?,
    val evalScore: Int?,
    val evalVerdict: String?,
    val evalFlagsJson: String?,
    val evalIssuesJson: String?,
    val evalProposalId: String?,
    val retrievedMemoryCount: Int,
    val retrievedImagesJson: String = "[]",
    val toolInvocationsJson: String = "[]"
)

@Entity(tableName = "cached_memory_items")
data class CachedMemoryEntity(
    @PrimaryKey val id: String,
    val memoryType: String,
    val title: String,
    val content: String,
    val sourceType: String,
    val sourceRef: String?,
    val confidence: Int,
    val verificationStatus: String,
    val tagsJson: String,
    val updatedAtMillis: Long,
    val syncedWithCloud: Boolean
)

@Dao
interface StagedFileDao {
    @Query("SELECT * FROM staged_files ORDER BY addedAtMillis DESC")
    fun observeAll(): Flow<List<StagedFileEntity>>

    @Query("SELECT * FROM staged_files WHERE uriString = :uriString LIMIT 1")
    suspend fun findByUri(uriString: String): StagedFileEntity?

    @Query("SELECT * FROM staged_files ORDER BY addedAtMillis DESC")
    suspend fun getAll(): List<StagedFileEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<StagedFileEntity>)

    @Query("UPDATE staged_files SET syncState = :syncState WHERE id = :id")
    suspend fun updateSyncState(id: String, syncState: String)

    @Query("DELETE FROM staged_files WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM staged_files")
    suspend fun clearAll()
}

@Dao
interface CachedChatDao {
    @Query("SELECT * FROM cached_conversations WHERE archived = 0 ORDER BY updatedAtMillis DESC")
    fun observeActiveConversations(): Flow<List<CachedConversationEntity>>

    @Query("SELECT * FROM cached_conversations WHERE id = :id LIMIT 1")
    suspend fun getConversation(id: String): CachedConversationEntity?

    @Query("SELECT * FROM cached_conversations WHERE archived = 0 ORDER BY updatedAtMillis DESC LIMIT 1")
    suspend fun getMostRecentConversation(): CachedConversationEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertConversations(items: List<CachedConversationEntity>)

    @Query("DELETE FROM cached_conversations WHERE id = :id")
    suspend fun deleteConversation(id: String)

    @Query("SELECT * FROM cached_turns WHERE conversationId = :conversationId ORDER BY timestampMillis ASC, localId ASC")
    suspend fun getTurnsForConversation(conversationId: String): List<CachedTurnEntity>

    @Query("SELECT * FROM cached_turns WHERE clientMessageId = :clientMessageId LIMIT 1")
    suspend fun findTurnByClientMessageId(clientMessageId: String): CachedTurnEntity?

    @Query("SELECT * FROM cached_turns WHERE serverTurnId = :serverTurnId LIMIT 1")
    suspend fun findTurnByServerId(serverTurnId: String): CachedTurnEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTurn(turn: CachedTurnEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTurns(turns: List<CachedTurnEntity>)

    @Query("DELETE FROM cached_turns WHERE localId = :localId")
    suspend fun deleteTurnByLocalId(localId: String)

    @Query("DELETE FROM cached_turns WHERE conversationId = :conversationId")
    suspend fun deleteTurnsForConversation(conversationId: String)

    @Query("UPDATE cached_turns SET conversationId = :newConversationId WHERE conversationId = :oldConversationId")
    suspend fun rekeyConversationTurns(oldConversationId: String, newConversationId: String)

    @Query("SELECT * FROM cached_turns WHERE status = 'Failed' ORDER BY timestampMillis ASC")
    suspend fun getFailedTurns(): List<CachedTurnEntity>

    @Query("SELECT COUNT(*) FROM cached_turns WHERE conversationId = :conversationId")
    suspend fun countTurns(conversationId: String): Int

    @Query("DELETE FROM cached_conversations")
    suspend fun clearAllConversations()

    @Query("DELETE FROM cached_turns")
    suspend fun clearAllTurns()
}

@Dao
interface CachedMemoryDao {
    @Query("SELECT * FROM cached_memory_items ORDER BY updatedAtMillis DESC")
    fun observeAll(): Flow<List<CachedMemoryEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<CachedMemoryEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: CachedMemoryEntity)

    @Query("DELETE FROM cached_memory_items WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM cached_memory_items")
    suspend fun clearAll()
}

@Database(
    entities = [
        StagedFileEntity::class,
        CachedConversationEntity::class,
        CachedTurnEntity::class,
        CachedMemoryEntity::class
    ],
    version = 3,
    exportSchema = false
)
abstract class AciDatabase : RoomDatabase() {
    abstract fun stagedFileDao(): StagedFileDao
    abstract fun cachedChatDao(): CachedChatDao
    abstract fun cachedMemoryDao(): CachedMemoryDao

    companion object {
        @Volatile
        private var INSTANCE: AciDatabase? = null

        val MIGRATION_1_2: Migration = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS cached_conversations (
                        id TEXT NOT NULL PRIMARY KEY,
                        title TEXT NOT NULL,
                        defaultModel TEXT,
                        turnCount INTEGER NOT NULL,
                        lastMessagePreview TEXT,
                        archived INTEGER NOT NULL,
                        updatedAtMillis INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS cached_turns (
                        localId TEXT NOT NULL PRIMARY KEY,
                        serverTurnId TEXT,
                        clientMessageId TEXT,
                        conversationId TEXT NOT NULL,
                        role TEXT NOT NULL,
                        content TEXT NOT NULL,
                        attachedFileNamesJson TEXT NOT NULL,
                        timestampMillis INTEGER NOT NULL,
                        status TEXT NOT NULL,
                        errorDetail TEXT,
                        model TEXT,
                        promptTokens INTEGER,
                        candidatesTokens INTEGER,
                        totalTokens INTEGER,
                        latencyMs INTEGER,
                        sourcesJson TEXT NOT NULL,
                        warningsJson TEXT NOT NULL,
                        savedToDriveFileName TEXT,
                        evalScore INTEGER,
                        evalVerdict TEXT,
                        evalFlagsJson TEXT,
                        evalIssuesJson TEXT,
                        evalProposalId TEXT,
                        retrievedMemoryCount INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS cached_memory_items (
                        id TEXT NOT NULL PRIMARY KEY,
                        memoryType TEXT NOT NULL,
                        title TEXT NOT NULL,
                        content TEXT NOT NULL,
                        sourceType TEXT NOT NULL,
                        sourceRef TEXT,
                        confidence INTEGER NOT NULL,
                        verificationStatus TEXT NOT NULL,
                        tagsJson TEXT NOT NULL,
                        updatedAtMillis INTEGER NOT NULL,
                        syncedWithCloud INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
            }
        }

        val MIGRATION_2_3: Migration = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE cached_turns ADD COLUMN retrievedImagesJson TEXT NOT NULL DEFAULT '[]'")
                db.execSQL("ALTER TABLE cached_turns ADD COLUMN toolInvocationsJson TEXT NOT NULL DEFAULT '[]'")
            }
        }

        fun getInstance(context: Context): AciDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    AciDatabase::class.java,
                    "aci_local.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
