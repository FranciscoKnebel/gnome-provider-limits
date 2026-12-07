package com.franciscoknebel.providerlimits.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.snapshot.DetailState
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem

@Composable
internal fun SnapshotDetail(id: String, state: DetailState?) {
    val detail = state?.takeIf { it.monitorId == id }
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val name = detail?.monitor?.displayName ?: detail?.summary?.displayName
        if (name != null) Text(name)
        if (detail == null || detail.loading) CircularProgressIndicator()
        detail?.problem?.let { SnapshotMessage(it.message()) }
    }
}

@Composable
private fun SnapshotMessage(@StringRes message: Int) {
    Text(stringResource(message), color = MaterialTheme.colorScheme.error)
}

@StringRes
internal fun SnapshotProblem.message(): Int = when (this) {
    SnapshotProblem.Unreachable, SnapshotProblem.TimedOut -> R.string.pairing_unreachable
    SnapshotProblem.IncompatibleVersion -> R.string.pairing_incompatible
    SnapshotProblem.CredentialsUnavailable -> R.string.pairing_storage_error
    SnapshotProblem.RateLimited -> R.string.snapshot_rate_limited
    SnapshotProblem.NotFound -> R.string.snapshot_monitor_unavailable
    SnapshotProblem.InvalidResponse, SnapshotProblem.ServerError -> R.string.snapshot_server_error
}
