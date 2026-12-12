package com.franciscoknebel.providerlimits.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.DisplayStatus
import com.franciscoknebel.providerlimits.data.remote.FieldCategory
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorDetail
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.PrimaryField
import com.franciscoknebel.providerlimits.data.snapshot.DetailState
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.UsageState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SnapshotDetail(
    id: String,
    state: RepositoryState,
    onRefresh: () -> Unit,
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    val detail = state.detail?.takeIf { it.monitorId == id }
    val monitor = detail?.monitor
    val summary = monitor?.asSummary() ?: detail?.summary
    val snapshot = state.usage.snapshot
    val skew = detail?.clockSkewMillis ?: snapshot?.clockSkewMillis ?: 0L
    val hidden = detail?.problem == SnapshotProblem.NotFound
    val disabled = summary?.let { !it.enabled || it.status == MonitorStatus.Disabled } == true
    val loading = detail == null || detail.loading
    val refreshing = state.refreshing || detail?.refreshing == true
    var showNotApplicable by rememberSaveable(id) { mutableStateOf(false) }
    val fields = remember(monitor, showNotApplicable) {
        monitor?.detailFields(showNotApplicable).orEmpty()
    }
    val primary = summary?.primary.usable().takeUnless { disabled }
    val cached = summary?.fromCache == true ||
        (monitor == null && state.usage is UsageState.Stale) ||
        (monitor != null && detail.problemNeedsSavedData())

    PullToRefreshBox(
        isRefreshing = refreshing && !loading,
        onRefresh = onRefresh,
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            modifier = Modifier.align(Alignment.TopCenter).widthIn(max = 640.dp).fillMaxSize().testTag("monitor-detail"),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!hidden && summary != null) {
                item { DetailHeader(summary, cached, snapshot?.fetchedAt, skew) }
            }
            item {
                Button(onClick = onRefresh, enabled = !loading && !refreshing) {
                    Text(stringResource(R.string.detail_refresh))
                }
            }
            if (loading) {
                item {
                    val label = stringResource(R.string.detail_loading)
                    CircularProgressIndicator(Modifier.semantics { contentDescription = label })
                }
            }
            val problem = detail?.problem ?: (state.usage as? UsageState.Stale)?.lastError
                ?.takeIf { it == SnapshotProblem.AlreadyRefreshing }
                ?: (state.usage as? UsageState.ServerError)?.reason?.takeIf { it == SnapshotProblem.AlreadyRefreshing }
            if (problem != null) item { DetailNotice(stringResource(problem.message())) }
            if (disabled) {
                item { DetailNotice(stringResource(R.string.detail_disabled_message)) }
            } else if (!hidden) {
                val diagnostic = monitorNotice(summary?.health?.displayStatus, summary?.status)
                if (diagnostic != null) {
                    item {
                        val message = summary?.lastError?.takeIf { it.isNotBlank() && it != "<redacted>" }
                        DetailNotice(message ?: stringResource(diagnostic))
                    }
                }
                if (primary != null) {
                    item { DetailPrimaryCard(primary, skew, nowMillis) }
                }
                if (monitor?.fields?.any { it.status == FieldStatus.NotApplicable } == true) {
                    item {
                        FilterChip(
                            selected = showNotApplicable,
                            onClick = { showNotApplicable = !showNotApplicable },
                            label = { Text(stringResource(R.string.detail_show_not_applicable)) },
                        )
                    }
                }
                fieldSection(R.string.detail_limits, fields.filter { it.field.category == FieldCategory.Limit }, skew, nowMillis)
                fieldSection(
                    R.string.detail_telemetry,
                    fields.filter { it.field.category != FieldCategory.Limit },
                    skew,
                    nowMillis,
                )
                if (monitor != null && monitor.status != MonitorStatus.Pending && primary == null && fields.isEmpty()) {
                    item { Text(stringResource(R.string.detail_no_fields)) }
                }
            }
        }
    }
}

@Composable
private fun DetailPrimaryCard(primary: PrimaryField, clockSkewMillis: Long, nowMillis: () -> Long) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.medium,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(primary.label, style = MaterialTheme.typography.titleMedium)
            PrimaryUsage(primary, clockSkewMillis, nowMillis)
        }
    }
}

@Composable
private fun DetailHeader(summary: MonitorSummary, cached: Boolean, fetchedAt: Long?, skew: Long) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            summary.displayName,
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.headlineSmall,
        )
        MonitorMetadata(summary.displayName, summary.provider, summary.healthLabel(), cached)
        val updated = summary.lastUpdated
        val timestamp = when {
            updated != null -> stringResource(R.string.monitors_updated, monitorTime(updated - skew))
            cached && fetchedAt != null -> stringResource(R.string.monitors_snapshot_time, monitorTime(fetchedAt))
            else -> null
        }
        timestamp?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
    }
}

internal fun MonitorDetail.asSummary() = MonitorSummary(
    id = id,
    provider = provider,
    displayName = displayName,
    shortDisplayName = shortDisplayName,
    enabled = enabled,
    visibility = visibility,
    status = status,
    health = health,
    lastUpdated = lastUpdated,
    fromCache = fromCache,
    lastError = lastError,
    primary = primary,
)

private fun LazyListScope.fieldSection(
    @StringRes title: Int,
    fields: List<MonitorDetailField>,
    clockSkewMillis: Long,
    nowMillis: () -> Long,
) {
    if (fields.isEmpty()) return
    item {
        Text(
            stringResource(title),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
        )
    }
    items(fields, key = { it.field.name }) { row ->
        val field = row.field
        Surface(
            modifier = Modifier.fillMaxWidth(),
            color = MaterialTheme.colorScheme.surfaceContainer,
            shape = MaterialTheme.shapes.medium,
        ) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(field.label, style = MaterialTheme.typography.labelLarge)
                if (row.usedPercent != null) {
                    UsageProgress(row.usedPercent, gap = 6.dp, displayValue = field.displayValue)
                    row.resetAt?.let { ResetCountdown(it, clockSkewMillis, nowMillis) }
                } else {
                    val value = when (field.status) {
                        FieldStatus.Ok -> field.displayValue ?: stringResource(R.string.monitors_health_unavailable)
                        FieldStatus.NotApplicable -> stringResource(R.string.detail_not_applicable)
                        FieldStatus.Error -> stringResource(R.string.monitors_health_error)
                        FieldStatus.Unavailable, FieldStatus.Unknown -> stringResource(R.string.monitors_health_unavailable)
                    }
                    Text(value, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

@StringRes
private fun monitorNotice(displayStatus: DisplayStatus?, status: MonitorStatus?): Int? {
    return when (displayStatus) {
        DisplayStatus.Ok -> null
        DisplayStatus.Partial -> R.string.detail_partial_message
        DisplayStatus.Error, DisplayStatus.Unavailable -> R.string.snapshot_monitor_unavailable
        DisplayStatus.Unknown, null -> when (status) {
            MonitorStatus.Partial -> R.string.detail_partial_message
            MonitorStatus.Error, MonitorStatus.Unavailable -> R.string.snapshot_monitor_unavailable
            else -> null
        }
    }
}

private fun DetailState?.problemNeedsSavedData(): Boolean =
    this?.problem != null && problem != SnapshotProblem.AlreadyRefreshing

@Composable
private fun DetailNotice(message: String) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.secondaryContainer,
        shape = MaterialTheme.shapes.medium,
    ) {
        Text(message, Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium)
    }
}
