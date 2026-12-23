package com.franciscoknebel.providerlimits.data.snapshot

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.apiJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException

@Serializable
data class SnapshotIdentity(
    val serverId: String,
    val baseUrl: String,
    val deviceId: String,
    val appVersion: String,
    val pairedAt: Long? = null,
) {
    constructor(server: PairedServer, appVersion: String) : this(
        server.serverId, server.baseUrl, server.deviceId, appVersion, server.pairedAt,
    )
}

interface SnapshotCache {
    suspend fun load(identity: SnapshotIdentity): UsageSnapshot?
    suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot)
    suspend fun clear()
}

@Serializable
private data class CacheEntry(val identity: SnapshotIdentity, val snapshot: UsageSnapshot)

private val Context.usageSnapshotPreferences by preferencesDataStore(
    name = "usage_snapshot",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

internal class PreferencesSnapshotCache(private val dataStore: DataStore<Preferences>) : SnapshotCache {
    constructor(context: Context) : this(context.applicationContext.usageSnapshotPreferences)

    override suspend fun load(identity: SnapshotIdentity): UsageSnapshot? = withContext(Dispatchers.IO) {
        var snapshot: UsageSnapshot? = null
        dataStore.edit { preferences ->
            val value = preferences[entryKey] ?: return@edit
            val entry = decode(value)
            if (entry?.identity == identity) {
                snapshot = entry.snapshot
            } else {
                preferences.remove(entryKey)
            }
        }
        snapshot
    }

    override suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot) {
        withContext(Dispatchers.IO) {
            val encoded = apiJson.encodeToString(CacheEntry.serializer(), CacheEntry(identity, snapshot))
            dataStore.edit { preferences ->
                if (encoded.toByteArray(Charsets.UTF_8).size <= maxCacheBytes) {
                    preferences[entryKey] = encoded
                } else {
                    preferences.remove(entryKey)
                }
            }
        }
    }

    override suspend fun clear() {
        dataStore.edit { it.remove(entryKey) }
    }

    private fun decode(value: String): CacheEntry? {
        if (value.toByteArray(Charsets.UTF_8).size > maxCacheBytes) return null
        return try {
            apiJson.decodeFromString(CacheEntry.serializer(), value)
        } catch (_: SerializationException) {
            null
        }
    }

    private companion object {
        val entryKey = stringPreferencesKey("snapshot")
        const val maxCacheBytes = 512 * 1024
    }
}
