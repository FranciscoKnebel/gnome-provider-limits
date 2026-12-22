package com.franciscoknebel.providerlimits.data.remote

import kotlin.math.abs

private val monitorId = Regex("[A-Za-z0-9_-]{1,1007}")

internal fun isMonitorId(value: String): Boolean = monitorId.matches(value)

internal fun SnapshotResponse.isValidSnapshot(requestedId: String? = null): Boolean {
    if (apiVersion != 1 || serverTime < 0 || (lastRefreshAt ?: 0L) < 0) return false
    return when (this) {
        is InfoResponse -> startedAt >= 0 && extensionVersion.isNotEmpty()
        is MonitorsResponse -> {
            val ids = mutableSetOf<String>()
            monitors.all { it.isValid() && ids.add(it.id) }
        }
        is MonitorResponse -> monitor.id == requestedId &&
            monitor.asSummary().isValid(hasFields = monitor.fields.isNotEmpty()) &&
            monitor.statusFields.none { it.isEmpty() } && monitor.panelFields.none { it.isEmpty() } &&
            monitor.fields.all { it.name.isNotEmpty() && (it.resetAt ?: 0L) >= 0 }
        else -> false
    }
}

private fun MonitorSummary.isValid(hasFields: Boolean = false): Boolean {
    if (!isMonitorId(id)) return false
    if (status == MonitorStatus.Disabled || status == MonitorStatus.Pending) {
        return enabled == (status == MonitorStatus.Pending) &&
            health == null && lastUpdated == null && primary == null && !hasFields
    }
    return enabled && (lastUpdated ?: 0L) >= 0 && primary.isValid()
}

private fun PrimaryField?.isValid(): Boolean {
    if (this == null) return true
    return status == FieldStatus.Ok && field.isNotEmpty() && (resetAt ?: 0L) >= 0 &&
        usedPercent in 0.0..100.0 && remainingPercent in 0.0..100.0 &&
        abs(usedPercent + remainingPercent - 100.0) <= 1e-9
}
