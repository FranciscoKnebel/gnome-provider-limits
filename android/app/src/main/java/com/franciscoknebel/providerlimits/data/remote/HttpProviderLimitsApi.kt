package com.franciscoknebel.providerlimits.data.remote

import com.franciscoknebel.providerlimits.BuildConfig
import java.io.IOException
import java.io.InterruptedIOException
import java.net.Proxy
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.math.abs
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import okio.BufferedSink

internal val apiJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

class HttpProviderLimitsApi(
    private val origin: RemoteOrigin,
    private val tokenSource: DeviceTokenSource,
) : ProviderLimitsApi {
    private val client = OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        // The desktop may close an idle socket between polls. Do not replay a Pairing Code.
        .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.SECONDS)
        .callTimeout(10, TimeUnit.SECONDS)
        .addInterceptor(DeviceAuthorizationInterceptor)
        .build()

    override suspend fun health(etag: String?): ApiResult<HealthResponse> =
        get("health", etag, HealthResponse.serializer(), authenticated = false)

    override suspend fun pair(request: PairRequest): ApiResult<PairResponse> {
        val body = PairingBody(apiJson.encodeToString(PairRequest.serializer(), request).encodeToByteArray())
        val result = send(requestFor("pair").post(body).build(), PairResponse.serializer())
        if (result is ApiResult.Success && (
            !isIdentifier(result.value.deviceId) || !isIdentifier(result.value.serverId) ||
                !isCredential(result.value.deviceToken)
            )
        ) return ApiResult.Failure(ApiFailure.InvalidResponse)
        return result
    }

    override suspend fun info(etag: String?): ApiResult<InfoResponse> =
        get("info", etag, InfoResponse.serializer())

    override suspend fun monitors(etag: String?): ApiResult<MonitorsResponse> =
        get("monitors", etag, MonitorsResponse.serializer())

    override suspend fun monitor(id: String, etag: String?): ApiResult<MonitorResponse> {
        if (!monitorId.matches(id)) return ApiResult.Failure(ApiFailure.InvalidRequest)
        return get("monitors/$id", etag, MonitorResponse.serializer())
    }

    override suspend fun usage(etag: String?): ApiResult<UsageResponse> =
        get("usage", etag, MonitorsResponse.serializer())

    private suspend fun <T : VersionedResponse> get(
        route: String,
        etag: String?,
        serializer: DeserializationStrategy<T>,
        authenticated: Boolean = true,
    ): ApiResult<T> {
        val request = requestFor(route)
        etag?.takeIf(::usableETag)?.let { request.header("If-None-Match", it) }
        if (authenticated) {
            val token = try {
                tokenSource.readToken()
            } catch (_: IOException) {
                return ApiResult.Failure(ApiFailure.CredentialUnavailable)
            } catch (_: GeneralSecurityException) {
                return ApiResult.Failure(ApiFailure.CredentialUnavailable)
            } catch (_: ProviderException) {
                return ApiResult.Failure(ApiFailure.CredentialUnavailable)
            }
            if (token == null || !isCredential(token)) return ApiResult.Failure(ApiFailure.CredentialUnavailable)
            request.tag(DeviceAuthorization::class.java, DeviceAuthorization(token))
        }
        return send(request.build(), serializer)
    }

    private fun requestFor(route: String): Request.Builder = Request.Builder()
        .url(origin.url.newBuilder().addPathSegments("api/v1/$route").build())
        .header("User-Agent", "ProviderLimits-Android/${BuildConfig.VERSION_NAME}")
        .header("Accept", "application/json")

    private suspend fun <T : VersionedResponse> send(
        request: Request,
        serializer: DeserializationStrategy<T>,
    ): ApiResult<T> = suspendCancellableCoroutine { continuation ->
        val call = client.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resume(networkFailure(e))
            }

            override fun onResponse(call: Call, response: Response) {
                deliverResponse(response, serializer) { continuation.resume(it) }
            }
        })
    }

    internal fun <T : VersionedResponse> deliverResponse(
        response: Response,
        serializer: DeserializationStrategy<T>,
        deliver: (ApiResult<T>) -> Unit,
    ) {
        response.use {
            val result = try {
                readResponse(it, serializer)
            } catch (_: SerializationException) {
                ApiResult.Failure(ApiFailure.InvalidResponse)
            } catch (error: IOException) {
                networkFailure(error)
            }
            // Closing an unread body may block past the widget request deadline.
            deliver(result)
        }
    }

    private fun <T : VersionedResponse> readResponse(
        response: Response,
        serializer: DeserializationStrategy<T>,
    ): ApiResult<T> {
        val etag = response.header("ETag")?.takeIf(::usableETag)
        return when {
            response.code == 304 -> {
                val sent = response.request.header("If-None-Match")
                if (sent == null || (response.header("ETag") != null && etag?.removePrefix("W/") != sent.removePrefix("W/"))) {
                    return ApiResult.Failure(ApiFailure.InvalidResponse)
                }
                ApiResult.NotModified(etag)
            }
            response.code != 200 -> ApiResult.Failure(response.toFailure())
            else -> {
                val body = response.body.readBounded(MAX_RESPONSE_BYTES) ?: return ApiResult.Failure(ApiFailure.InvalidResponse)
                val value = apiJson.decodeFromString(serializer, body)
                if (value.apiVersion != 1) return ApiResult.Failure(ApiFailure.UnsupportedVersion)
                if (value is SnapshotResponse && !value.isValid(response.request)) {
                    return ApiResult.Failure(ApiFailure.InvalidResponse)
                }
                ApiResult.Success(value, etag)
            }
        }
    }

    private class PairingBody(private val bytes: ByteArray) : RequestBody() {
        override fun isOneShot() = true
        override fun contentType() = "application/json".toMediaType()
        override fun contentLength() = bytes.size.toLong()
        override fun writeTo(sink: BufferedSink) {
            sink.write(bytes)
        }
    }
}

