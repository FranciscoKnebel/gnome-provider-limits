package com.franciscoknebel.providerlimits.widgets

import android.content.Context
import android.text.format.DateUtils
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.ui.monitorHealthLabel
import com.franciscoknebel.providerlimits.ui.monitorPercent
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.SimpleDateFormat
import java.util.Date

internal class WidgetReading(
    context: Context,
    monitor: WidgetMonitor,
    snapshot: WidgetSnapshot.Monitors,
    showReset: Boolean,
    offline: Boolean,
    stackResetDate: Boolean = false,
) {
    private val locale = context.resources.configuration.locales[0]
    val stale = snapshot.stale || monitor.fromCache || offline
    private val updatedAt = monitor.lastUpdated?.minus(snapshot.clockSkewMillis)

    val title = monitor.displayName
    val progress = monitor.usedPercent ?: monitor.remainingPercent?.let { 100.0 - it }
    val healthId = monitorHealthLabel(monitor.status, monitor.severity)
    private val used = monitor.usedPercent?.let { context.getString(R.string.monitors_used_percent, monitorPercent(it, locale)) }
    private val remaining = monitor.remainingPercent?.let {
        context.getString(R.string.widget_remaining_percent, monitorPercent(it, locale))
    }
    val percentage = used ?: remaining
    val secondaryPercentage = remaining.takeIf { used != null }
    private val resetDue = context.getString(R.string.monitors_reset_due).takeIf { showReset && monitor.remainingMillis == 0L }
    private val resetTimestamp = monitor.resetAt?.takeIf { showReset && resetDue == null }?.minus(snapshot.clockSkewMillis)
    val reset = resetDue ?: resetTimestamp?.let {
        val time = compactTime(context, it, if (stackResetDate) "\n" else " ")
        context.getString(R.string.widget_reset_clock, time)
    }
    private val resetAt = resetTimestamp?.let {
        context.getString(R.string.widget_reset_at, monitorTime(it, locale))
    }
    private val updatedLabel = if (stale) R.string.widget_stale_at else R.string.monitors_updated
    private val updated = updatedAt?.let { context.getString(updatedLabel, monitorTime(it, locale)) }
        ?: missingReading(context, snapshot.fetchedAt, stale, spoken = true)
    val compactUpdated = updatedAt?.let { readingTime(context, it, stale) }
        ?: missingReading(context, snapshot.fetchedAt, stale)
    val description = listOfNotNull(
        title,
        context.getString(R.string.monitors_health, context.getString(healthId)),
        used, remaining, resetDue, resetAt, updated,
        if (offline) context.getString(R.string.widget_offline) else null,
    ).joinToString(", ")
}

internal fun readingTime(context: Context, timestamp: Long, stale: Boolean): String {
    val time = compactTime(context, timestamp, " ")
    return if (stale) context.getString(R.string.widget_cached_time, time) else time
}

private fun compactTime(context: Context, timestamp: Long, separator: String): String {
    val locale = context.resources.configuration.locales[0]
    val date = android.text.format.DateFormat.getBestDateTimePattern(locale, "Md")
    val pattern = if (DateUtils.isToday(timestamp)) "HH:mm" else "HH:mm$separator$date"
    return SimpleDateFormat(pattern, locale).format(Date(timestamp))
}

private fun missingReading(context: Context, fetchedAt: Long, stale: Boolean, spoken: Boolean = false): String {
    val absent = context.getString(R.string.widget_no_reading)
    if (!stale) return absent
    val locale = context.resources.configuration.locales[0]
    if (!spoken) {
        val clock = SimpleDateFormat("HH:mm", locale).format(Date(fetchedAt))
        return context.getString(R.string.widget_stale_snapshot, clock)
    }
    val snapshot = context.getString(R.string.monitors_snapshot_time, monitorTime(fetchedAt, locale))
    return context.getString(R.string.widget_stale_at, "$absent, $snapshot")
}
