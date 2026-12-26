package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotHarness.Companion.usage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SnapshotVisibilityTest {
    @Test
    fun widgetSetupExpiresReadyAndEmptyReadingsWithoutForegroundRequests() = runTest {
        val h = SnapshotHarness(this)
        h.repository.setPollInterval(15)
        h.repository.onWidgetSetupStarted()
        runCurrent()
        h.repository.selectMonitor(usage.monitors.first().id)
        h.repository.setSettingsVisible(true)
        h.repository.refresh()
        runCurrent()
        assertTrue(h.api.validators.isEmpty())

        assertEquals(WidgetRefreshResult.Read, h.repository.refreshForWidget())
        val ready = h.state.usage as UsageState.Ready
        advanceTimeBy(14_999)
        runCurrent()
        assertEquals(ready, h.state.usage)
        advanceTimeBy(1)
        runCurrent()
        assertEquals(UsageState.Stale(ready.snapshot, 15_000), h.state.usage)

        h.api.result = ApiResult.Success(usage.copy(monitors = emptyList()), null)
        assertEquals(WidgetRefreshResult.Read, h.repository.refreshForWidget())
        val empty = h.state.usage as UsageState.Empty
        advanceTimeBy(15_000)
        runCurrent()
        assertEquals(UsageState.Stale(empty.snapshot, 15_000), h.state.usage)
        assertEquals(2, h.api.validators.size)
        assertTrue(h.api.requestedDetails.isEmpty())
        assertEquals(0, h.api.infoReads)
        assertEquals(0, h.widgetRedraws)
    }

    @Test
    fun widgetSetupKeepsTheOriginalDeadlineWhenTheLastMainActivityStops() = runTest {
        val h = SnapshotHarness(this)
        h.repository.onMainStarted()
        runCurrent()
        val ready = h.state.usage as UsageState.Ready
        advanceTimeBy(10_000)
        h.repository.onWidgetSetupStarted()
        runCurrent()
        h.repository.onMainStopped()
        runCurrent()
        h.repository.refresh()
        advanceTimeBy(20_000)
        runCurrent()
        assertEquals(UsageState.Stale(ready.snapshot, 30_000), h.state.usage)
        assertEquals(1, h.api.validators.size)

        h.repository.onWidgetSetupStopped()
        runCurrent()
        assertEquals(WidgetRefreshResult.Read, h.repository.refreshForWidget())
        val hidden = h.state.usage as UsageState.Ready
        advanceTimeBy(40_000)
        runCurrent()
        assertEquals(hidden, h.state.usage)
        h.repository.onWidgetSetupStarted()
        runCurrent()
        assertEquals(UsageState.Stale(hidden.snapshot, 40_000), h.state.usage)
        assertEquals(2, h.api.validators.size)
    }

    @Test
    fun overlappingMainActivitiesSharePollingExpiryAndManualRefreshUntilTheLastStop() = runTest {
        val h = SnapshotHarness(this)
        h.repository.onMainStarted()
        runCurrent()
        advanceTimeBy(10_000)
        h.repository.onMainStarted()
        runCurrent()
        h.repository.onMainStopped()
        runCurrent()
        assertEquals(1, h.api.validators.size)

        val pending = CompletableDeferred<ApiResult<UsageResponse>>()
        h.api.usageOverride = { pending.await() }
        advanceTimeBy(20_000)
        runCurrent()
        assertEquals(2, h.api.validators.size)
        assertTrue(h.state.usage is UsageState.Stale)
        assertTrue(h.state.refreshing)
        pending.complete(ApiResult.Success(usage, null))
        runCurrent()
        assertTrue(h.state.usage is UsageState.Ready)
        h.repository.refresh()
        runCurrent()
        assertEquals(3, h.api.validators.size)

        h.repository.onMainStopped()
        runCurrent()
        h.repository.refresh()
        advanceTimeBy(60_000)
        runCurrent()
        assertFalse(h.state.refreshing)
        assertEquals(3, h.api.validators.size)
    }
}
