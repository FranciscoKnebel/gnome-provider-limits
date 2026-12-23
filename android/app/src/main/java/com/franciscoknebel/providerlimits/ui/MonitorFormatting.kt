package com.franciscoknebel.providerlimits.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.annotation.StringRes
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import java.util.Locale

internal fun monitorPercent(percent: Double, locale: Locale): String = NumberFormat.getPercentInstance(locale)
    .apply { maximumFractionDigits = 1 }
    .format((percent / 100.0).coerceIn(0.0, 1.0))

internal fun monitorTime(timestamp: Long, locale: Locale): String =
    DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, locale).format(Date(timestamp))

internal fun resetDuration(millis: Long, formatter: MeasureFormat): String {
    val seconds = (millis - 1L) / 1_000L + 1L
    val units = when {
        seconds >= 86_400 -> arrayOf(
            Measure(seconds / 86_400, MeasureUnit.DAY),
            Measure(seconds / 3_600 % 24, MeasureUnit.HOUR),
        )
        seconds >= 3_600 -> arrayOf(
            Measure(seconds / 3_600, MeasureUnit.HOUR),
            Measure(seconds / 60 % 60, MeasureUnit.MINUTE),
        )
        seconds >= 60 -> arrayOf(
            Measure(seconds / 60, MeasureUnit.MINUTE),
            Measure(seconds % 60, MeasureUnit.SECOND),
        )
        else -> arrayOf(Measure(seconds, MeasureUnit.SECOND))
    }
    return formatter.formatMeasures(*units)
}

@StringRes
internal fun MonitorSummary.healthLabel(): Int = monitorHealthLabel(status, health?.severity, enabled)

@StringRes
internal fun monitorHealthLabel(status: MonitorStatus, severity: MonitorSeverity?, enabled: Boolean = true): Int = when {
    !enabled || status == MonitorStatus.Disabled -> R.string.monitors_health_disabled
    status == MonitorStatus.Pending -> R.string.monitors_health_pending
    status == MonitorStatus.Error -> R.string.monitors_health_error
    status == MonitorStatus.Unavailable -> R.string.monitors_health_unavailable
    else -> when (severity) {
        MonitorSeverity.Ok -> R.string.monitors_health_healthy
        MonitorSeverity.Critical, MonitorSeverity.CriticalPartial -> R.string.monitors_health_critical
        MonitorSeverity.Warning, MonitorSeverity.PartialWarning, MonitorSeverity.CachedWarning ->
            R.string.monitors_health_warning
        MonitorSeverity.Partial, MonitorSeverity.Cached -> R.string.monitors_health_partial
        MonitorSeverity.Idle -> R.string.monitors_health_unknown
        MonitorSeverity.Error -> R.string.monitors_health_error
        MonitorSeverity.Unavailable -> R.string.monitors_health_unavailable
        MonitorSeverity.Unknown, null -> when (status) {
            MonitorStatus.Ok -> R.string.monitors_health_healthy
            MonitorStatus.Partial -> R.string.monitors_health_partial
            else -> R.string.monitors_health_unknown
        }
    }
}
