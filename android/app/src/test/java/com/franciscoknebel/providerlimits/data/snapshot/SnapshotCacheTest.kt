package com.franciscoknebel.providerlimits.data.snapshot

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.MonitorsResponse
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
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
    fun hiddenMonitorRemovalSurvivesReopeningWithoutLosingBackoff() = runBlocking {
        val hidden = response.monitors.first().id
        useCache {
            it.save(identity, snapshot)
            it.markFailure(identity, SnapshotProblem.RateLimited, 1234L)
            it.removeMonitor(identity.copy(deviceId = "old"), hidden)
            assertEquals(snapshot, it.load(identity))
            it.removeMonitor(identity, hidden)
        }
        useCache {
            val restored = it.readState(identity)
            val filtered = checkNotNull(restored.snapshot)
            assertEquals(response.monitors.drop(1), filtered.response.monitors)
            assertNull(filtered.etag)
            assertEquals(SnapshotProblem.RateLimited, restored.problem)
            assertEquals(1234L, restored.retryUntil)
        }
    }

    @Test
    fun reopensTheSameSnapshotAndPurgesItAfterAnUpgrade() = runBlocking {
        useCache { it.save(identity, snapshot) }
        useCache {
            assertEquals(snapshot, it.load(identity))
            assertNull(it.load(identity.copy(appVersion = "0.2.0")))
            assertNull(it.load(identity))
        }
    }

    @Test
    fun aNewPairingCannotReuseASnapshotEvenWhenTheDeviceIdMatches() = runBlocking {
        val first = identity.copy(pairedAt = 1234L)
        useCache { it.save(first, snapshot) }
        useCache {
            assertEquals(snapshot, it.load(first))
            assertNull(it.load(first.copy(pairedAt = 5678L)))
            assertNull(it.load(first))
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
    fun capIsAppliedToTheEncodedCacheAndAnOversizeSnapshotReplacesOldData() = runBlocking {
        useCache {
            it.save(identity, snapshot)
            assertEquals(snapshot, it.load(identity))
            val large = response.copy(monitors = listOf(response.monitors.first().copy(displayName = "x".repeat(512 * 1024))))
            it.save(identity, snapshot.copy(response = large))
            assertNull(it.load(identity))
            assertTrue(cacheFile.length() < 512L * 1024)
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
