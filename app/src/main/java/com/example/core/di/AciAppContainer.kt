package com.example.core.di

import android.content.Context
import com.example.core.data.LocalFileRepository
import com.example.core.data.SettingsRepository
import com.example.core.data.TaskTracker
import com.example.core.network.BackendGateway
import com.example.core.network.NetworkMonitor

/**
 * Lightweight dependency container preserving clean modular boundaries
 * as ACI grows into a multi-module cognitive system.
 */
class AciAppContainer(context: Context) {
    private val appContext = context.applicationContext

    val settingsRepository: SettingsRepository by lazy {
        SettingsRepository(appContext)
    }

    val localFileRepository: LocalFileRepository by lazy {
        LocalFileRepository(appContext)
    }

    val networkMonitor: NetworkMonitor by lazy {
        NetworkMonitor(appContext)
    }

    val backendGateway: BackendGateway by lazy {
        BackendGateway()
    }

    val taskTracker: TaskTracker by lazy {
        TaskTracker()
    }
}
