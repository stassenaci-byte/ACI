package com.example.core.di

import android.content.Context
import android.net.Uri
import com.example.core.data.LocalChatRepository
import com.example.core.data.LocalFileRepository
import com.example.core.data.LocalUploadPayload
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.model.DeviceNetworkStatus
import com.example.core.model.FileSyncState
import com.example.core.model.StagedFile
import com.example.core.network.BackendGateway
import com.example.core.network.NetworkMonitor
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.flow.Flow
import java.io.File

interface AciDependencies {
    val settingsRepository: SettingsRepository
    val localChatRepository: LocalChatRepository?
        get() = null
    val stagedFilesFlow: Flow<List<StagedFile>>
    val networkStatusFlow: Flow<DeviceNetworkStatus>
    val ownerSessionStore: OwnerSessionStore
    val backendGateway: BackendGateway
    val taskTracker: TaskTracker
    val updatesDirectory: File?
        get() = null
    suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>>
    suspend fun removeStagedFile(id: String)
    suspend fun clearAllStagedFiles()

    suspend fun stageDownloadedFile(
        displayName: String,
        mimeType: String,
        bytes: ByteArray
    ): Result<StagedFile> = Result.failure(UnsupportedOperationException("Download staging unavailable."))

    suspend fun readUploadPayload(uri: Uri): Result<LocalUploadPayload> =
        Result.failure(UnsupportedOperationException("File reading unavailable."))

    suspend fun updateStagedFileSyncState(id: String, syncState: FileSyncState) {}

    suspend fun searchLocalKnowledge(query: String, limit: Int, onlyFileNames: Set<String>): List<com.example.core.data.LocalFileMatch> = emptyList()
    suspend fun readLocalKnowledge(fileNames: Set<String>, maxChars: Int): List<com.example.core.data.LocalFileDocument> = emptyList()
}

/**
 * Lightweight dependency container preserving clean modular boundaries
 * as ACI grows into a multi-module cognitive system.
 */
class AciAppContainer(
    context: Context
) : AciDependencies {
    private val appContext = context.applicationContext

    override val settingsRepository: SettingsRepository by lazy {
        SettingsRepository(appContext)
    }

    override val localChatRepository: LocalChatRepository by lazy {
        LocalChatRepository(appContext)
    }

    val localFileRepository: LocalFileRepository by lazy {
        LocalFileRepository(appContext)
    }

    val networkMonitor: NetworkMonitor by lazy {
        NetworkMonitor(appContext)
    }

    override val ownerSessionStore: OwnerSessionStore by lazy {
        OwnerSessionStore.create(appContext)
    }

    override val backendGateway: BackendGateway by lazy {
        BackendGateway(sessionStore = ownerSessionStore)
    }

    override val taskTracker: TaskTracker by lazy {
        TaskTracker()
    }

    override val updatesDirectory: File by lazy {
        File(appContext.filesDir, "updates")
    }

    override val stagedFilesFlow: Flow<List<StagedFile>>
        get() = localFileRepository.stagedFilesFlow

    override val networkStatusFlow: Flow<DeviceNetworkStatus>
        get() = networkMonitor.observeStatus()

    override suspend fun stageUris(uris: List<Uri>): Result<List<StagedFile>> =
        localFileRepository.stageUris(uris)

    override suspend fun stageDownloadedFile(
        displayName: String,
        mimeType: String,
        bytes: ByteArray
    ): Result<StagedFile> = localFileRepository.stageDownloadedFile(displayName, mimeType, bytes)

    override suspend fun readUploadPayload(uri: Uri): Result<LocalUploadPayload> =
        localFileRepository.readUploadPayload(uri)

    override suspend fun updateStagedFileSyncState(id: String, syncState: FileSyncState) =
        localFileRepository.updateFileSyncState(id, syncState)

    override suspend fun searchLocalKnowledge(query: String, limit: Int, onlyFileNames: Set<String>) =
        localFileRepository.searchLocalKnowledge(query, limit, onlyFileNames)

    override suspend fun readLocalKnowledge(fileNames: Set<String>, maxChars: Int) =
        localFileRepository.readLocalKnowledge(fileNames, maxChars)

    override suspend fun removeStagedFile(id: String) =
        localFileRepository.removeFile(id)

    override suspend fun clearAllStagedFiles() =
        localFileRepository.clearAll()
}
