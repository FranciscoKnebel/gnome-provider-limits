package com.franciscoknebel.providerlimits.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Card
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.PrimaryField
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.snapshot.UsageSnapshot
import com.franciscoknebel.providerlimits.data.snapshot.untilServerReset
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import kotlinx.coroutines.delay

@Composable
internal fun MonitorRow(
    monitor: MonitorSummary,
    snapshot: UsageSnapshot,
    onClick: () -> Unit,
    nowMillis: () -> Long,
) {
    Card(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(monitor.displayName, style = MaterialTheme.typography.titleMedium)
            MonitorMetadata(monitor.displayName, monitor.provider, monitor.healthLabel(), monitor.fromCache)
            monitor.primary.usable()?.let { PrimaryUsage(it, snapshot.clockSkewMillis, nowMillis) }
            if (monitor.status == MonitorStatus.Error || monitor.status == MonitorStatus.Unavailable) {
                val diagnostic = monitor.lastError?.takeIf { it.isNotBlank() && it != "<redacted>" }
                    ?: stringResource(R.string.snapshot_monitor_unavailable)
                Text(diagnostic, style = MaterialTheme.typography.bodyMedium)
            }
            val stamp = monitor.lastUpdated?.let { stringResource(R.string.monitors_updated, monitorTime(it)) }
                ?: if (monitor.fromCache) {
                    stringResource(R.string.monitors_snapshot_time, monitorTime(snapshot.fetchedAt))
                } else {
                    null
                }
            stamp?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

@Composable
internal fun MonitorMetadata(
    displayName: String,
    provider: Provider,
    @StringRes healthLabel: Int,
    fromCache: Boolean,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        val providerName = stringResource(provider.label())
        if (providerName != displayName) Text(providerName, style = MaterialTheme.typography.bodySmall)
        HealthLabel(healthLabel)
        if (fromCache) {
            Surface(
                shape = MaterialTheme.shapes.small,
                color = MaterialTheme.colorScheme.tertiaryContainer,
            ) {
                Text(
                    stringResource(R.string.monitors_cached),
                    Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelMedium,
                )
            }
        }
    }
}

@Composable
private fun HealthLabel(@StringRes label: Int) {
    val colors = MaterialTheme.colorScheme
    val color = when (label) {
        R.string.monitors_health_healthy -> colors.primary
        R.string.monitors_health_warning, R.string.monitors_health_partial -> colors.tertiary
        R.string.monitors_health_critical, R.string.monitors_health_error -> colors.error
        else -> colors.onSurfaceVariant
    }
    val text = stringResource(label)
    val description = stringResource(R.string.monitors_health, text)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.clearAndSetSemantics { contentDescription = description },
    ) {
        Box(Modifier.size(8.dp).background(color, CircleShape))
        Text(text, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
internal fun PrimaryUsage(primary: PrimaryField, clockSkewMillis: Long, nowMillis: () -> Long) {
    UsageProgress(primary.usedPercent)
    primary.resetAt?.let { ResetCountdown(it, clockSkewMillis, nowMillis) }
}

@Composable
internal fun UsageProgress(usedPercent: Double, displayValue: String? = null) {
    val locale = LocalConfiguration.current.locales[0]
    val ratio = (usedPercent / 100.0).coerceIn(0.0, 1.0)
    val percent = NumberFormat.getPercentInstance(locale)
        .apply { maximumFractionDigits = 1 }
        .format(ratio)
    val used = stringResource(R.string.monitors_used_percent, percent)
    Text(displayValue ?: used, Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.bodyMedium)
    LinearProgressIndicator(
        progress = { ratio.toFloat() },
        modifier = Modifier.fillMaxWidth().clearAndSetSemantics {
            contentDescription = used
            progressBarRangeInfo = ProgressBarRangeInfo(ratio.toFloat(), 0f..1f)
        },
    )
}

@Composable
internal fun ResetCountdown(resetAt: Long, clockSkewMillis: Long, nowMillis: () -> Long) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val remaining by produceState(
        initialValue = untilServerReset(resetAt, nowMillis(), clockSkewMillis),
        resetAt, clockSkewMillis, lifecycle,
    ) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            value = untilServerReset(resetAt, nowMillis(), clockSkewMillis)
            while (value > 0) {
                delay(if (value >= 3_600_000L) 60_000L else 1_000L)
                value = untilServerReset(resetAt, nowMillis(), clockSkewMillis)
            }
        }
    }
    val locale = LocalConfiguration.current.locales[0]
    val text = if (remaining == 0L) {
        stringResource(R.string.monitors_reset_due)
    } else {
        val seconds = (remaining - 1L) / 1_000L + 1L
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
        val format = remember(locale) {
            MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT)
        }
        stringResource(R.string.monitors_resets_in, format.formatMeasures(*units))
    }
    Text(text, style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun monitorTime(timestamp: Long): String =
    DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, LocalConfiguration.current.locales[0])
        .format(Date(timestamp))

@StringRes
internal fun MonitorSummary.healthLabel(): Int = when {
    !enabled || status == MonitorStatus.Disabled -> R.string.monitors_health_disabled
    status == MonitorStatus.Pending -> R.string.monitors_health_pending
    status == MonitorStatus.Error -> R.string.monitors_health_error
    status == MonitorStatus.Unavailable -> R.string.monitors_health_unavailable
    else -> when (health?.severity) {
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

@StringRes
private fun Provider.label(): Int = when (this) {
    Provider.Codex -> R.string.monitors_provider_codex
    Provider.Claude -> R.string.monitors_provider_claude
    Provider.OpenCode -> R.string.monitors_provider_opencode
    Provider.Grok -> R.string.monitors_provider_grok
    Provider.Cursor -> R.string.monitors_provider_cursor
    Provider.Google -> R.string.monitors_provider_google
    Provider.Unknown -> R.string.monitors_provider_unknown
}
