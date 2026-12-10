package com.franciscoknebel.providerlimits.widgets

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.franciscoknebel.providerlimits.data.remote.apiJson
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException

@Serializable
internal data class WidgetConfiguration(
    val serverId: String,
    val deviceId: String,
    val monitorIds: List<String>,
    val fieldSelection: Map<String, List<String>> = emptyMap(),
    val theme: ThemeMode = ThemeMode.System,
    val showResetTime: Boolean = true,
)

private val Context.widgetPreferences by preferencesDataStore(
    name = "widget_configuration",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

internal class WidgetConfigurationStore(private val preferences: DataStore<Preferences>) {
    constructor(context: Context) : this(context.applicationContext.widgetPreferences)

    suspend fun read(widgetId: Int): WidgetConfiguration? {
        val value = preferences.data.first()[key(widgetId)] ?: return null
        return try {
            apiJson.decodeFromString(WidgetConfiguration.serializer(), value)
        } catch (_: SerializationException) {
            null
        }
    }

    suspend fun save(widgetId: Int, configuration: WidgetConfiguration) {
        preferences.edit { it[key(widgetId)] = apiJson.encodeToString(WidgetConfiguration.serializer(), configuration) }
    }

    suspend fun remove(widgetIds: IntArray) {
        preferences.edit { saved ->
            for (widgetId in widgetIds) saved.remove(key(widgetId))
        }
    }

    private fun key(widgetId: Int) = stringPreferencesKey("widget_$widgetId")
}
