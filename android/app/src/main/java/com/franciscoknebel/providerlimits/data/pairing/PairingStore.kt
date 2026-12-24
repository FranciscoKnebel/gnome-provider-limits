package com.franciscoknebel.providerlimits.data.pairing

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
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
    val deviceName: String? = null,
    val pairedAt: Long? = null,
)

data class PairingState(val server: PairedServer?, val revoked: Boolean = false)

interface PairingStore {
    val pairingState: Flow<PairingState>
    val server: Flow<PairedServer?> get() = pairingState.map { it.server }
    suspend fun save(server: PairedServer, token: String)
    suspend fun readToken(server: PairedServer): String?
    suspend fun clear(expected: PairedServer? = null, revoked: Boolean = false): Boolean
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

    override val pairingState = dataStore.data.map { PairingState(it.pairedServer(), it[revokedKey] == true) }
    val widgetDefaults: Flow<Set<String>> = dataStore.data.map { it[widgetDefaultsKey].orEmpty() }

    suspend fun setWidgetDefault(server: PairedServer, monitorId: String, selected: Boolean) {
        dataStore.edit {
            if (it.pairedServer() != server) return@edit
            val ids = it[widgetDefaultsKey].orEmpty()
            it[widgetDefaultsKey] = if (selected) ids + monitorId else ids - monitorId
        }
    }

    override suspend fun save(server: PairedServer, token: String) {
        val blob = withContext(Dispatchers.IO) { cipher.encrypt(token, server.binding()) }
        dataStore.edit {
            if (it[serverIdKey] != server.serverId) it.remove(widgetDefaultsKey)
            it[serverIdKey] = server.serverId
            it[urlKey] = server.baseUrl
            it[deviceIdKey] = server.deviceId
            it[nameKey] = server.displayName
            it.remove(deviceNameKey)
            it.remove(pairedAtKey)
            server.deviceName?.let { name -> it[deviceNameKey] = name }
            server.pairedAt?.let { date -> it[pairedAtKey] = date }
            it[tokenKey] = blob
            it.remove(revokedKey)
        }
    }

    override suspend fun readToken(server: PairedServer): String? {
        val preferences = dataStore.data.first()
        if (preferences.pairedServer() != server) return null
        val blob = preferences[tokenKey] ?: return null
        return withContext(Dispatchers.IO) { cipher.decrypt(blob, server.binding()) }
    }

    override suspend fun clear(expected: PairedServer?, revoked: Boolean): Boolean {
        var cleared = false
        dataStore.edit {
            if (expected == null || it.pairedServer() == expected) {
                it.clear()
                if (revoked) it[revokedKey] = true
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
private val deviceNameKey = stringPreferencesKey("device_name")
private val pairedAtKey = longPreferencesKey("paired_at")
private val widgetDefaultsKey = stringSetPreferencesKey("widget_defaults")
private val revokedKey = booleanPreferencesKey("device_revoked")
private val tokenKey = stringPreferencesKey("encrypted_device_token")

private fun Preferences.pairedServer(): PairedServer? {
    if (this[tokenKey] == null) return null
    return PairedServer(
        serverId = this[serverIdKey] ?: return null,
        baseUrl = this[urlKey] ?: return null,
        deviceId = this[deviceIdKey] ?: return null,
        displayName = this[nameKey] ?: return null,
        deviceName = this[deviceNameKey],
        pairedAt = this[pairedAtKey],
    )
}

private fun PairedServer.binding(): ByteArray =
    "$serverId\u0000$baseUrl\u0000$deviceId".toByteArray(Charsets.UTF_8)
