package com.franciscoknebel.providerlimits.data.pairing

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext

data class PairedServer(
    val serverId: String,
    val baseUrl: String,
    val deviceId: String,
    val displayName: String,
)

interface PairingStore {
    val server: Flow<PairedServer?>
    suspend fun save(server: PairedServer, token: String)
    suspend fun readToken(server: PairedServer): String?
    suspend fun clear(expected: PairedServer? = null): Boolean
}

private val Context.pairedServerPreferences by preferencesDataStore(
    name = "paired_server",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

internal class PreferencesPairingStore(
    private val dataStore: DataStore<Preferences>,
    private val cipher: AesGcmTokenCipher,
) : PairingStore {
    constructor(context: Context) : this(
        context.applicationContext.pairedServerPreferences,
        AesGcmTokenCipher(AndroidDeviceTokenKey::load),
    )

    override val server: Flow<PairedServer?> = dataStore.data.map(Preferences::pairedServer)

    override suspend fun save(server: PairedServer, token: String) {
        val blob = withContext(Dispatchers.IO) { cipher.encrypt(token, server.binding()) }
        dataStore.edit {
            it[serverIdKey] = server.serverId
            it[urlKey] = server.baseUrl
            it[deviceIdKey] = server.deviceId
            it[nameKey] = server.displayName
            it[tokenKey] = blob
        }
    }

    override suspend fun readToken(server: PairedServer): String? {
        val preferences = dataStore.data.first()
        if (preferences.pairedServer() != server) return null
        val blob = preferences[tokenKey] ?: return null
        return withContext(Dispatchers.IO) { cipher.decrypt(blob, server.binding()) }
    }

    override suspend fun clear(expected: PairedServer?): Boolean {
        var cleared = false
        dataStore.edit {
            if (expected == null || it.pairedServer() == expected) {
                it.clear()
                cleared = true
            }
        }
        return cleared
    }
}

private val serverIdKey = stringPreferencesKey("server_id")
private val urlKey = stringPreferencesKey("base_url")
private val deviceIdKey = stringPreferencesKey("device_id")
private val nameKey = stringPreferencesKey("label")
private val tokenKey = stringPreferencesKey("encrypted_device_token")

private fun Preferences.pairedServer(): PairedServer? {
    if (this[tokenKey] == null) return null
    return PairedServer(
        serverId = this[serverIdKey] ?: return null,
        baseUrl = this[urlKey] ?: return null,
        deviceId = this[deviceIdKey] ?: return null,
        displayName = this[nameKey] ?: return null,
    )
}

private fun PairedServer.binding(): ByteArray =
    "$serverId\u0000$baseUrl\u0000$deviceId".toByteArray(Charsets.UTF_8)
