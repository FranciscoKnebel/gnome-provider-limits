package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.InfoResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorsResponse
import com.franciscoknebel.providerlimits.data.remote.PairRequest
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent

@OptIn(ExperimentalCoroutinesApi::class)
internal class TestSnapshotClock(private val scope: TestScope, private val start: Long) : SnapshotClock {
    override fun wallTime() = start + scope.currentTime
    override fun monotonicTime() = scope.currentTime
}

internal class RecordingApi(var result: ApiResult<UsageResponse>) : ProviderLimitsApi {
    var about: ApiResult<InfoResponse> = ApiResult.Failure(ApiFailure.InvalidResponse)
    var infoReads = 0
    val validators = mutableListOf<String?>()
    val requestedDetails = mutableListOf<String>()
    var usageOverride: (suspend () -> ApiResult<UsageResponse>)? = null
    var detailOverride: (suspend () -> ApiResult<MonitorResponse>)? = null

    override suspend fun health(etag: String?): Nothing = error("Unexpected health request")
    override suspend fun pair(request: PairRequest): Nothing = error("Unexpected pairing request")
    override suspend fun monitors(etag: String?): Nothing = error("Unexpected monitors request")

    override suspend fun info(etag: String?): ApiResult<InfoResponse> {
        infoReads++
        return about
    }

    override suspend fun usage(etag: String?): ApiResult<UsageResponse> {
        validators += etag
        return usageOverride?.invoke() ?: result
    }

    override suspend fun monitor(id: String, etag: String?): ApiResult<MonitorResponse> {
        requestedDetails += id
        return detailOverride?.invoke() ?: ApiResult.Failure(ApiFailure.InvalidResponse)
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal fun TestScope.startWithSelectedMonitor(): Pair<SnapshotHarness, MonitorResponse> {
    val h = SnapshotHarness(this)
    val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
    h.api.detailOverride = { ApiResult.Success(detail, null) }
    runCurrent()
    h.repository.selectMonitor(detail.monitor.id)
    h.repository.onMainStarted()
    runCurrent()
    return h to detail
}

internal class SnapshotHarness(scope: TestScope, val cache: TestSnapshotCache = TestSnapshotCache()) {
    val servers = MutableStateFlow<PairedServer?>(firstServer)
    val api = RecordingApi(ApiResult.Success(usage, firstTag))
    val alternate = RecordingApi(api.result)
    var widgetRedraws = 0
    val revoked = mutableListOf<PairedServer>()
    val clock = TestSnapshotClock(scope, usage.serverTime - 2_000)
    val repository = SnapshotRepository(
        scope.backgroundScope,
        servers,
        { if (it == firstServer) api else alternate },
        { server ->
            revoked += server
            servers.value = null
        },
        cache,
        appVersion,
        clock,
        onUsageChanged = { widgetRedraws++ },
    )
    val state get() = repository.state.value

    companion object {
        val usage = ContractFixtures.decode("usage", MonitorsResponse.serializer())
        val firstServer = PairedServer("test-server", "http://127.0.0.1:47821", "first", "Desktop")
        const val appVersion = "0.1.0"
        const val firstTag = "W/\"snapshot\""
        const val secondTag = "W/\"snapshot-v2\""
    }
}
