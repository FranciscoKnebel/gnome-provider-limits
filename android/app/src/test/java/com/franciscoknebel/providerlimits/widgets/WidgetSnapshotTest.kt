package com.franciscoknebel.providerlimits.widgets

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingState
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.StoredUsage
import com.franciscoknebel.providerlimits.data.snapshot.UsageSnapshot
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetSnapshotTest {
    private val usage = ContractFixtures.decode("usage", UsageResponse.serializer())
    private val server = PairedServer("desktop", "http://127.0.0.1:47821", "first", "Desktop")
    private val configuration = WidgetConfiguration(
        server.serverId,
        server.deviceId,
        listOf(usage.monitors[1].id, "hidden", usage.monitors.first().id, usage.monitors[1].id),
    )
    private val saved = UsageSnapshot(usage, usage.serverTime - 2_000, 2_000, null)

    @Test
    fun configurationAndCurrentPairingAreRequiredBeforeReadingRows() {
        assertEquals(WidgetSnapshot.Setup, widgetSnapshot(null, PairingState(server), StoredUsage(saved), saved.fetchedAt))
        assertEquals(
            WidgetSnapshot.Revoked,
            widgetSnapshot(configuration, PairingState(null, revoked = true), StoredUsage(saved), saved.fetchedAt),
        )
        for (other in listOf(server.copy(deviceId = "replacement"), server.copy(serverId = "another"))) {
            assertEquals(
                WidgetSnapshot.Setup,
                widgetSnapshot(configuration, PairingState(other), StoredUsage(saved), saved.fetchedAt),
            )
        }
    }

    @Test
    fun keepsConfiguredOrderAndUsesSharedPercentAndResetValuesForCachedRows() {
        val now = saved.fetchedAt + 1_000
        val fresh = widgetSnapshot(configuration, PairingState(server), StoredUsage(saved), now) as WidgetSnapshot.Monitors
        assertFalse(fresh.stale)
        assertEquals(listOf(usage.monitors[1].id, usage.monitors.first().id), fresh.rows.map { it.id })
        val primary = checkNotNull(usage.monitors.first().primary)
        assertEquals(primary.usedPercent, fresh.rows.last().usedPercent)
        assertEquals(29_000L, fresh.rows.last().remainingMillis)

        val offline = widgetSnapshot(
            configuration, PairingState(server), StoredUsage(saved, SnapshotProblem.Unreachable), now,
        ) as WidgetSnapshot.Monitors
        assertTrue(offline.stale)
        assertEquals(fresh.rows, offline.rows)
        assertEquals(saved.fetchedAt, offline.fetchedAt)
    }

    @Test
    fun marksTheSnapshotStaleAtTheWidgetInterval() {
        val old = widgetSnapshot(
            configuration,
            PairingState(server),
            StoredUsage(saved),
            saved.fetchedAt + TimeUnit.MINUTES.toMillis(WIDGET_INTERVAL_MINUTES),
        ) as WidgetSnapshot.Monitors
        assertTrue(old.stale)
    }
}
