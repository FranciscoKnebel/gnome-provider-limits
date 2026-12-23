package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

class SnapshotRepository(
    scope: CoroutineScope,
    servers: Flow<PairedServer?>,
    private val apiFor: (PairedServer) -> ProviderLimitsApi?,
    private val revoke: suspend (PairedServer) -> Unit,
    private val cache: SnapshotCache,
    private val appVersion: String,
    private val clock: SnapshotClock,
) {
    private val mutableState = MutableStateFlow(RepositoryState())
    val state = mutableState.asStateFlow()

    private val visible = MutableStateFlow(false)
    private val selectedMonitor = MutableStateFlow<String?>(null)
    private val mutablePollInterval = MutableStateFlow(30)
    val pollIntervalSeconds = mutablePollInterval.asStateFlow()

    private val refreshes = MutableSharedFlow<Unit>(
        extraBufferCapacity = 1,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )

    init {
        scope.launch {
            servers.distinctUntilChanged().collectLatest { observeServer(it) }
        }
    }

    fun setVisible(isVisible: Boolean) {
        visible.value = isVisible
    }

    fun setPollInterval(seconds: Int) {
        mutablePollInterval.value = seconds.coerceIn(15, 300)
    }

    fun selectMonitor(id: String?) {
        selectedMonitor.value = id
    }

    fun refresh() {
        if (visible.value) refreshes.tryEmit(Unit)
    }

    private suspend fun observeServer(server: PairedServer?) {
        val unauthorized = mutableState.value.usage == UsageState.Unauthorized
        mutableState.value = RepositoryState(
            server = server,
            sessionLoaded = true,
            usage = if (server == null && unauthorized) UsageState.Unauthorized else UsageState.Loading,
        )
        selectedMonitor.value = null
        if (server == null) {
            cacheOrNull { cache.clear() }
            return
        }

        val identity = SnapshotIdentity(server, appVersion)
        val saved = cacheOrNull { cache.load(identity) }
        val api = apiFor(server)
        if (api == null) {
            mutableState.update {
                it.copy(usage = unavailable(saved, SnapshotProblem.InvalidResponse))
            }
            return
        }

        val session = Session(server, identity, api)
        if (saved != null) mutableState.update { it.copy(usage = stale(saved)) }
        visible.collectLatest { active ->
            if (!active || session.unauthorized) return@collectLatest

            mutableState.update { current ->
                val snapshot = current.usage.snapshot
                if (snapshot != null && snapshot.ageAt(clock.wallTime()) >= mutablePollInterval.value * 1_000L) {
                    current.copy(usage = stale(snapshot, (current.usage as? UsageState.Stale)?.lastError))
                } else current
            }
            coroutineScope {
                launch { pollSnapshots(session) }
                launch { observeDetail(session) }
            }
        }
    }

    private suspend fun pollSnapshots(session: Session) {
        while (!session.unauthorized) {
            refreshUsage(session)
            if (session.unauthorized) return
            val retryWait = (session.retryAt - clock.monotonicTime()).coerceAtLeast(0)
            if (retryWait > 0) {
                delay(retryWait)
            } else {
                withTimeoutOrNull(mutablePollInterval.value * 1_000L) {
                    merge(refreshes, mutablePollInterval.drop(1)).first()
                }
            }
            session.detailRefreshes.tryEmit(Unit)
        }
    }

    private suspend fun refreshUsage(session: Session) {
        val previous = mutableState.value.usage.snapshot
        try {
            request(session, fetch = {
                mutableState.update { it.copy(refreshing = true) }
                session.api.usage(previous?.etag)
            }) { result ->
                updateUsage(session, previous, result)
            }
        } finally {
            mutableState.update { it.copy(refreshing = false) }
        }
    }

    private suspend fun updateUsage(
        session: Session,
        previous: UsageSnapshot?,
        result: ApiResult<UsageResponse>,
    ) {
        val now = clock.wallTime()
        val snapshot = when (result) {
            is ApiResult.Success -> UsageSnapshot(
                response = result.value,
                fetchedAt = now,
                clockSkewMillis = result.value.serverTime - now,
                etag = result.etag,
            )
            is ApiResult.NotModified -> previous?.copy(
                fetchedAt = now, etag = result.etag ?: previous.etag,
            )
            is ApiResult.Failure -> null
        }

        if (snapshot == null) {
            val problem = (result as? ApiResult.Failure)?.error?.toProblem()
                ?: SnapshotProblem.InvalidResponse
            mutableState.update { it.copy(usage = unavailable(previous, problem)) }
            return
        }
        val usage = if (snapshot.response.monitors.isEmpty()) UsageState.Empty(snapshot)
            else UsageState.Ready(snapshot)
        mutableState.update { current ->
            current.copy(
                usage = usage,
                detail = current.detail?.let { detail ->
                    if (detail.problem == SnapshotProblem.NotFound) detail
                    else detail.copy(summary = snapshot.response.monitors.firstOrNull { it.id == detail.monitorId })
                },
            )
        }
        cacheOrNull { cache.save(session.identity, snapshot) }
    }

    private suspend fun observeDetail(session: Session) {
        selectedMonitor.collectLatest { monitorId ->
            if (monitorId == null) {
                mutableState.update { it.copy(detail = null) }
                return@collectLatest
            }
            merge(flowOf(Unit), session.detailRefreshes).conflate().collect {
                if (!session.unauthorized) refreshDetail(session, monitorId)
            }
        }
    }

    private suspend fun refreshDetail(session: Session, monitorId: String) {
        mutableState.update { current ->
            if (current.usage == UsageState.Unauthorized) return@update current
            val previous = current.detail?.takeIf { it.monitorId == monitorId }
            val hidden = previous?.problem == SnapshotProblem.NotFound
            val summary = if (hidden) null
                else current.usage.snapshot?.response?.monitors?.firstOrNull { it.id == monitorId }
            current.copy(detail = DetailState(
                monitorId = monitorId,
                summary = summary,
                monitor = previous?.monitor,
                loading = previous?.monitor == null,
                problem = if (hidden) SnapshotProblem.NotFound else null,
            ))
        }

        request(session, fetch = { session.api.monitor(monitorId) }) { result ->
            mutableState.update { current ->
                val detail = current.detail ?: return@update current
                val updated = when (result) {
                    is ApiResult.Success -> {
                        if (result.value.monitor.id == monitorId) detail.copy(
                            monitor = result.value.monitor,
                            problem = null,
                        )
                        else detail.copy(monitor = null, problem = SnapshotProblem.InvalidResponse)
                    }
                    is ApiResult.Failure -> {
                        val problem = result.error.toProblem()
                        detail.copy(
                            summary = detail.summary.takeUnless { problem == SnapshotProblem.NotFound },
                            monitor = detail.monitor.takeUnless { problem == SnapshotProblem.NotFound },
                            problem = problem,
                        )
                    }
                    is ApiResult.NotModified -> detail.copy(monitor = null, problem = SnapshotProblem.InvalidResponse)
                }
                current.copy(detail = updated.copy(loading = false))
            }
        }
    }

    private suspend fun <T> request(
        session: Session,
        fetch: suspend () -> ApiResult<T>,
        apply: suspend (ApiResult<T>) -> Unit,
    ) =
        session.requests.withLock {
            if (session.unauthorized) return@withLock
            val wait = session.retryAt - clock.monotonicTime()
            if (wait > 0) delay(wait)
            val result = fetch()
            val failure = (result as? ApiResult.Failure)?.error
            if (failure is ApiFailure.Http) {
                when (failure.kind) {
                    HttpFailureKind.RePair -> {
                        session.unauthorized = true
                        mutableState.update {
                            it.copy(usage = UsageState.Unauthorized, detail = null, refreshing = false)
                        }
                        cacheOrNull { cache.clear() }
                        revoke(session.server)
                        return@withLock
                    }
                    HttpFailureKind.RateLimited -> {
                        val now = clock.monotonicTime()
                        val seconds = (failure.retryAfterSeconds?.takeIf { it > 0 } ?: mutablePollInterval.value.toLong())
                            .coerceAtMost((Long.MAX_VALUE - now) / 1_000L)
                        session.retryAt = now + seconds * 1_000L
                    }
                    else -> Unit
                }
            }
            apply(result)
        }

    private fun stale(snapshot: UsageSnapshot, problem: SnapshotProblem? = null): UsageState.Stale =
        UsageState.Stale(snapshot, snapshot.ageAt(clock.wallTime()), problem)

    private fun unavailable(snapshot: UsageSnapshot?, problem: SnapshotProblem): UsageState = when {
        snapshot != null -> stale(snapshot, problem)
        problem == SnapshotProblem.Unreachable || problem == SnapshotProblem.TimedOut ->
            UsageState.Unreachable(problem)
        else -> UsageState.ServerError(problem)
    }

    private class Session(
        val server: PairedServer,
        val identity: SnapshotIdentity,
        val api: ProviderLimitsApi,
    ) {
        val requests = Mutex()
        val detailRefreshes = MutableSharedFlow<Unit>(
            extraBufferCapacity = 1,
            onBufferOverflow = BufferOverflow.DROP_OLDEST,
        )
        var retryAt = 0L
        var unauthorized = false
    }
}

private fun ApiFailure.toProblem(): SnapshotProblem = when (this) {
    ApiFailure.Network -> SnapshotProblem.Unreachable
    ApiFailure.Timeout -> SnapshotProblem.TimedOut
    ApiFailure.InvalidRequest, ApiFailure.InvalidResponse -> SnapshotProblem.InvalidResponse
    ApiFailure.UnsupportedVersion -> SnapshotProblem.IncompatibleVersion
    ApiFailure.CredentialUnavailable -> SnapshotProblem.CredentialsUnavailable
    is ApiFailure.Http -> when (kind) {
        HttpFailureKind.RateLimited -> SnapshotProblem.RateLimited
        HttpFailureKind.NotFound -> SnapshotProblem.NotFound
        else -> SnapshotProblem.ServerError
    }
}

private suspend fun <T> cacheOrNull(operation: suspend () -> T): T? = try {
    operation()
} catch (_: IOException) {
    null
}
