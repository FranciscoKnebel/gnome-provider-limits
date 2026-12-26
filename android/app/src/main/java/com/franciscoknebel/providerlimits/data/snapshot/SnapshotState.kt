package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.MonitorDetail
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.InfoResponse
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import kotlinx.serialization.Serializable

internal const val MIN_POLL_SECONDS = 15
internal const val MAX_POLL_SECONDS = 300
internal const val DEFAULT_POLL_SECONDS = 30

data class RepositoryState(
    val server: PairedServer? = null,
    val sessionLoaded: Boolean = false,
    val usage: UsageState = UsageState.Loading,
    val detail: DetailState? = null,
    val refreshing: Boolean = false,
    val info: InfoResponse? = null,
)

sealed interface UsageState {
    val snapshot: UsageSnapshot? get() = null

    data object Loading : UsageState
    data class Ready(override val snapshot: UsageSnapshot) : UsageState
    data class Empty(override val snapshot: UsageSnapshot) : UsageState
    data class Stale(
        override val snapshot: UsageSnapshot,
        val ageMillis: Long,
        val lastError: SnapshotProblem? = null,
    ) : UsageState
    data object Unauthorized : UsageState
    data class Unreachable(val reason: SnapshotProblem) : UsageState
    data class ServerError(val reason: SnapshotProblem) : UsageState
}

@Serializable
enum class SnapshotProblem {
    Unreachable,
    TimedOut,
    ServerError,
    InvalidResponse,
    IncompatibleVersion,
    CredentialsUnavailable,
    RateLimited,
    NotFound,
    AlreadyRefreshing,
    SnapshotTooLarge,
}

data class DetailSnapshot(
    val monitor: MonitorDetail,
    val fetchedAt: Long,
    val clockSkewMillis: Long,
    val stale: Boolean = false,
)

data class DetailState(
    val monitorId: String,
    val summary: MonitorSummary? = null,
    val snapshot: DetailSnapshot? = null,
    val loading: Boolean = true,
    val problem: SnapshotProblem? = null,
    val refreshing: Boolean = false,
)

@Serializable
data class UsageSnapshot(
    val response: UsageResponse,
    val fetchedAt: Long,
    val clockSkewMillis: Long,
    val etag: String?,
) {
    fun ageAt(localTime: Long): Long = (localTime - fetchedAt).coerceAtLeast(0)

    fun untilReset(resetAt: Long, localTime: Long): Long =
        untilServerReset(resetAt, localTime, clockSkewMillis)

    internal fun withoutMonitorIfPresent(id: String): UsageSnapshot? {
        val remaining = response.monitors.filterNot { it.id == id }
        if (remaining.size == response.monitors.size) return null
        return copy(response = response.copy(monitors = remaining), etag = null)
    }
}

internal fun untilServerReset(resetAt: Long, localTime: Long, clockSkewMillis: Long): Long =
    (resetAt - (localTime + clockSkewMillis)).coerceAtLeast(0)

interface SnapshotClock {
    fun wallTime(): Long
    fun monotonicTime(): Long
}
