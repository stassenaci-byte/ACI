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

@Dao
interface StagedFileDao {
    @Query("SELECT * FROM staged_files ORDER BY addedAtMillis DESC")
    fun observeAll(): Flow<List<StagedFileEntity>>

    @Query("SELECT * FROM staged_files WHERE uriString = :uriString LIMIT 1")
    suspend fun findByUri(uriString: String): StagedFileEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<StagedFileEntity>)

    @Query("UPDATE staged_files SET syncState = :syncState WHERE id = :id")
    suspend fun updateSyncState(id: String, syncState: String)

    @Query("DELETE FROM staged_files WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM staged_files")
    suspend fun clearAll()
}

@Database(entities = [StagedFileEntity::class], version = 1, exportSchema = false)
abstract class AciDatabase : RoomDatabase() {
    abstract fun stagedFileDao(): StagedFileDao

    companion object {
        @Volatile
        private var INSTANCE: AciDatabase? = null

        fun getInstance(context: Context): AciDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    AciDatabase::class.java,
                    "aci_local.db"
                ).build().also { INSTANCE = it }
            }
        }
    }
}
