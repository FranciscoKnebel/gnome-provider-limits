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
import com.franciscoknebel.providerlimits.data.remote.isValidSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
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

data class StoredUsage(
    val snapshot: UsageSnapshot? = null,
    val problem: SnapshotProblem? = null,
    val retryUntil: Long? = null,
)

enum class SnapshotSaveResult { Stored, TooLarge }

interface SnapshotCache {
    suspend fun loadState(identity: SnapshotIdentity): StoredUsage
    suspend fun readState(identity: SnapshotIdentity): StoredUsage
    suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot): SnapshotSaveResult
    suspend fun markFailure(identity: SnapshotIdentity, problem: SnapshotProblem, retryUntil: Long? = null)
    suspend fun removeMonitor(identity: SnapshotIdentity, id: String)
    suspend fun clear()
}

@Serializable
private data class CacheEntry(val identity: SnapshotIdentity, val snapshot: UsageSnapshot)

@Serializable
private data class CacheFailure(
    val identity: SnapshotIdentity,
    val problem: SnapshotProblem,
    val retryUntil: Long?,
)

private val Context.usageSnapshotPreferences by preferencesDataStore(
    name = "usage_snapshot",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

internal class PreferencesSnapshotCache(private val dataStore: DataStore<Preferences>) : SnapshotCache {
    constructor(context: Context) : this(context.applicationContext.usageSnapshotPreferences)

    override suspend fun loadState(identity: SnapshotIdentity): StoredUsage = withContext(Dispatchers.IO) {
        val preferences = dataStore.edit {
            if (it.entry()?.identity != identity) it.remove(entryKey)
            if (it.failure()?.identity != identity) it.remove(failureKey)
        }
        preferences.storedUsage(identity)
    }

    override suspend fun readState(identity: SnapshotIdentity): StoredUsage =
        withContext(Dispatchers.IO) { dataStore.data.first().storedUsage(identity) }

    override suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot): SnapshotSaveResult =
        withContext(Dispatchers.IO) {
            val encoded = apiJson.encodeToString(CacheEntry.serializer(), CacheEntry(identity, snapshot))
            if (encoded.toByteArray(Charsets.UTF_8).size > maxCacheBytes) {
                dataStore.edit {
                    it.remove(entryKey)
                    it[failureKey] = apiJson.encodeToString(
                        CacheFailure.serializer(),
                        CacheFailure(identity, SnapshotProblem.SnapshotTooLarge, null),
                    )
                }
                SnapshotSaveResult.TooLarge
            } else {
                dataStore.edit {
                    it.remove(failureKey)
                    it[entryKey] = encoded
                }
                SnapshotSaveResult.Stored
            }
        }

    override suspend fun markFailure(identity: SnapshotIdentity, problem: SnapshotProblem, retryUntil: Long?) {
        dataStore.edit {
            val previousRetry = it.failure()?.takeIf { failure -> failure.identity == identity }?.retryUntil
            it[failureKey] = apiJson.encodeToString(
                CacheFailure.serializer(),
                CacheFailure(identity, problem, retryUntil ?: previousRetry),
            )
        }
    }

    override suspend fun removeMonitor(identity: SnapshotIdentity, id: String) {
        dataStore.edit { preferences ->
            val entry = preferences.entry()?.takeIf { it.identity == identity } ?: return@edit
            val response = entry.snapshot.response
            val filtered = response.copy(monitors = response.monitors.filterNot { it.id == id })
            preferences[entryKey] = apiJson.encodeToString(
                CacheEntry.serializer(), entry.copy(snapshot = entry.snapshot.copy(response = filtered, etag = null)),
            )
        }
    }

    override suspend fun clear() {
        dataStore.edit {
            it.remove(entryKey)
            it.remove(failureKey)
        }
    }

    private fun Preferences.storedUsage(identity: SnapshotIdentity): StoredUsage {
        val entry = entry()?.takeIf { it.identity == identity }
        val failure = failure()?.takeIf { it.identity == identity }
        return StoredUsage(entry?.snapshot, failure?.problem, failure?.retryUntil)
    }

    private fun Preferences.entry(): CacheEntry? = this[entryKey]?.let {
        if (it.toByteArray(Charsets.UTF_8).size <= maxCacheBytes) {
            decode(it, CacheEntry.serializer())?.takeIf { entry -> entry.snapshot.response.isValidSnapshot() }
        } else null
    }

    private fun Preferences.failure(): CacheFailure? =
        this[failureKey]?.let { decode(it, CacheFailure.serializer()) }

    private fun <T> decode(value: String, serializer: kotlinx.serialization.DeserializationStrategy<T>): T? =
        try {
            apiJson.decodeFromString(serializer, value)
        } catch (_: SerializationException) {
            null
        }

    private companion object {
        val entryKey = stringPreferencesKey("snapshot")
        val failureKey = stringPreferencesKey("snapshot_failure")
        const val maxCacheBytes = 512 * 1024
    }
}
