package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.HttpProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.PairRequest
import com.franciscoknebel.providerlimits.data.remote.PairResponse
import com.franciscoknebel.providerlimits.data.remote.PairingPayload
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.remote.asSummary
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class SnapshotRepository(
    scope: CoroutineScope,
    servers: Flow<PairedServer?>,
    private val apiFor: (PairedServer) -> ProviderLimitsApi?,
    private val revoke: suspend (PairedServer) -> Unit,
    private val cache: SnapshotCache,
    private val appVersion: String,
    private val clock: SnapshotClock,
    private val onUsageChanged: () -> Unit = {},
) {
    companion object {
        internal suspend fun exchangePairingCode(
            payload: PairingPayload,
            deviceName: String,
            appVersion: String,
        ): ApiResult<PairResponse> {
            val client = HttpProviderLimitsApi(payload.origin) { null }
            return client.pair(PairRequest(payload.code, deviceName, appVersion))
        }
    }

    private val mutableState = MutableStateFlow(RepositoryState())
    val state = mutableState.asStateFlow()

    private val widgetConnection = MutableStateFlow<WidgetConnection?>(null)
    private val startedMainActivities = MutableStateFlow(0)
    private val startedWidgetSetups = MutableStateFlow(0)
    private val selectedMonitor = MutableStateFlow<String?>(null)
    private val settingsVisible = MutableStateFlow(false)
    private val mutablePollInterval = MutableStateFlow(DEFAULT_POLL_SECONDS)
    val pollIntervalSeconds = mutablePollInterval.asStateFlow()

    private val refreshes = MutableSharedFlow<Unit>(
        extraBufferCapacity = 1,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )

    init {
        scope.launch {
            servers.distinctUntilChanged().collectLatest { observeServer(it) }
        }
        scope.launch {
            combine(startedMainActivities, startedWidgetSetups) { main, setup -> main > 0 || setup > 0 }
                .distinctUntilChanged()
                .collectLatest { visible -> if (visible) observeReadingAge() }
        }
    }

    internal fun onMainStarted() = startedMainActivities.update { it + 1 }

    internal fun onMainStopped() = startedMainActivities.update { it - 1 }

    internal fun onWidgetSetupStarted() = startedWidgetSetups.update { it + 1 }

    internal fun onWidgetSetupStopped() = startedWidgetSetups.update { it - 1 }

    fun setPollInterval(seconds: Int) {
        mutablePollInterval.value = seconds.coerceIn(MIN_POLL_SECONDS, MAX_POLL_SECONDS)
    }

    fun setSettingsVisible(isVisible: Boolean) {
        settingsVisible.value = isVisible
    }

    fun selectMonitor(id: String?) {
        selectedMonitor.value = id
    }

    fun refresh() {
        if (startedMainActivities.value > 0) refreshes.tryEmit(Unit)
    }

    internal suspend fun refreshForWidget(): WidgetRefreshResult {
        val connection = withTimeoutOrNull(widgetTimeoutMillis) { widgetConnection.filterNotNull().first() }
            ?: return WidgetRefreshResult.Retry
        val session = connection.session ?: return WidgetRefreshResult.Completed
        val refresh = session.scope.async { refreshUsage(session, forWidget = true) }
        return try {
            refresh.await()
        } catch (_: CancellationException) {
            currentCoroutineContext().ensureActive()
            WidgetRefreshResult.Retry
        } finally {
            // The worker redraws from disk as soon as this call returns.
            withContext(NonCancellable) { refresh.cancelAndJoin() }
        }
    }

    private suspend fun observeServer(server: PairedServer?) {
        widgetConnection.value = null
        val unauthorized = mutableState.value.usage == UsageState.Unauthorized
        mutableState.value = RepositoryState(
            server = server,
            sessionLoaded = true,
            usage = if (server == null && unauthorized) UsageState.Unauthorized else UsageState.Loading,
        )
        selectedMonitor.value = null
        if (server == null) {
            cacheOrNull { cache.clear() }
            widgetConnection.value = WidgetConnection(null)
            return
        }

        val identity = SnapshotIdentity(server, appVersion)
        val saved = cacheOrNull { cache.loadState(identity) } ?: StoredUsage()
        val api = apiFor(server)
        if (api == null) {
            mutableState.update {
                it.copy(usage = unavailable(saved.snapshot, SnapshotProblem.InvalidResponse))
            }
            widgetConnection.value = WidgetConnection(null)
            return
        }

        supervisorScope {
            val session = Session(server, identity, api, this)
            val remaining = (saved.retryUntil?.minus(clock.wallTime()) ?: 0L).coerceAtLeast(0L)
            session.retryAt = deadline(clock.monotonicTime(), remaining)
            val snapshot = saved.snapshot
            val problem = saved.problem
            if (problem != null) {
                mutableState.update { it.copy(usage = unavailable(snapshot, problem)) }
            } else if (snapshot != null) {
                mutableState.update { it.copy(usage = stale(snapshot)) }
            }
            widgetConnection.value = WidgetConnection(session)
            try {
                observeMainVisibility(session)
            } finally {
                widgetConnection.value = null
            }
        }
    }

    private suspend fun observeMainVisibility(session: Session) {
        startedMainActivities.map { it > 0 }.distinctUntilChanged().collectLatest { active ->
            if (!active || session.unauthorized) return@collectLatest

            coroutineScope {
                launch { pollSnapshots(session) }
                launch { observeDetail(session) }
                launch { observeInfo(session) }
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
            if (mutableState.value.detail?.refreshing != true) session.detailRefreshes.tryEmit(Unit)
        }
    }

    private suspend fun refreshUsage(session: Session, forWidget: Boolean = false): WidgetRefreshResult {
        if (!forWidget) return session.requests.withLock { readUsage(session, forWidget = false) }
        if (!session.requests.tryLock()) return WidgetRefreshResult.Retry
        return try {
            readUsage(session, forWidget = true)
        } finally {
            session.requests.unlock()
        }
    }

    private suspend fun readUsage(session: Session, forWidget: Boolean): WidgetRefreshResult {
        if (session.unauthorized) return WidgetRefreshResult.Completed
        if (forWidget && session.retryAt > clock.monotonicTime()) return WidgetRefreshResult.Retry
        val previous = mutableState.value.usage.snapshot
        try {
            val result = executeRequest(session) {
                mutableState.update { it.copy(refreshing = true) }
                if (forWidget) {
                    withTimeoutOrNull(widgetTimeoutMillis) { session.api.usage(previous?.etag) }
                        ?: ApiResult.Failure(ApiFailure.Timeout)
                } else {
                    session.api.usage(previous?.etag)
                }
            } ?: return WidgetRefreshResult.Completed
            return updateUsage(session, previous, result)
        } finally {
            mutableState.update { it.copy(refreshing = false) }
            if (!forWidget) onUsageChanged()
        }
    }

    private suspend fun updateUsage(
        session: Session,
        previous: UsageSnapshot?,
        result: ApiResult<UsageResponse>,
    ): WidgetRefreshResult {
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
            if (problem == SnapshotProblem.RateLimited) return WidgetRefreshResult.Retry
            persistFailure(session, problem) ?: return WidgetRefreshResult.Retry
            return when (problem) {
                SnapshotProblem.Unreachable, SnapshotProblem.TimedOut, SnapshotProblem.ServerError,
                SnapshotProblem.AlreadyRefreshing ->
                    WidgetRefreshResult.Retry
                else -> WidgetRefreshResult.Completed
            }
        }
        mutableState.update { current ->
            current.copy(
                usage = fresh(snapshot),
                detail = current.detail?.let { detail ->
                    val summary = snapshot.response.monitors.firstOrNull { it.id == detail.monitorId }
                    when {
                        detail.problem == SnapshotProblem.NotFound -> detail
                        summary == null && (detail.snapshot != null || detail.summary != null) -> detail.copy(
                            summary = null,
                            snapshot = null,
                            problem = SnapshotProblem.NotFound,
                        )
                        summary?.enabled == false || summary?.status == MonitorStatus.Pending ->
                            detail.copy(summary = summary, snapshot = null)
                        else -> detail.copy(
                            summary = summary,
                            snapshot = detail.snapshot?.let { reading ->
                                if (reading.monitor.asSummary() == summary) reading else reading.copy(stale = true)
                            },
                        )
                    }
                },
            )
        }
        // Once accepted, a response may have removed a Monitor still visible to widgets.
        return withContext(NonCancellable) {
            when (cacheOrNull { cache.save(session.identity, snapshot) }) {
                SnapshotSaveResult.Stored -> WidgetRefreshResult.Read
                SnapshotSaveResult.TooLarge -> WidgetRefreshResult.Completed
                null -> {
                    if (result is ApiResult.Success) cacheOrNull { cache.clear() }
                    WidgetRefreshResult.Retry
                }
            }
        }
    }

    private suspend fun observeInfo(session: Session) {
        settingsVisible.collectLatest { active ->
            if (!active) return@collectLatest
            request(session, fetch = { session.api.info() }) { result ->
                if (result is ApiResult.Success) mutableState.update { it.copy(info = result.value) }
            }
        }
    }

    private suspend fun observeReadingAge() {
        expireReadings()
        combine(state, mutablePollInterval) { current, seconds ->
            val usage = current.usage.takeUnless { it is UsageState.Stale }?.snapshot
            val detail = current.detail?.snapshot?.takeUnless { it.stale }
            listOfNotNull(usage?.fetchedAt, detail?.fetchedAt).minOrNull()?.let {
                deadline(it, seconds * 1_000L)
            }
        }.distinctUntilChanged().collectLatest { expiresAt ->
            if (expiresAt == null) return@collectLatest
            delay(expiresAt - clock.wallTime())
            expireReadings()
        }
    }

    private fun expireReadings() {
        mutableState.update { current ->
            val now = clock.wallTime()
            val interval = mutablePollInterval.value * 1_000L
            val snapshot = current.usage.snapshot
            val detail = current.detail
            val reading = detail?.snapshot
            current.copy(
                usage = if (snapshot != null && snapshot.ageAt(now) >= interval) {
                    stale(snapshot, (current.usage as? UsageState.Stale)?.lastError)
                } else current.usage,
                detail = if (reading != null && now - reading.fetchedAt >= interval) {
                    detail.copy(snapshot = reading.copy(stale = true))
                } else detail,
            )
        }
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
                snapshot = previous?.snapshot,
                loading = previous?.snapshot == null,
                problem = previous?.problem,
                refreshing = true,
            ))
        }

        try {
            request(session, fetch = { session.api.monitor(monitorId) }) { result ->
                if (result is ApiResult.Failure && result.error.toProblem() == SnapshotProblem.NotFound) {
                    removeHiddenMonitor(session, monitorId)
                }
                mutableState.update { current ->
                    val detail = current.detail ?: return@update current
                    current.copy(detail = detail.withResult(result, clock.wallTime()))
                }
            }
        } finally {
            mutableState.update { current ->
                val detail = current.detail
                if (detail?.monitorId == monitorId) {
                    current.copy(detail = detail.copy(loading = false, refreshing = false))
                } else {
                    current
                }
            }
        }
    }

    private suspend fun removeHiddenMonitor(session: Session, id: String) {
        mutableState.update { current ->
            val usage = current.usage
            val filtered = usage.snapshot?.withoutMonitorIfPresent(id) ?: return
            val next = if (usage is UsageState.Stale) usage.copy(snapshot = filtered) else fresh(filtered)
            current.copy(usage = next)
        }
        withContext(NonCancellable) {
            if (cacheOrNull { cache.removeMonitor(session.identity, id) } == null) cacheOrNull { cache.clear() }
            onUsageChanged()
        }
    }

    private fun DetailState.withResult(result: ApiResult<MonitorResponse>, now: Long): DetailState = when (result) {
        is ApiResult.Success -> {
            if (result.value.monitor.id == monitorId) copy(
                snapshot = DetailSnapshot(
                    monitor = result.value.monitor,
                    fetchedAt = now,
                    clockSkewMillis = result.value.serverTime - now,
                ),
                problem = null,
            )
            else copy(problem = SnapshotProblem.InvalidResponse)
        }
        is ApiResult.Failure -> {
            val problem = result.error.toProblem()
            val hidden = problem == SnapshotProblem.NotFound
            copy(
                summary = summary.takeUnless { hidden },
                snapshot = snapshot.takeUnless { hidden },
                problem = problem,
            )
        }
        is ApiResult.NotModified -> copy(problem = SnapshotProblem.InvalidResponse)
    }

    private suspend fun <T> request(
        session: Session,
        fetch: suspend () -> ApiResult<T>,
        apply: suspend (ApiResult<T>) -> Unit,
    ) = session.requests.withLock {
        executeRequest(session, fetch)?.let { apply(it) }
    }

    private suspend fun <T> executeRequest(session: Session, fetch: suspend () -> ApiResult<T>): ApiResult<T>? {
        if (session.unauthorized) return null
        val wait = session.retryAt - clock.monotonicTime()
        if (wait > 0) delay(wait)
        val result = fetch()
        val failure = (result as? ApiResult.Failure)?.error
        if (failure !is ApiFailure.Http) return result

        when (failure.kind) {
            HttpFailureKind.RePair -> {
                session.unauthorized = true
                mutableState.update {
                    it.copy(usage = UsageState.Unauthorized, detail = null, refreshing = false, info = null)
                }
                withContext(NonCancellable) {
                    cacheOrNull { cache.clear() }
                    revoke(session.server)
                }
                return null
            }
            HttpFailureKind.RateLimited -> {
                val seconds = failure.retryAfterSeconds ?: mutablePollInterval.value.toLong()
                val millis = seconds.coerceIn(0L, Long.MAX_VALUE / 1_000L) * 1_000L
                session.retryAt = deadline(clock.monotonicTime(), millis)
                persistFailure(session, SnapshotProblem.RateLimited, deadline(clock.wallTime(), millis))
            }
            else -> Unit
        }
        return result
    }

    private suspend fun persistFailure(
        session: Session,
        problem: SnapshotProblem,
        retryUntil: Long? = null,
    ) = withContext(NonCancellable) {
        cacheOrNull { cache.markFailure(session.identity, problem, retryUntil) }
    }

    private fun fresh(snapshot: UsageSnapshot): UsageState =
        if (snapshot.response.monitors.isEmpty()) UsageState.Empty(snapshot) else UsageState.Ready(snapshot)

    private fun stale(snapshot: UsageSnapshot, problem: SnapshotProblem? = null): UsageState.Stale =
        UsageState.Stale(snapshot, snapshot.ageAt(clock.wallTime()), problem)

    private fun unavailable(snapshot: UsageSnapshot?, problem: SnapshotProblem): UsageState = when {
        snapshot != null -> stale(snapshot, problem)
        problem == SnapshotProblem.Unreachable || problem == SnapshotProblem.TimedOut ->
            UsageState.Unreachable(problem)
        else -> UsageState.ServerError(problem)
    }

    private data class WidgetConnection(val session: Session?)

    private class Session(
        val server: PairedServer,
        val identity: SnapshotIdentity,
        val api: ProviderLimitsApi,
        val scope: CoroutineScope,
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

internal enum class WidgetRefreshResult { Read, Completed, Retry }

private const val widgetTimeoutMillis = 5_000L

private fun deadline(now: Long, delay: Long): Long =
    now + delay.coerceAtMost(Long.MAX_VALUE - now)

private fun ApiFailure.toProblem(): SnapshotProblem = when (this) {
    ApiFailure.Network -> SnapshotProblem.Unreachable
    ApiFailure.Timeout -> SnapshotProblem.TimedOut
    ApiFailure.InvalidRequest, ApiFailure.InvalidResponse -> SnapshotProblem.InvalidResponse
    ApiFailure.UnsupportedVersion -> SnapshotProblem.IncompatibleVersion
    ApiFailure.CredentialUnavailable -> SnapshotProblem.CredentialsUnavailable
    is ApiFailure.Http -> when {
        status == 409 -> SnapshotProblem.AlreadyRefreshing
        kind == HttpFailureKind.RateLimited -> SnapshotProblem.RateLimited
        kind == HttpFailureKind.NotFound -> SnapshotProblem.NotFound
        else -> SnapshotProblem.ServerError
    }
}

private suspend fun <T> cacheOrNull(operation: suspend () -> T): T? = try {
    operation()
} catch (_: IOException) {
    null
}
