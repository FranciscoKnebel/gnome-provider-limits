package com.franciscoknebel.providerlimits.data.pairing

import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.DeviceTokenSource
import com.franciscoknebel.providerlimits.data.remote.HttpProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.PairResponse
import com.franciscoknebel.providerlimits.data.remote.PairingPayload
import com.franciscoknebel.providerlimits.data.remote.PairingUriResult
import com.franciscoknebel.providerlimits.data.remote.RemoteOrigin
import com.franciscoknebel.providerlimits.data.remote.apiJson
import com.franciscoknebel.providerlimits.data.remote.hasJsonBody
import com.franciscoknebel.providerlimits.data.remote.parsePairingUri
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotRepository
import java.io.IOException
import java.net.InetAddress
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingManagerTest {
    @Test
    fun confirmedPairingPersistsTheTokenAfterItsScreenStopsObserving() = runBlocking {
        val store = MemoryPairingStore()
        val requestReceived = CompletableDeferred<Unit>()
        val response = CompletableDeferred<ApiResult<PairResponse>>()
        var attempts = 0
        val manager = PairingManager(store, "Test phone", this, exchange = {
            attempts++
            requestReceived.complete(Unit)
            response.await()
        })
        val scanned = payload("http://127.0.0.1:47821")
        val screen = launch {
            manager.startPairing(scanned)
            manager.attempt.collect {}
        }

        withTimeout(2_000) { requestReceived.await() }
        screen.cancelAndJoin()
        assertEquals(PairingAttempt.Exchanging, manager.attempt.value)
        assertNull(store.server.value)
        manager.startPairing(scanned)

        val token = testCredential()
        response.complete(ApiResult.Success(PairResponse(1, scanned.serverId, "Desktop", "device", token), null))
        withTimeout(2_000) { manager.attempt.first { it == PairingAttempt.Idle } }
        val saved = checkNotNull(store.server.value)
        assertTrue(store.readToken(saved) == token)
        assertEquals(1, attempts)
    }

    @Test
    fun failedWidgetCleanupKeepsForgetAvailableForRetry() = runBlocking {
        val store = MemoryPairingStore()
        val server = PairedServer("existing", "http://127.0.0.1:47821", "old-device", "Desktop")
        store.save(server, testCredential())
        var storageAvailable = false
        val manager = PairingManager(store, "Test phone", this, ::exchange, forgetPairing = {
            if (!storageAvailable) throw IOException()
            store.clear()
        })
        manager.forget()
        assertEquals(PairingProblem.StorageError, manager.notice.value)
        assertEquals(server, store.server.value)
        storageAvailable = true
        manager.forget()
        assertNull(store.server.value)
        assertNull(manager.notice.value)
    }

    @Test
    fun failedRepairPreservesThePreviousCredentialAndSuccessReplacesIt() = runBlocking {
        val store = MemoryPairingStore()
        val previous = PairedServer("previous", "http://127.0.0.1:47821", "old-device", "Old")
        val previousToken = testCredential()
        store.save(previous, previousToken)
        var reply: ApiResult<PairResponse> = ApiResult.Failure(ApiFailure.Network)
        var forgotten = false
        val manager = PairingManager(store, "Test phone", this, exchange = { reply }, nowMillis = { 12_345L },
            forgetPairing = { forgotten = true; store.clear() })
        val payload = payload("http://127.0.0.1:47821")

        assertEquals(PairingProblem.Unreachable, manager.pair(payload))
        assertEquals(previous, store.server.value)
        assertTrue(store.readToken(previous) == previousToken)

        val newToken = testCredential()
        reply = ApiResult.Success(PairResponse(1, "different", "New", "new-device", newToken), null)
        assertEquals(PairingProblem.InvalidQr, manager.pair(payload))
        assertEquals(previous, store.server.value)

        val response = PairResponse(1, payload.serverId, "New", "new-device", newToken)
        reply = ApiResult.Success(response, null)
        assertNull(manager.pair(payload))
        val saved = checkNotNull(store.server.value)
        assertEquals("new-device", saved.deviceId)
        assertEquals("Test phone", saved.deviceName)
        assertEquals(12_345L, saved.pairedAt)
        assertTrue(store.readToken(saved) == newToken)
        assertTrue(!forgotten)
        manager.forget()
        assertTrue(forgotten)
        assertNull(store.server.value)
        assertNull(store.readToken(saved))
    }

    @Test
    fun staleRevocationCannotClearAReplacementPairing() = runBlocking {
        val store = MemoryPairingStore()
        val manager = PairingManager(store, "Test phone", this, ::exchange)
        val previous = PairedServer("server", "http://127.0.0.1:47821", "old-device", "Desktop")
        val replacement = previous.copy(deviceId = "new-device")
        store.save(previous, testCredential())
        store.save(replacement, testCredential())
        manager.revoke(previous)
        assertEquals(replacement, store.server.value)
        assertNull(manager.notice.value)
        manager.revoke(replacement)
        assertNull(store.server.value)
        assertEquals(PairingProblem.Revoked, manager.notice.value)
    }

    @Test
    fun repairUsesOnlyTheConfirmedOriginAndNeverReadsThePreviousToken() = runBlocking {
        MockWebServer().use { desktop ->
            desktop.start()
            val store = MemoryPairingStore()
            val previous = PairedServer("previous", "http://127.0.0.1:47821", "old-device", "Old")
            store.save(previous, testCredential())
            val manager = PairingManager(store, "Test phone", this, ::exchange)
            val scanned = payload(desktop.url("/").toString())
            assertEquals(0, desktop.requestCount)
            val token = testCredential()
            val response = PairResponse(1, scanned.serverId, "New", "new-device", token)
            desktop.enqueue(MockResponse.Builder().body(apiJson.encodeToString(PairResponse.serializer(), response)).build())
            assertNull(manager.pair(scanned))
            assertEquals(0, store.tokenReads)
            assertEquals(1, desktop.requestCount)
            val sent = desktop.takeRequest()
            assertEquals("POST", sent.method)
            assertEquals("/api/v1/pair", sent.target)
            assertTrue(sent.headers["Authorization"] == null)
            val expected = buildJsonObject {
                put("code", scanned.code)
                put("deviceName", "Test phone")
                put("appVersion", "1.0")
                put("platform", "android")
            }
            assertTrue(sent.hasJsonBody(expected))
            val replacement = checkNotNull(store.server.value)
            assertEquals(scanned.origin.toString(), replacement.baseUrl)
            assertTrue(store.readToken(replacement) == token)
        }
    }

    @Test
    fun secureStoreFailureDoesNotSendARequest() = runBlocking {
        MockWebServer().use { desktop ->
            desktop.start()
            val api = HttpProviderLimitsApi(
                checkNotNull(RemoteOrigin.parse(desktop.url("/").toString())),
                tokenSource = DeviceTokenSource { throw java.io.IOException("storage unavailable") },
            )
            assertEquals(
                ApiResult.Failure(ApiFailure.CredentialUnavailable),
                api.info(),
            )
            assertEquals(0, desktop.requestCount)
        }
    }

    @Test
    fun pairsOnlyOnSuccessAndReportsDistinctServerErrors() = runBlocking {
        MockWebServer().use { desktop ->
            desktop.start()
            val store = MemoryPairingStore()
            val manager = PairingManager(store, "Test phone", this, ::exchange)
            val scanned = payload(desktop.url("/").toString())
            val cases = listOf(
                400 to PairingProblem.InvalidQr,
                409 to PairingProblem.DeviceLimit,
                410 to PairingProblem.ExpiredQr,
                500 to PairingProblem.ServerError,
            )
            for ((status, expected) in cases) {
                desktop.enqueue(MockResponse.Builder().code(status).build())
                assertEquals(expected, manager.pair(scanned))
                assertNull(store.server.value)
            }
            val version = MockResponse.Builder().body(
                """{"apiVersion":2,"serverId":"server","serverName":"Desktop","deviceId":"device","deviceToken":"unused"}""",
            ).build()
            desktop.enqueue(version)
            assertEquals(PairingProblem.IncompatibleVersion, manager.pair(scanned))

            val record = PairedServer("server", scanned.origin.toString(), "device", "Desktop")
            store.save(record, testCredential())
            desktop.enqueue(MockResponse.Builder().body(
                """{"apiVersion":2,"serverTime":0,"lastRefreshAt":null,"extensionVersion":"2","startedAt":0}""",
            ).build())
            assertEquals(
                ApiResult.Failure(ApiFailure.UnsupportedVersion),
                HttpProviderLimitsApi(scanned.origin) { store.readToken(record) }.info(),
            )
            assertEquals(6, desktop.requestCount)
        }
    }

    @Test
    fun warnsForPublicAndMixedDnsResultsAndAllowsPrivateAndTailscaleAddresses() = runBlocking {
        val origin = checkNotNull(RemoteOrigin.parse("http://example.invalid:47821"))
        fun ip(vararg bytes: Int): InetAddress =
            InetAddress.getByAddress(bytes.map(Int::toByte).toByteArray())
        val private = ip(192, 168, 2, 10)
        val vpn = ip(100, 64, 12, 10)
        val publicExample = ip(192, 0, 2, 10)
        assertFalse(requiresNetworkWarning(origin) { arrayOf(private, vpn) })
        assertTrue(requiresNetworkWarning(origin) { arrayOf(private, publicExample) })
        assertTrue(requiresNetworkWarning(origin) { emptyArray() })
    }

    private suspend fun exchange(payload: PairingPayload) =
        SnapshotRepository.exchangePairingCode(payload, "Test phone", "1.0")

    private fun payload(url: String): PairingPayload {
        val encoded = URLEncoder.encode(url, Charsets.UTF_8.name())
        val result = parsePairingUri(
            "providerlimits://pair?v=1&url=$encoded&code=${testCredential()}&server=server&name=Desktop",
        )
        return (result as PairingUriResult.Valid).payload
    }
}

private class MemoryPairingStore : PairingStore {
    override val server = MutableStateFlow<PairedServer?>(null)
    override val pairingState = MutableStateFlow(PairingState(null))
    private var token: String? = null
    var tokenReads = 0

    override suspend fun save(server: PairedServer, token: String) {
        this.token = token
        this.server.value = server
        pairingState.value = PairingState(server)
    }

    override suspend fun readToken(server: PairedServer): String? {
        tokenReads++
        return token.takeIf { this.server.value == server }
    }

    override suspend fun clear(expected: PairedServer?, revoked: Boolean): Boolean {
        if (expected != null && expected != server.value) return false
        token = null
        server.value = null
        pairingState.value = PairingState(null, revoked)
        return true
    }
}

internal fun testCredential(): String =
    Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))
