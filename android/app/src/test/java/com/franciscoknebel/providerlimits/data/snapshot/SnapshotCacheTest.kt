package com.franciscoknebel.providerlimits.data.snapshot

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingState
import com.franciscoknebel.providerlimits.data.pairing.testCredential
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.HttpProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.RemoteOrigin
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorsResponse
import com.franciscoknebel.providerlimits.data.remote.apiJson
import com.franciscoknebel.providerlimits.widgets.WidgetConfiguration
import com.franciscoknebel.providerlimits.widgets.WidgetSnapshot
import com.franciscoknebel.providerlimits.widgets.widgetSnapshot
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SnapshotCacheTest {
    @get:Rule val directory = TemporaryFolder()

    private val identity = SnapshotIdentity("server", "http://127.0.0.1:47821", "device", "0.1.0")
    private val response = ContractFixtures.decode("usage", MonitorsResponse.serializer())
    private val snapshot = UsageSnapshot(response, response.serverTime, 50, "etag")

    @Test
    fun removalOnlyChangesTheMatchingSnapshotAndPreservesBackoff() = runBlocking {
        val current = identity.copy(pairedAt = 2_000L)
        val hidden = response.monitors.first().id
        val retryUntil = snapshot.fetchedAt + 30_000
        val saved = StoredUsage(snapshot, SnapshotProblem.RateLimited, retryUntil)
        val filtered = snapshot.copy(response = response.copy(monitors = response.monitors.drop(1)), etag = null)
        val expected = saved.copy(snapshot = filtered)
        useCache { preferences ->
            for (cache in listOf(preferences, TestSnapshotCache())) {
                cache.save(current, snapshot)
                cache.markFailure(current, SnapshotProblem.RateLimited, retryUntil)
                cache.removeMonitor(current.copy(deviceId = "old"), hidden)
                cache.removeMonitor(current.copy(pairedAt = 1_000L), hidden)
                assertEquals(saved, cache.readState(current))
                cache.removeMonitor(current, "unknown")
                assertEquals(saved, cache.readState(current))
                cache.removeMonitor(current, hidden)
                assertEquals(expected, cache.readState(current))
            }
        }
        useCache { assertEquals(expected, it.readState(current)) }
    }

    @Test
    fun detail404KeepsTheHiddenMonitorOutOfTheOfflineAppAndWidget() = runBlocking {
        val visible = response.monitors.first()
        val hidden = visible.copy(id = "hidden")
        val saved = snapshot.copy(
            response = response.copy(monitors = listOf(visible, hidden)),
            fetchedAt = snapshot.fetchedAt - 4_000,
            etag = SnapshotHarness.firstTag,
        )
        val filtered = saved.copy(response = response.copy(monitors = listOf(visible)), etag = null)
        val failed = UsageState.Stale(saved, 4_000, SnapshotProblem.ServerError)
        val stale = failed.copy(snapshot = filtered)

        MockWebServer().use { desktop ->
            desktop.start()
            val server = PairedServer("server", desktop.url("/").toString().trimEnd('/'), "device", "Desktop")
            val key = SnapshotIdentity(server, identity.appVersion)
            desktop.enqueue(MockResponse.Builder().code(503).build())
            desktop.enqueue(MockResponse.Builder().code(404).build())
            useCache { cache ->
                cache.save(key, saved)
                withRepository(server, cache) { repository ->
                    repository.setVisible(true)
                    val result = withTimeout(5_000) {
                        repository.state.first { it.usage == failed }
                        repository.selectMonitor(hidden.id)
                        repository.state.first { it.detail?.problem == SnapshotProblem.NotFound }
                    }
                    assertEquals(stale, result.usage)
                    assertNull(result.detail?.summary)
                }
            }
            useCache { cache ->
                val stored = cache.readState(key)
                assertEquals(StoredUsage(filtered, SnapshotProblem.ServerError), stored)
                val config = WidgetConfiguration(server.serverId, server.deviceId, listOf(hidden.id, visible.id))
                val widget = widgetSnapshot(
                    config, PairingState(server), stored, snapshot.fetchedAt,
                ) as WidgetSnapshot.Monitors
                assertTrue(widget.stale)
                assertEquals(listOf(visible.id), widget.rows.map { it.id })
                withRepository(server, cache) { reopened ->
                    val restored = withTimeout(5_000) { reopened.state.first { it.usage != UsageState.Loading } }
                    assertEquals(stale, restored.usage)
                }
            }
            assertEquals(2, desktop.requestCount)
        }
    }

    @Test
    fun reopensTheSameSnapshotAndPurgesItAfterAnUpgrade() = runBlocking {
        useCache { it.save(identity, snapshot) }
        useCache {
            assertEquals(snapshot, it.loadState(identity).snapshot)
            assertNull(it.loadState(identity.copy(appVersion = "0.2.0")).snapshot)
            assertNull(it.loadState(identity).snapshot)
        }
    }

    @Test
    fun aNewPairingCannotReuseASnapshotEvenWhenTheDeviceIdMatches() = runBlocking {
        val first = identity.copy(pairedAt = 1234L)
        useCache { it.save(first, snapshot) }
        useCache {
            assertEquals(snapshot, it.loadState(first).snapshot)
            assertNull(it.loadState(first.copy(pairedAt = 5678L)).snapshot)
            assertNull(it.loadState(first).snapshot)
        }
    }

    @Test
    fun failureAndRetryDeadlineSurviveReopeningWithTheLastSnapshot() = runBlocking {
        val retryUntil = snapshot.fetchedAt + 35_000
        useCache {
            it.save(identity, snapshot)
            it.markFailure(identity, SnapshotProblem.RateLimited, retryUntil)
        }
        useCache {
            assertEquals(StoredUsage(), it.readState(identity.copy(deviceId = "old-device")))
            assertEquals(StoredUsage(snapshot, SnapshotProblem.RateLimited, retryUntil), it.readState(identity))
            it.save(identity, snapshot)
            assertEquals(StoredUsage(snapshot), it.readState(identity))
        }
    }

    @Test
    fun slowErrorDetailsCannotDelayRevocationOrBackoffPastTheWidgetDeadline() = runBlocking {
        MockWebServer().use { desktop ->
            desktop.start()
            val server = PairedServer("server", desktop.url("/").toString().trimEnd('/'), "device", "Desktop")
            val key = SnapshotIdentity(server, identity.appVersion)
            fun slowError(status: Int) = MockResponse.Builder().code(status)
                .addHeader("Retry-After", "30").body("{}").bodyDelay(6, TimeUnit.SECONDS).build()
            desktop.enqueue(slowError(401))
            desktop.enqueue(slowError(429))
            useCache { cache ->
                cache.save(key, snapshot)
                val revoked = mutableListOf<PairedServer>()
                withRepository(server, cache, revoke = { revoked.add(it) }) { repository ->
                    assertEquals(WidgetRefreshResult.Completed, repository.refreshForWidget())
                    assertEquals(UsageState.Unauthorized, repository.state.value.usage)
                    assertEquals(listOf(server), revoked)
                    assertNull(cache.readState(key).snapshot)
                }
                withRepository(server, cache) { repository ->
                    assertEquals(WidgetRefreshResult.Retry, repository.refreshForWidget())
                    assertEquals(SnapshotProblem.RateLimited, cache.readState(key).problem)
                    assertEquals(snapshot.fetchedAt + 30_000, cache.readState(key).retryUntil)
                }
            }
            useCache { cache ->
                withRepository(server, cache) { repository ->
                    assertEquals(WidgetRefreshResult.Retry, repository.refreshForWidget())
                    assertEquals(2, desktop.requestCount)
                }
            }
        }
    }

    @Test
    fun invalidSavedMonitorsCannotReappearOnAnOfflineWidget() = runBlocking {
        val invalid = response.monitors.first().copy(status = MonitorStatus.Pending)
        useCache {
            it.save(identity, snapshot.copy(response = response.copy(monitors = listOf(invalid))))
            it.markFailure(identity, SnapshotProblem.RateLimited, 1234L)
        }
        useCache {
            assertNull(it.readState(identity).snapshot)
            assertEquals(StoredUsage(null, SnapshotProblem.RateLimited, 1234L), it.loadState(identity))
        }
    }

    @Test
    fun invalidUsageLeavesTheLastGoodWidgetReadingStale() = runBlocking {
        MockWebServer().use { desktop ->
            desktop.start()
            val server = PairedServer("server", desktop.url("/").toString().trimEnd('/'), "device", "Desktop")
            val key = SnapshotIdentity(server, identity.appVersion)
            val usage = ContractFixtures.read("usage")
            useCache { cache ->
                withRepository(server, cache) { repository ->
                    desktop.enqueue(MockResponse.Builder().body(usage).build())
                    assertEquals(WidgetRefreshResult.Read, repository.refreshForWidget())
                    val saved = checkNotNull(cache.readState(key).snapshot)
                    val invalidValues = listOf("-5", "105", "95").map { usage.replaceFirst("42.5", it) }
                    val invalidTime = usage.replaceFirst(response.serverTime.toString(), "-1")
                    val quotedTime = usage.replaceFirst(response.serverTime.toString(), "\"123\"")
                    val pending = usage.replaceFirst("\"status\": \"ok\"", "\"status\": \"pending\"")
                    val disabled = pending.replaceFirst("\"pending\"", "\"disabled\"")
                        .replaceFirst("\"enabled\": true", "\"enabled\": false")
                    val malformed = listOf(
                        usage.replaceFirst(response.serverTime.toString(), "1e"),
                        usage.replaceFirst(response.serverTime.toString(), "18446744073709551616"),
                        usage.replaceFirst("\"apiVersion\": 1", "\"apiVersion\": 18446744073709551617"),
                        usage.replaceFirst("\"enabled\": true", "\"enabled\": TRUE"),
                    )
                    for (invalid in invalidValues + malformed + listOf(invalidTime, quotedTime, pending, disabled)) {
                        desktop.enqueue(MockResponse.Builder().body(invalid).build())
                        assertEquals(WidgetRefreshResult.Completed, repository.refreshForWidget())
                        assertTrue(repository.state.value.usage is UsageState.Stale)
                        assertEquals(StoredUsage(saved, SnapshotProblem.InvalidResponse), cache.readState(key))
                    }
                }
            }
        }
    }

    @Test
    fun oversizedUsageReachesTheAppButWidgetsShowAnActionableErrorUntilRecovery() = runBlocking {
        val first = response.monitors.first()
        val large = response.copy(monitors = List(1_400) { first.copy(id = "monitor-$it") })
        val body = apiJson.encodeToString(MonitorsResponse.serializer(), large)
        assertTrue(body.toByteArray().size in (512 * 1024 + 1)..(1024 * 1024))

        MockWebServer().use { desktop ->
            desktop.start()
            val server = PairedServer("server", desktop.url("/").toString().trimEnd('/'), "device", "Desktop")
            val key = SnapshotIdentity(server, identity.appVersion)
            useCache { cache ->
                cache.save(key, snapshot)
                desktop.enqueue(MockResponse.Builder().body(body).build())
                withRepository(server, cache) { repository ->
                    assertEquals(WidgetRefreshResult.Completed, repository.refreshForWidget())
                    assertEquals(large, repository.state.value.usage.snapshot?.response)
                }
                assertTrue(cacheFile.length() < 512L * 1024)
            }
            useCache { cache ->
                val config = WidgetConfiguration(server.serverId, server.deviceId, listOf(first.id))
                val state = widgetSnapshot(config, PairingState(server), cache.readState(key), snapshot.fetchedAt)
                assertEquals(WidgetSnapshot.Unavailable(SnapshotProblem.SnapshotTooLarge), state)
                desktop.enqueue(MockResponse.Builder().body(ContractFixtures.read("usage")).build())
                withRepository(server, cache) { repository ->
                    assertEquals(WidgetRefreshResult.Read, repository.refreshForWidget())
                    assertEquals(StoredUsage(snapshot.copy(clockSkewMillis = 0, etag = null)), cache.readState(key))
                }
            }
        }
    }

    private suspend fun withRepository(
        server: PairedServer,
        cache: SnapshotCache,
        revoke: suspend (PairedServer) -> Unit = { error("Unexpected revocation") },
        test: suspend (SnapshotRepository) -> Unit,
    ) {
        val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        try {
            val api = HttpProviderLimitsApi(checkNotNull(RemoteOrigin.parse(server.baseUrl))) { testCredential() }
            val repository = SnapshotRepository(
                scope, flowOf(server), { api }, revoke, cache, identity.appVersion,
                object : SnapshotClock {
                    override fun wallTime() = snapshot.fetchedAt
                    override fun monotonicTime() = 0L
                },
            )
            test(repository)
        } finally {
            checkNotNull(scope.coroutineContext[Job]).cancelAndJoin()
        }
    }

    private val cacheFile get() = File(directory.root, "usage_snapshot.preferences_pb")

    private suspend fun useCache(block: suspend (PreferencesSnapshotCache) -> Unit) {
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val cache = PreferencesSnapshotCache(PreferenceDataStoreFactory.create(scope = scope) { cacheFile })
        try {
            block(cache)
        } finally {
            checkNotNull(scope.coroutineContext[Job]).cancelAndJoin()
        }
    }
}
