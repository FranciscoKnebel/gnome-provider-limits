package com.franciscoknebel.providerlimits.widgets

import com.franciscoknebel.providerlimits.data.pairing.PairingState
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.StoredUsage
import com.franciscoknebel.providerlimits.data.snapshot.untilServerReset
import java.util.concurrent.TimeUnit

internal const val WIDGET_INTERVAL_MINUTES = 15L

internal sealed interface WidgetSnapshot {
    data object Setup : WidgetSnapshot
    data object Revoked : WidgetSnapshot
    data class Unavailable(val problem: SnapshotProblem?) : WidgetSnapshot
    data class Monitors(
        val rows: List<WidgetMonitor>,
        val fetchedAt: Long,
        val clockSkewMillis: Long,
        val stale: Boolean,
        val problem: SnapshotProblem?,
    ) : WidgetSnapshot
}

internal data class WidgetMonitor(
    val id: String,
    val displayName: String,
    val provider: Provider,
    val status: MonitorStatus,
    val severity: MonitorSeverity?,
    val fromCache: Boolean,
    val lastUpdated: Long?,
    val usedPercent: Double?,
    val remainingPercent: Double?,
    val resetAt: Long?,
    val remainingMillis: Long?,
)

internal fun widgetSnapshot(
    configuration: WidgetConfiguration?,
    pairing: PairingState,
    stored: StoredUsage?,
    now: Long,
): WidgetSnapshot {
    configuration ?: return WidgetSnapshot.Setup
    if (pairing.revoked) return WidgetSnapshot.Revoked
    val server = pairing.server ?: return WidgetSnapshot.Setup
    if (configuration.serverId != server.serverId || configuration.deviceId != server.deviceId) {
        return WidgetSnapshot.Setup
    }
    val snapshot = stored?.snapshot ?: return WidgetSnapshot.Unavailable(stored?.problem)
    val byId = snapshot.response.monitors.associateBy(MonitorSummary::id)
    return WidgetSnapshot.Monitors(
        rows = configuration.monitorIds.distinct().mapNotNull { id ->
            val monitor = byId[id] ?: return@mapNotNull null
            val primary = monitor.primary?.takeIf { it.status == FieldStatus.Ok }
            WidgetMonitor(
                id,
                monitor.displayName,
                monitor.provider,
                monitor.status,
                monitor.health?.severity,
                monitor.fromCache,
                monitor.lastUpdated,
                primary?.usedPercent?.takeIf(Double::isFinite)?.coerceIn(0.0, 100.0),
                primary?.remainingPercent?.takeIf(Double::isFinite)?.coerceIn(0.0, 100.0),
                primary?.resetAt,
                primary?.resetAt?.let { untilServerReset(it, now, snapshot.clockSkewMillis) },
            )
        },
        fetchedAt = snapshot.fetchedAt,
        clockSkewMillis = snapshot.clockSkewMillis,
        stale = stored.problem != null || snapshot.ageAt(now) >= TimeUnit.MINUTES.toMillis(WIDGET_INTERVAL_MINUTES),
        problem = stored.problem,
    )
}
