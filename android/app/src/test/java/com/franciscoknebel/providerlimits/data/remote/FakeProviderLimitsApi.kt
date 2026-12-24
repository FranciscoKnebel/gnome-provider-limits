package com.franciscoknebel.providerlimits.data.remote

class FakeProviderLimitsApi : ProviderLimitsApi {
    var healthResult: ApiResult<HealthResponse> = unavailable
    var pairResult: ApiResult<PairResponse> = unavailable
    var infoResult: ApiResult<InfoResponse> = unavailable
    var monitorsResult: ApiResult<MonitorsResponse> = unavailable
    var monitorResult: ApiResult<MonitorResponse> = unavailable
    var usageResult: ApiResult<UsageResponse> = unavailable

    override suspend fun health(etag: String?) = healthResult
    override suspend fun pair(request: PairRequest) = pairResult
    override suspend fun info(etag: String?) = infoResult
    override suspend fun monitors(etag: String?) = monitorsResult
    override suspend fun monitor(id: String, etag: String?) = monitorResult
    override suspend fun usage(etag: String?) = usageResult

    private companion object {
        val unavailable = ApiResult.Failure(ApiFailure.Network)
    }
}
