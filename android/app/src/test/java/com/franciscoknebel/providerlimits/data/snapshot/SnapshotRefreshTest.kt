package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotHarness.Companion.usage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SnapshotRefreshTest {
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
    }
}
