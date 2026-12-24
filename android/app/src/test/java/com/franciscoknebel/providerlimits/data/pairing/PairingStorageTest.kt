package com.franciscoknebel.providerlimits.data.pairing

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import java.io.File
import java.security.GeneralSecurityException
import javax.crypto.KeyGenerator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PairingStorageTest {
    @get:Rule val directory = TemporaryFolder()

    private val server = PairedServer("example-server", "http://127.0.0.1:47821", "first-device", "Desktop")
    private val cipher = AesGcmTokenCipher { key }
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun storesOnlyTheEncryptedTokenAndClearsAllServerDataOnForget() = runBlocking {
        val file = File(directory.root, "paired_server.preferences_pb")
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val store = PreferencesPairingStore(
            PreferenceDataStoreFactory.create(scope = scope) { file },
            cipher,
        )
        val token = testCredential()
        try {
            store.save(server, token)
            assertEquals(server, store.server.first())
            assertTrue(store.readToken(server) == token)
            val dump = file.readBytes().toString(Charsets.ISO_8859_1)
            assertTrue(dump.contains("encrypted_device_token"))
            assertFalse(dump.contains(token))
            assertNull(store.readToken(server.copy(deviceId = "other-device")))
            assertFalse(store.clear(server.copy(deviceId = "other-device")))
            assertTrue(store.clear())
            assertNull(store.server.first())
            assertNull(store.readToken(server))
            assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains(server.baseUrl))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun widgetDefaultsFollowTheDesktopAndAreClearedWhenItIsForgotten() = runBlocking {
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val file = File(directory.root, "paired_server.preferences_pb")
        val store = PreferencesPairingStore(PreferenceDataStoreFactory.create(scope = scope) { file }, cipher)
        val first = server.copy(deviceName = "Test phone", pairedAt = 12_345)
        val repaired = first.copy(deviceId = "replacement", pairedAt = 12_500)
        val other = repaired.copy(serverId = "other")
        try {
            store.save(first, testCredential())
            assertEquals(first, store.server.first())
            store.setWidgetDefault(first, "monitor1", selected = true)
            store.save(repaired, testCredential())
            assertEquals(setOf("monitor1"), store.widgetDefaults.first())
            store.setWidgetDefault(first, "stale", selected = true)
            assertEquals(setOf("monitor1"), store.widgetDefaults.first())

            store.save(other, testCredential())
            assertEquals(emptySet<String>(), store.widgetDefaults.first())
            store.setWidgetDefault(other, "monitor2", selected = true)
            assertTrue(store.clear())
            assertEquals(emptySet<String>(), store.widgetDefaults.first())
            assertNull(store.server.first())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun revocationPersistsWithoutADeviceTokenUntilTheNextSuccessfulPairing() = runBlocking {
        val file = File(directory.root, "paired_server.preferences_pb")
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val saved = PreferencesPairingStore(PreferenceDataStoreFactory.create(scope = scope) { file }, cipher)
        try {
            saved.save(server, testCredential())
            assertTrue(saved.clear(server, revoked = true))
        } finally {
            checkNotNull(scope.coroutineContext[Job]).cancelAndJoin()
        }

        val reopenedScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        try {
            val reopened = PreferencesPairingStore(
                PreferenceDataStoreFactory.create(scope = reopenedScope) { file },
                cipher,
            )
            assertEquals(PairingState(null, revoked = true), reopened.pairingState.first())
            assertNull(reopened.readToken(server))
            val manager = PairingManager(reopened, "Test phone", reopenedScope, exchange = { error("Unexpected pairing") })
            manager.restoreNotice()
            assertEquals(PairingProblem.Revoked, manager.notice.value)

            val replacement = server.copy(deviceId = "replacement")
            reopened.save(replacement, testCredential())
            assertEquals(PairingState(replacement), reopened.pairingState.first())
        } finally {
            checkNotNull(reopenedScope.coroutineContext[Job]).cancelAndJoin()
        }
    }

    @Test
    fun ciphertextRequiresTheCorrectKeyAndServerBinding() {
        val token = testCredential()
        val binding = "server-binding".toByteArray()
        val encrypted = cipher.encrypt(token, binding)
        assertFalse(encrypted == cipher.encrypt(token, binding))
        assertTrue(cipher.decrypt(encrypted, binding) == token)
        assertTrue(runCatching { cipher.decrypt(encrypted, "another-binding".toByteArray()) }
            .exceptionOrNull() is GeneralSecurityException)
        val other = AesGcmTokenCipher { KeyGenerator.getInstance("AES").generateKey() }
        assertTrue(runCatching { other.decrypt(encrypted, binding) }.exceptionOrNull() is GeneralSecurityException)
    }
}
