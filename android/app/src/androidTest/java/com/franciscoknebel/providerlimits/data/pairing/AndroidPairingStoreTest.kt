package com.franciscoknebel.providerlimits.data.pairing

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidPairingStoreTest {
    @Test
    fun keystoreProtectsTheTokenPersistedInDataStore() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File.createTempFile("keystore-test-", ".preferences_pb", context.cacheDir)
        check(file.delete())
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val preferences = PreferenceDataStoreFactory.create(scope = scope) { file }
        val record = PairedServer("test-server", "http://127.0.0.1:47821", "test-device", "Test desktop")
        val token = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))

        try {
            PreferencesPairingStore(preferences, AesGcmTokenCipher(AndroidDeviceTokenKey::load)).save(record, token)
            val dump = file.readBytes().toString(Charsets.ISO_8859_1)
            assertTrue(dump.contains("encrypted_device_token"))
            assertFalse(dump.contains(token))

            val reloaded = PreferencesPairingStore(preferences, AesGcmTokenCipher(AndroidDeviceTokenKey::load))
            assertTrue(reloaded.readToken(record) == token)
            assertTrue(reloaded.clear())
            assertNull(reloaded.server.first())
            assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains(record.baseUrl))
        } finally {
            scope.cancel()
            file.delete()
        }
    }
}
