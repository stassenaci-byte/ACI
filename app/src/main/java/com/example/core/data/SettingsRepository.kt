package com.example.core.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.core.model.AciSettings
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.aciDataStore: DataStore<Preferences> by preferencesDataStore(name = "aci_settings")

class SettingsRepository(private val dataStore: DataStore<Preferences>) {

    constructor(context: Context) : this(context.applicationContext.aciDataStore)

    private object Keys {
        val WORKER_BASE_URL = stringPreferencesKey("worker_base_url")
        val TIMEOUT_SECONDS = intPreferencesKey("timeout_seconds")
        val AUTO_PROBE_ON_LAUNCH = booleanPreferencesKey("auto_probe_on_launch")
        val DIAGNOSTIC_LOGS_ENABLED = booleanPreferencesKey("diagnostic_logs_enabled")
        val LAST_ACTIVE_CONVERSATION_ID = stringPreferencesKey("last_active_conversation_id")
    }

    val settingsFlow: Flow<AciSettings> = dataStore.data.map { prefs ->
        AciSettings(
            workerBaseUrl = prefs[Keys.WORKER_BASE_URL].orEmpty(),
            timeoutSeconds = prefs[Keys.TIMEOUT_SECONDS] ?: 15,
            autoProbeOnLaunch = prefs[Keys.AUTO_PROBE_ON_LAUNCH] ?: false,
            diagnosticLogsEnabled = prefs[Keys.DIAGNOSTIC_LOGS_ENABLED] ?: true,
            lastActiveConversationId = prefs[Keys.LAST_ACTIVE_CONVERSATION_ID].orEmpty()
        )
    }

    suspend fun updateWorkerBaseUrl(url: String) {
        dataStore.edit { prefs ->
            prefs[Keys.WORKER_BASE_URL] = url.trim()
        }
    }

    suspend fun updateTimeoutSeconds(seconds: Int) {
        dataStore.edit { prefs ->
            prefs[Keys.TIMEOUT_SECONDS] = seconds.coerceIn(5, 60)
        }
    }

    suspend fun updateAutoProbeOnLaunch(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.AUTO_PROBE_ON_LAUNCH] = enabled
        }
    }

    suspend fun updateDiagnosticLogsEnabled(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.DIAGNOSTIC_LOGS_ENABLED] = enabled
        }
    }

    suspend fun updateLastActiveConversationId(conversationId: String?) {
        dataStore.edit { prefs ->
            val trimmed = conversationId?.trim().orEmpty()
            if (trimmed.isEmpty()) {
                prefs.remove(Keys.LAST_ACTIVE_CONVERSATION_ID)
            } else {
                prefs[Keys.LAST_ACTIVE_CONVERSATION_ID] = trimmed
            }
        }
    }
}