private const val MAX_RESPONSE_BYTES = 1_048_576L
private const val MAX_ERROR_BYTES = 16_384L
private val monitorId = Regex("[A-Za-z0-9_-]{1,1007}")

private fun SnapshotResponse.isValid(request: Request): Boolean {
    if (serverTime < 0 || (lastRefreshAt ?: 0L) < 0) return false
    return when (this) {
        is InfoResponse -> startedAt >= 0 && extensionVersion.isNotEmpty()
        is MonitorsResponse -> {
            val ids = mutableSetOf<String>()
            monitors.all { it.isValid() && ids.add(it.id) }
        }
        is MonitorResponse -> monitor.id == request.url.pathSegments.last() &&
            monitor.asSummary().isValid() &&
            monitor.statusFields.none { it.isEmpty() } && monitor.panelFields.none { it.isEmpty() } &&
            monitor.fields.all { it.name.isNotEmpty() && (it.resetAt ?: 0L) >= 0 }
        else -> false
    }
}

private fun MonitorSummary.isValid(): Boolean =
    monitorId.matches(id) && (lastUpdated ?: 0L) >= 0 && primary.isValid()

private fun ResponseBody.readBounded(limit: Long): String? {
    if (contentLength() > limit || source().request(limit + 1)) return null
    return string()
}

private fun PrimaryField?.isValid(): Boolean =
    this == null || (
        status == FieldStatus.Ok && field.isNotEmpty() && (resetAt ?: 0L) >= 0 &&
            usedPercent in 0.0..100.0 && remainingPercent in 0.0..100.0 &&
            abs(usedPercent + remainingPercent - 100.0) <= 1e-9
        )

private fun usableETag(value: String): Boolean {
    if (value.length > 1024) return false
    val tag = value.removePrefix("W/")
    return tag.length >= 2 && tag.first() == '"' && tag.last() == '"' &&
        tag.substring(1, tag.lastIndex).all { it == '!' || it in '#'..'~' }
}

private class DeviceAuthorization(val token: String) {
    override fun toString(): String = "DeviceAuthorization(redacted)"
}

private object DeviceAuthorizationInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val authorization = request.tag(DeviceAuthorization::class.java) ?: return chain.proceed(request)
        return chain.proceed(
            request.newBuilder()
                .header("Authorization", "Bearer ${authorization.token}")
                .tag(DeviceAuthorization::class.java, null)
                .build(),
        )
    }
}

private fun networkFailure(error: IOException): ApiResult.Failure = ApiResult.Failure(
    if (error is InterruptedIOException) ApiFailure.Timeout else ApiFailure.Network,
)

private fun Response.toFailure(): ApiFailure.Http {
    val kind = when (code) {
        400 -> HttpFailureKind.BadRequest
        401 -> HttpFailureKind.RePair
        403 -> HttpFailureKind.Forbidden
        404 -> HttpFailureKind.NotFound
        405 -> HttpFailureKind.MethodNotAllowed
        409 -> HttpFailureKind.DeviceLimit
        410 -> HttpFailureKind.PairingExpired
        413 -> HttpFailureKind.PayloadTooLarge
        429 -> HttpFailureKind.RateLimited
        in 500..599 -> HttpFailureKind.ServerError
        else -> HttpFailureKind.UnexpectedStatus
    }
    // These v1 outcomes are unambiguous from the headers. Never wait for their optional bodies.
    val errorCode = when (code) {
        401 -> ApiErrorCode.Unauthorized
        404 -> ApiErrorCode.NotFound
        429 -> if (request.method == "POST") ApiErrorCode.PairingRateLimited else ApiErrorCode.RateLimited
        else -> try {
            body.readBounded(MAX_ERROR_BYTES)?.let { apiJson.decodeFromString(ErrorEnvelope.serializer(), it).error.code }
        } catch (_: SerializationException) {
            null
        } catch (_: IOException) {
            null
        }
    }
    val retryAfter = if (code == 429) {
        header("Retry-After")?.trim()?.toLongOrNull()?.takeIf { it >= 0 }
    } else null
    return ApiFailure.Http(code, kind, errorCode, retryAfter)
}
