package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.ApiErrorCode
import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.FakeProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.InfoResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorsResponse
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SnapshotRepositoryTest {
    @Test
    fun noNetworkBeforeVisibilityAndGoodResponsesMoveFromLoadingToReadyToEmpty() = runTest {
        val h = Harness(this)
        runCurrent()
        assertEquals(UsageState.Loading, h.state.usage)
        assertEquals(0, h.api.validators.size)

        h.repository.setVisible(true)
        runCurrent()
        val ready = h.state.usage as UsageState.Ready
        assertEquals(usage.monitors, ready.snapshot.response.monitors)
        assertEquals(2_000L, ready.snapshot.clockSkewMillis)
        assertEquals(8_000L, ready.snapshot.untilReset(usage.serverTime + 10_000L, h.clock.wallTime() + 2_000L))
        assertEquals(ready.snapshot, h.cache.entry?.second)

        h.api.result = ApiResult.Success(usage.copy(monitors = emptyList()), null)
        h.repository.refresh()
        runCurrent()
        assertTrue(h.state.usage is UsageState.Empty)
        assertEquals(2, h.api.validators.size)
    }

    @Test
    fun settingsLoadsServerInfoAndAnUnauthorizedReadClearsTheSession() = runTest {
        val h = Harness(this)
        val info = ContractFixtures.decode("info", InfoResponse.serializer())
        h.api.about = ApiResult.Success(info, null)
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(0, h.api.infoReads)

        h.repository.setSettingsVisible(true)
        runCurrent()
        assertEquals(1, h.api.infoReads)
        assertEquals(info, h.state.info)
        h.repository.setSettingsVisible(false)
        runCurrent()

        val finishClear = CompletableDeferred<Unit>()
        h.cache.beforeClear = { finishClear.await() }
        h.api.about = ApiResult.Failure(ApiFailure.Http(401, HttpFailureKind.RePair, ApiErrorCode.Unauthorized, null))
        h.repository.setSettingsVisible(true)
        runCurrent()
        assertEquals(UsageState.Unauthorized, h.state.usage)
        h.repository.setSettingsVisible(false)
        runCurrent()
        finishClear.complete(Unit)
        runCurrent()
        assertEquals(listOf(firstServer), h.revoked)
        assertNull(h.state.info)
        assertNull(h.cache.entry)
    }

    @Test
    fun errorsWithoutSavedDataDistinguishUnreachableAndServerErrors() = runTest {
        val h = Harness(this)
        h.api.result = ApiResult.Failure(ApiFailure.Timeout)
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(UsageState.Unreachable(SnapshotProblem.TimedOut), h.state.usage)

        h.api.result = ApiResult.Failure(ApiFailure.InvalidResponse)
        h.repository.refresh()
        runCurrent()
        assertEquals(UsageState.ServerError(SnapshotProblem.InvalidResponse), h.state.usage)

        h.api.result = ApiResult.Failure(ApiFailure.UnsupportedVersion)
        h.repository.refresh()
        runCurrent()
        assertEquals(UsageState.ServerError(SnapshotProblem.IncompatibleVersion), h.state.usage)

        h.api.result = ApiResult.Failure(ApiFailure.Http(503, HttpFailureKind.ServerError, null, null))
        h.repository.refresh()
        runCurrent()
        assertEquals(UsageState.ServerError(SnapshotProblem.ServerError), h.state.usage)
    }

    @Test
    fun offlineStartKeepsCacheAnd304KeepsTheOriginalClockOffset() = runTest {
        val h = Harness(this)
        val saved = UsageSnapshot(usage, h.clock.wallTime() - 9_000, 1_200, firstTag)
        h.cache.entry = SnapshotIdentity(firstServer, appVersion) to saved
        runCurrent()
        assertEquals(UsageState.Stale(saved, 9_000), h.state.usage)

        h.api.result = ApiResult.Failure(ApiFailure.Network)
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(UsageState.Stale(saved, 9_000, SnapshotProblem.Unreachable), h.state.usage)

        advanceTimeBy(1_000)
        h.api.result = ApiResult.NotModified(secondTag)
        h.repository.refresh()
        runCurrent()
        val revalidated = (h.state.usage as UsageState.Ready).snapshot
        assertEquals(usage, revalidated.response)
        assertEquals(saved.clockSkewMillis, revalidated.clockSkewMillis)
        assertEquals(h.clock.wallTime(), revalidated.fetchedAt)
        assertEquals(secondTag, revalidated.etag)
        assertEquals(listOf(firstTag, firstTag), h.api.validators)
    }

    @Test
    fun revocationDropsTheSnapshotAndDoesNotRetryAfterForegroundOrRefresh() = runTest {
        val h = Harness(this)
        h.repository.setVisible(true)
        runCurrent()
        assertTrue(h.state.usage is UsageState.Ready)
        h.api.result = ApiResult.Failure(ApiFailure.Http(401, HttpFailureKind.RePair, ApiErrorCode.Unauthorized, null))

        h.repository.refresh()
        runCurrent()
        assertEquals(UsageState.Unauthorized, h.state.usage)
        assertNull(h.state.server)
        assertNull(h.cache.entry)
        assertEquals(listOf(firstServer), h.revoked)

        h.repository.setVisible(false)
        runCurrent()
        h.repository.setVisible(true)
        runCurrent()
        h.repository.refresh()
        advanceTimeBy(300_000)
        runCurrent()
        assertEquals(2, h.api.validators.size)
    }

    @Test
    fun replacingDeviceCancelsRequestsAndNeverShowsItsPreviousSnapshot() = runTest {
        val h = Harness(this)
        h.repository.setVisible(true)
        runCurrent()
        assertTrue(h.state.usage is UsageState.Ready)
        val pending = CompletableDeferred<ApiResult<UsageResponse>>()
        h.api.usageOverride = { pending.await() }
        h.repository.refresh()
        runCurrent()
        assertTrue(h.state.refreshing)
        val replacement = firstServer.copy(deviceId = "replacement")
        h.alternate.result = ApiResult.Failure(ApiFailure.Network)
        h.servers.value = replacement
        runCurrent()
        pending.complete(ApiResult.Success(usage, firstTag))
        runCurrent()

        assertEquals(replacement, h.state.server)
        assertEquals(UsageState.Unreachable(SnapshotProblem.Unreachable), h.state.usage)
        assertNull(h.cache.entry)
        assertEquals(listOf(null), h.alternate.validators)

        h.alternate.result = ApiResult.Success(usage, secondTag)
        h.repository.refresh()
        runCurrent()
        assertEquals(SnapshotIdentity(replacement, appVersion), h.cache.entry?.first)
        h.servers.value = null
        runCurrent()
        assertNull(h.cache.entry)
        assertNull(h.state.usage.snapshot)
    }

    @Test
    fun retryAfterSurvivesManualRefreshAndResumingBeforeTheDeadline() = runTest {
        val h = Harness(this)
        h.api.result = ApiResult.Failure(ApiFailure.Http(429, HttpFailureKind.RateLimited, ApiErrorCode.RateLimited, 45))
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(UsageState.ServerError(SnapshotProblem.RateLimited), h.state.usage)

        h.repository.refresh()
        h.repository.setVisible(false)
        runCurrent()
        advanceTimeBy(20_000)
        h.repository.setVisible(true)
        runCurrent()
        h.repository.refresh()
        advanceTimeBy(24_999)
        runCurrent()
        assertEquals(1, h.api.validators.size)

        h.api.result = ApiResult.Success(usage, firstTag)
        advanceTimeBy(1)
        runCurrent()
        assertEquals(2, h.api.validators.size)
        assertTrue(h.state.usage is UsageState.Ready)
    }

    @Test
    fun pollingUsesTheConfiguredIntervalAndPausesInTheBackground() = runTest {
        val h = Harness(this)
        h.repository.setVisible(true)
        runCurrent()
        advanceTimeBy(29_999)
        runCurrent()
        assertEquals(1, h.api.validators.size)
        advanceTimeBy(1)
        runCurrent()
        assertEquals(2, h.api.validators.size)

        h.repository.setVisible(false)
        runCurrent()
        h.repository.refresh()
        advanceTimeBy(120_000)
        runCurrent()
        assertEquals(2, h.api.validators.size)

        h.repository.setPollInterval(1)
        assertEquals(15, h.repository.pollIntervalSeconds.value)
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(3, h.api.validators.size)
        advanceTimeBy(15_000)
        runCurrent()
        assertEquals(4, h.api.validators.size)
        h.repository.setPollInterval(900)
        assertEquals(300, h.repository.pollIntervalSeconds.value)
        assertFalse(h.state.refreshing)
    }

    @Test
    fun detailUsesTheListSummaryWhileLoadingAndHidesThatSummaryOn404() = runTest {
        val h = Harness(this)
        h.repository.setVisible(true)
        runCurrent()
        val summary = usage.monitors.first()
        val pending = CompletableDeferred<ApiResult<MonitorResponse>>()
        h.api.detailOverride = { pending.await() }
        h.repository.selectMonitor(summary.id)
        runCurrent()
        val loading = checkNotNull(h.state.detail)
        assertEquals(summary, loading.summary)
        assertTrue(loading.loading)

        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        pending.complete(ApiResult.Success(detail, null))
        runCurrent()
        assertEquals(detail.monitor, h.state.detail?.monitor)
        assertEquals(listOf(summary.id), h.api.requestedDetails)

        h.api.detailOverride = {
            ApiResult.Failure(ApiFailure.Http(404, HttpFailureKind.NotFound, ApiErrorCode.NotFound, null))
        }
        h.repository.refresh()
        runCurrent()
        assertEquals(SnapshotProblem.NotFound, h.state.detail?.problem)
        assertNull(h.state.detail?.summary)
        assertNull(h.state.detail?.monitor)
        h.repository.selectMonitor(null)
        runCurrent()
        assertNull(h.state.detail)
    }

    @Test
    fun aMonitorRemovedFromUsageDoesNotKeepItsDetailAfterAReadFailure() = runTest {
        val h = Harness(this)
        val response = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(response, null) }
        h.repository.setVisible(true)
        runCurrent()
        h.repository.selectMonitor(response.monitor.id)
        runCurrent()
        assertEquals(response.monitor, h.state.detail?.monitor)

        h.api.result = ApiResult.Success(usage.copy(monitors = emptyList()), null)
        h.api.detailOverride = { ApiResult.Failure(ApiFailure.Network) }
        h.repository.refresh()
        runCurrent()
        assertNull(h.state.detail?.monitor)
        assertNull(h.state.detail?.summary)

        h.api.result = ApiResult.Success(usage, firstTag)
        h.api.detailOverride = { ApiResult.Success(response, null) }
        h.repository.refresh()
        runCurrent()
        assertEquals(response.monitor, h.state.detail?.monitor)
    }

    @Test
    fun detailRefreshKeepsDataAndReportsAnHttpConflict() = runTest {
        val h = Harness(this)
        val response = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(response, null) }
        h.repository.setVisible(true)
        runCurrent()
        h.repository.selectMonitor(response.monitor.id)
        runCurrent()
        assertEquals(response.serverTime - h.clock.wallTime(), h.state.detail?.clockSkewMillis)

        val pending = CompletableDeferred<ApiResult<MonitorResponse>>()
        h.api.detailOverride = { pending.await() }
        h.repository.refresh()
        runCurrent()
        assertEquals(response.monitor, h.state.detail?.monitor)
        assertEquals(true, h.state.detail?.refreshing)

        pending.complete(ApiResult.Failure(ApiFailure.Http(409, HttpFailureKind.DeviceLimit, null, null)))
        runCurrent()
        assertEquals(SnapshotProblem.AlreadyRefreshing, h.state.detail?.problem)
        assertEquals(response.monitor, h.state.detail?.monitor)
        assertEquals(false, h.state.detail?.refreshing)
    }

    @Test
    fun scheduledPollingRecoversTheOpenDetailAfterANetworkFailure() = runTest {
        val h = Harness(this)
        val id = usage.monitors.first().id
        h.repository.setVisible(true)
        runCurrent()
        h.api.detailOverride = { ApiResult.Failure(ApiFailure.Network) }
        h.repository.selectMonitor(id)
        runCurrent()
        assertEquals(SnapshotProblem.Unreachable, h.state.detail?.problem)

        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(detail, null) }
        advanceTimeBy(29_999)
        runCurrent()
        assertEquals(listOf(id), h.api.requestedDetails)

        advanceTimeBy(1)
        runCurrent()
        assertEquals(listOf(id, id), h.api.requestedDetails)
        assertEquals(detail.monitor, h.state.detail?.monitor)
        assertNull(h.state.detail?.problem)

        h.repository.selectMonitor(null)
        runCurrent()
        advanceTimeBy(30_000)
        runCurrent()
        assertEquals(listOf(id, id), h.api.requestedDetails)
    }

    @Test
    fun scheduledDetailRefreshHonorsRetryAfterWithoutLosingTheSelection() = runTest {
        val h = Harness(this)
        val id = usage.monitors.first().id
        h.repository.setVisible(true)
        runCurrent()
        h.api.detailOverride = {
            ApiResult.Failure(ApiFailure.Http(429, HttpFailureKind.RateLimited, ApiErrorCode.RateLimited, 45))
        }
        h.repository.selectMonitor(id)
        runCurrent()
        assertEquals(SnapshotProblem.RateLimited, h.state.detail?.problem)

        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(detail, null) }
        advanceTimeBy(44_999)
        runCurrent()
        assertEquals(listOf(id), h.api.requestedDetails)
        assertEquals(1, h.api.validators.size)

        advanceTimeBy(1)
        runCurrent()
        assertEquals(listOf(id, id), h.api.requestedDetails)
        assertEquals(2, h.api.validators.size)
        assertEquals(detail.monitor, h.state.detail?.monitor)
        assertNull(h.state.detail?.problem)
    }

    private class Harness(scope: TestScope) {
        val servers = MutableStateFlow<PairedServer?>(firstServer)
        val api = RecordingApi()
        val alternate = RecordingApi()
        val cache = TestCache()
        val revoked = mutableListOf<PairedServer>()
        val clock = object : SnapshotClock {
            override fun wallTime() = usage.serverTime - 2_000 + scope.currentTime
            override fun monotonicTime() = scope.currentTime
        }
        val repository = SnapshotRepository(
            scope.backgroundScope,
            servers,
            { if (it == firstServer) api else alternate },
            {
                revoked += it
                servers.value = null
            },
            cache,
            appVersion,
            clock,
        )
        val state get() = repository.state.value
    }

    private class RecordingApi : ProviderLimitsApi by FakeProviderLimitsApi() {
        var result: ApiResult<UsageResponse> = ApiResult.Success(usage, firstTag)
        var about: ApiResult<InfoResponse> = ApiResult.Failure(ApiFailure.InvalidResponse)
        var infoReads = 0
        val validators = mutableListOf<String?>()
        val requestedDetails = mutableListOf<String>()
        var usageOverride: (suspend () -> ApiResult<UsageResponse>)? = null
        var detailOverride: (suspend () -> ApiResult<MonitorResponse>)? = null
        override suspend fun info(etag: String?): ApiResult<InfoResponse> {
            infoReads++
            return about
        }

        override suspend fun usage(etag: String?): ApiResult<UsageResponse> {
            validators += etag
            return usageOverride?.invoke() ?: result
        }

        override suspend fun monitor(id: String, etag: String?): ApiResult<MonitorResponse> {
            requestedDetails += id
            return detailOverride?.invoke() ?: ApiResult.Failure(ApiFailure.InvalidResponse)
        }

    }

    private class TestCache : SnapshotCache {
        var entry: Pair<SnapshotIdentity, UsageSnapshot>? = null
        var beforeClear: suspend () -> Unit = {}

        override suspend fun load(identity: SnapshotIdentity): UsageSnapshot? {
            if (entry?.first != identity) entry = null
            return entry?.second
        }

        override suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot) {
            entry = identity to snapshot
        }

        override suspend fun clear() {
            beforeClear()
            entry = null
        }
    }

    private companion object {
        val usage = ContractFixtures.decode("usage", MonitorsResponse.serializer())
        val firstServer = PairedServer("test-server", "http://127.0.0.1:47821", "first", "Desktop")
        const val appVersion = "0.1.0"
        const val firstTag = "W/\"snapshot\""
        const val secondTag = "W/\"snapshot-v2\""
    }
}
