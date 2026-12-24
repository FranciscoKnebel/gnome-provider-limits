package com.franciscoknebel.providerlimits.ui

import androidx.annotation.StringRes
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem

@StringRes
internal fun SnapshotProblem.message(): Int = when (this) {
    SnapshotProblem.Unreachable, SnapshotProblem.TimedOut -> R.string.pairing_unreachable
    SnapshotProblem.IncompatibleVersion -> R.string.pairing_incompatible
    SnapshotProblem.CredentialsUnavailable -> R.string.pairing_storage_error
    SnapshotProblem.RateLimited -> R.string.snapshot_rate_limited
    SnapshotProblem.AlreadyRefreshing -> R.string.detail_already_refreshing
    SnapshotProblem.SnapshotTooLarge -> R.string.snapshot_too_large
    SnapshotProblem.NotFound -> R.string.snapshot_monitor_unavailable
    SnapshotProblem.InvalidResponse, SnapshotProblem.ServerError -> R.string.snapshot_server_error
}
