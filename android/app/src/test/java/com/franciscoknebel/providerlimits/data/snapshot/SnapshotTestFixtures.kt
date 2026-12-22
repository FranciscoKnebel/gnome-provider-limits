package com.franciscoknebel.providerlimits.data.snapshot

import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.FakeProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.InfoResponse
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime

@OptIn(ExperimentalCoroutinesApi::class)
internal class TestSnapshotClock(private val scope: TestScope, private val start: Long) : SnapshotClock {
    override fun wallTime() = start + scope.currentTime
    override fun monotonicTime() = scope.currentTime
}

internal class RecordingApi(var result: ApiResult<UsageResponse>) : ProviderLimitsApi by FakeProviderLimitsApi() {
    var about: ApiResult<InfoResponse> = ApiResult.Failure(ApiFailure.InvalidResponse)
    var infoReads = 0
    val validators = mutableListOf<String?>()
    val requestedDetails = mutableListOf<String>()
    var usageOverride: (suspend () -> ApiResult<UsageResponse>)? = null
    var detailOverride: (suspend () -> ApiResult<MonitorResponse>)? = null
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
