package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotHarness.Companion.usage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SnapshotRefreshTest {
    @Test
    fun closingDetailDuringRemovalStillStoresTheEmptySnapshotBeforeRedrawingWidgets() = runTest {
        val h = SnapshotHarness(this)
        val monitor = usage.monitors.first()
        h.api.result = ApiResult.Success(usage.copy(monitors = listOf(monitor)), SnapshotHarness.firstTag)
        h.api.detailOverride = { ApiResult.Failure(ApiFailure.Http(404, HttpFailureKind.NotFound, null, null)) }
        h.repository.setVisible(true)
        runCurrent()

        val finish = CompletableDeferred<Unit>()
        h.cache.beforeRemove = { finish.await() }
        h.repository.selectMonitor(monitor.id)
        runCurrent()
        h.repository.selectMonitor(null)
        runCurrent()
        val redrawsBeforeRemoval = h.widgetRedraws
        finish.complete(Unit)
        runCurrent()

        val empty = h.state.usage as UsageState.Empty
        assertTrue(empty.snapshot.response.monitors.isEmpty())
        assertNull(empty.snapshot.etag)
        assertEquals(empty.snapshot, h.cache.entry?.second)
        assertEquals(1, redrawsBeforeRemoval)
        assertEquals(2, h.widgetRedraws)
    }

    @Test
    fun cancelledWorkerRedrawsOnlyAfterTheFilteredSnapshotIsStored() = runTest {
        val h = SnapshotHarness(this)
        assertEquals(WidgetRefreshResult.Read, h.repository.refreshForWidget())
        val finish = CompletableDeferred<Unit>()
        h.cache.beforeSave = { finish.await() }
        val filtered = usage.copy(monitors = emptyList())
        h.api.result = ApiResult.Success(filtered, null)
        var redrawn: UsageSnapshot? = null
        val worker = launch {
            try {
                h.repository.refreshForWidget()
            } finally {
                redrawn = h.cache.entry?.second
            }
        }
        runCurrent()
        assertEquals(filtered, h.state.usage.snapshot?.response)
        worker.cancel()
        runCurrent()
        val completedBeforeSave = worker.isCompleted
        finish.complete(Unit)
        worker.join()
        assertFalse(completedBeforeSave)
        assertEquals(filtered, redrawn?.response)
    }

    @Test
    fun detailExpiresWhileRetryAfterDelaysRevalidation() = runTest {
        val h = SnapshotHarness(this)
        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(detail, null) }
        runCurrent()
        h.repository.selectMonitor(detail.monitor.id)
        h.repository.setVisible(true)
        runCurrent()
        h.repository.setVisible(false)
        runCurrent()

        advanceTimeBy(29_000)
        h.api.result = ApiResult.Failure(ApiFailure.Http(429, HttpFailureKind.RateLimited, null, 60))
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(false, h.state.detail?.snapshot?.stale)
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(true, h.state.detail?.snapshot?.stale)
        advanceTimeBy(45_000)
        assertTrue(checkNotNull(h.state.detail?.snapshot).stale)
        assertEquals(1, h.api.requestedDetails.size)

        h.api.result = ApiResult.Success(usage, null)
        advanceTimeBy(14_000)
        runCurrent()
        assertEquals(false, h.state.detail?.snapshot?.stale)
        assertEquals(2, h.api.requestedDetails.size)
        assertNull(h.state.detail?.problem)
    }

    @Test
    fun pendingSummaryClearsThePreviousDetailWhileRevalidationWaits() = runTest {
        val h = SnapshotHarness(this)
        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        h.api.detailOverride = { ApiResult.Success(detail, null) }
        runCurrent()
        h.repository.selectMonitor(detail.monitor.id)
        h.repository.setVisible(true)
        runCurrent()
        assertEquals(detail.monitor, h.state.detail?.snapshot?.monitor)
        val pending = usage.monitors.first().copy(
            status = MonitorStatus.Pending, health = null, lastUpdated = null, primary = null,
        )
        h.api.result = ApiResult.Success(usage.copy(monitors = listOf(pending)), null)
        h.api.detailOverride = { CompletableDeferred<ApiResult<MonitorResponse>>().await() }
        h.repository.refresh()
        runCurrent()
        assertEquals(pending, h.state.detail?.summary)
        assertNull(h.state.detail?.snapshot)
    }

    @Test
    fun settingsBackoffCannotExtendTheListFreshnessDeadline() = runTest {
        val h = SnapshotHarness(this)
        h.repository.setVisible(true)
        runCurrent()
        advanceTimeBy(29_000)
        h.api.about = ApiResult.Failure(ApiFailure.Http(429, HttpFailureKind.RateLimited, null, 60))
        h.repository.setSettingsVisible(true)
        runCurrent()
        assertEquals(1, h.api.infoReads)
        h.repository.setSettingsVisible(false)
        advanceTimeBy(59_000)
        runCurrent()
        assertTrue(h.state.usage is UsageState.Stale)
        assertEquals(usage, h.state.usage.snapshot?.response)
        assertEquals(1, h.api.validators.size)
        advanceTimeBy(1_000)
        runCurrent()
        assertTrue(h.state.usage is UsageState.Ready)
        assertEquals(2, h.api.validators.size)
    }

    @Test
    fun cancellationCannotDropFailuresOrAllowEarlyRequestsAfterReopening() = runTest {
        for (widget in listOf(true, false)) {
            for (limited in listOf(true, false)) {
                val h = SnapshotHarness(this)
                assertEquals(WidgetRefreshResult.Read, h.repository.refreshForWidget())
                val finish = CompletableDeferred<Unit>()
                h.cache.beforeFailure = { finish.await() }
                h.api.result = ApiResult.Failure(
                    if (limited) ApiFailure.Http(429, HttpFailureKind.RateLimited, null, 60)
                    else ApiFailure.Network,
                )
                val worker = if (widget) launch { h.repository.refreshForWidget() } else null
                if (!widget) h.repository.setVisible(true)
                runCurrent()
                if (widget) worker?.cancel() else h.repository.setVisible(false)
                runCurrent()
                finish.complete(Unit)
                runCurrent()
                worker?.join()

                val problem = if (limited) SnapshotProblem.RateLimited else SnapshotProblem.Unreachable
                assertEquals(problem, h.cache.failure?.second?.problem)
                val reopened = SnapshotHarness(this, h.cache)
                runCurrent()
                assertEquals(problem, (reopened.state.usage as UsageState.Stale).lastError)
                if (limited) {
                    assertEquals(WidgetRefreshResult.Retry, reopened.repository.refreshForWidget())
                    assertTrue(reopened.api.validators.isEmpty())
                    advanceTimeBy(60_000)
                    assertEquals(WidgetRefreshResult.Read, reopened.repository.refreshForWidget())
                }
            }
        }
    }
}
