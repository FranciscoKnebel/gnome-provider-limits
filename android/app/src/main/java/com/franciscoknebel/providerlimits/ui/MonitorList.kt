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
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.data.snapshot.UsageState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SnapshotList(
    state: RepositoryState,
    showDisabled: Boolean,
    onRefresh: () -> Unit,
    onSelect: (String) -> Unit,
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    val usage = state.usage
    val snapshot = usage.snapshot
    val monitors = snapshot?.response?.monitors.orEmpty().filter { showDisabled || it.enabled }
    PullToRefreshBox(
        isRefreshing = state.refreshing && usage != UsageState.Loading,
        onRefresh = onRefresh,
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .widthIn(max = 640.dp)
                .fillMaxSize()
                .testTag("monitor-list"),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (usage) {
                UsageState.Loading -> item {
                    val label = stringResource(R.string.monitors_loading)
                    CircularProgressIndicator(Modifier.semantics { contentDescription = label })
                }
                UsageState.Unauthorized -> item {
                    ListNotice(R.string.pairing_revoked)
                }
                is UsageState.Stale -> item {
                    ListNotice(
                        title = R.string.monitors_stale,
                        message = usage.lastError?.message() ?: R.string.snapshot_stale,
                        timestamp = usage.snapshot.fetchedAt,
                        onRetry = onRefresh,
                    )
                }
                is UsageState.Unreachable -> item {
                    ListNotice(usage.reason.message(), onRetry = onRefresh)
                }
                is UsageState.ServerError -> item {
                    ListNotice(usage.reason.message(), onRetry = onRefresh)
                }
                is UsageState.Ready, is UsageState.Empty -> Unit
            }
            if (snapshot != null && monitors.isEmpty()) {
                item {
                    ListNotice(
                        title = R.string.monitors_empty,
                        message = if (snapshot.response.monitors.isEmpty()) {
                            R.string.monitors_empty_instruction
                        } else {
                            R.string.monitors_disabled_instruction
                        },
                    )
                }
            }
            if (snapshot != null) {
                items(items = monitors, key = { it.id }) { monitor ->
                    MonitorRow(monitor, snapshot, usage is UsageState.Stale, { onSelect(monitor.id) }, nowMillis)
                }
            }
        }
    }
}

@Composable
private fun ListNotice(
    @StringRes title: Int,
    @StringRes message: Int? = null,
    timestamp: Long? = null,
    onRetry: (() -> Unit)? = null,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.secondaryContainer,
        shape = MaterialTheme.shapes.medium,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(stringResource(title), style = MaterialTheme.typography.titleMedium)
            message?.let { Text(stringResource(it), style = MaterialTheme.typography.bodyMedium) }
            timestamp?.let {
                Text(
                    stringResource(R.string.monitors_snapshot_time, monitorTime(it)),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            if (onRetry != null) {
                TextButton(onClick = onRetry) { Text(stringResource(R.string.monitors_retry)) }
            }
        }
    }
}
