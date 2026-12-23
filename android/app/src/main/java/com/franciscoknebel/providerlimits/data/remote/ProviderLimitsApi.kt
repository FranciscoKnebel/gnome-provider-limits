package com.franciscoknebel.providerlimits.data.remote

interface ProviderLimitsApi {
    suspend fun health(etag: String? = null): ApiResult<HealthResponse>
    suspend fun pair(request: PairRequest): ApiResult<PairResponse>
    suspend fun info(etag: String? = null): ApiResult<InfoResponse>
    suspend fun monitors(etag: String? = null): ApiResult<MonitorsResponse>
    suspend fun monitor(id: String, etag: String? = null): ApiResult<MonitorResponse>
    suspend fun usage(etag: String? = null): ApiResult<UsageResponse>
}

fun interface DeviceTokenSource {
    suspend fun readToken(): String?
}

sealed interface ApiResult<out T> {
    data class Success<T>(val value: T, val etag: String?) : ApiResult<T>
    data class NotModified(val etag: String?) : ApiResult<Nothing>
    data class Failure(val error: ApiFailure) : ApiResult<Nothing>
}

sealed interface ApiFailure {
    data object Network : ApiFailure
    data object CredentialUnavailable : ApiFailure
    data object Timeout : ApiFailure
    data object InvalidRequest : ApiFailure
    data object InvalidResponse : ApiFailure
    data object UnsupportedVersion : ApiFailure

    data class Http(
        val status: Int,
        val kind: HttpFailureKind,
        val code: ApiErrorCode?,
        val retryAfterSeconds: Long?,
    ) : ApiFailure
}

enum class HttpFailureKind {
    BadRequest,
    RePair,
    Forbidden,
    NotFound,
    MethodNotAllowed,
    DeviceLimit,
    PairingExpired,
    PayloadTooLarge,
    RateLimited,
    ServerError,
    UnexpectedStatus,
}
