package com.matchup.player.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.settingsDataStore by preferencesDataStore(name = "matchup_settings")

object SettingsKeys {
    val API_KEY = stringPreferencesKey("api_key")
    val SERVER_URL = stringPreferencesKey("server_url")
}

class Settings(private val context: Context) {
    val data: Flow<Snapshot> = context.settingsDataStore.data.map { Snapshot.from(it) }

    suspend fun setApiKey(key: String) {
        context.settingsDataStore.edit { it[SettingsKeys.API_KEY] = key }
    }

    suspend fun setServerUrl(url: String) {
        context.settingsDataStore.edit { it[SettingsKeys.SERVER_URL] = url }
    }

    suspend fun clearApiKey() {
        context.settingsDataStore.edit { it.remove(SettingsKeys.API_KEY) }
    }

    data class Snapshot(val apiKey: String?, val serverUrl: String) {
        companion object {
            const val DEFAULT_SERVER_URL = "https://matchup-yuki-ishibashis-projects.vercel.app"
            fun from(p: Preferences) = Snapshot(
                apiKey = p[SettingsKeys.API_KEY],
                serverUrl = p[SettingsKeys.SERVER_URL] ?: DEFAULT_SERVER_URL,
            )
        }
    }
}
