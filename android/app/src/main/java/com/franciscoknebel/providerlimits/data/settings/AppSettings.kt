package com.franciscoknebel.providerlimits.data.settings

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.franciscoknebel.providerlimits.data.snapshot.DEFAULT_POLL_SECONDS
import com.franciscoknebel.providerlimits.data.snapshot.MAX_POLL_SECONDS
import com.franciscoknebel.providerlimits.data.snapshot.MIN_POLL_SECONDS
import java.io.IOException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.retryWhen
import kotlinx.serialization.Serializable

@Serializable
enum class ThemeMode { System, Light, Dark }

data class AppSettings(
    val theme: ThemeMode = ThemeMode.System,
    val pollSeconds: Int = DEFAULT_POLL_SECONDS,
    val showDisabled: Boolean = false,
)

private val Context.appPreferences by preferencesDataStore(
    name = "app_settings",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

internal class AppSettingsStore(private val preferences: DataStore<Preferences>) {
    constructor(context: Context) : this(context.applicationContext.appPreferences)

    val settings = preferences.data.retryPreferenceReads().map { saved ->
        AppSettings(
            theme = ThemeMode.entries.firstOrNull { it.name == saved[themeKey] } ?: ThemeMode.System,
            pollSeconds = (saved[pollKey] ?: DEFAULT_POLL_SECONDS).coerceIn(MIN_POLL_SECONDS, MAX_POLL_SECONDS),
            showDisabled = saved[showDisabledKey] ?: false,
        )
    }

    suspend fun setTheme(theme: ThemeMode) {
        preferences.edit { it[themeKey] = theme.name }
    }

    suspend fun setPollSeconds(seconds: Int) {
        preferences.edit { it[pollKey] = seconds.coerceIn(MIN_POLL_SECONDS, MAX_POLL_SECONDS) }
    }

    suspend fun setShowDisabled(show: Boolean) {
        preferences.edit { it[showDisabledKey] = show }
    }

    private companion object {
        val themeKey = stringPreferencesKey("theme")
        val pollKey = intPreferencesKey("snapshot_poll_seconds")
        val showDisabledKey = booleanPreferencesKey("show_disabled")
    }
}

internal fun <T> Flow<T>.retryPreferenceReads(onFailure: () -> Unit = {}): Flow<T> = retryWhen { error, attempt ->
    if (error !is IOException) return@retryWhen false
    onFailure()
    delay((attempt.coerceAtMost(29L) + 1L) * 1_000L)
    true
}
