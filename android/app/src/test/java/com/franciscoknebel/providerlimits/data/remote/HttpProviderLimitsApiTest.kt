package com.franciscoknebel.providerlimits.data.remote

import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class HttpProviderLimitsApiTest {
    private lateinit var server: MockWebServer
    private lateinit var api: HttpProviderLimitsApi
    private val paired = ContractFixtures.decode("pair-response", PairResponse.serializer())
    private var token: String? = paired.deviceToken
    private var tokenReads = 0

    @Before
    fun start() {
        server = MockWebServer()
        server.start()
        api = HttpProviderLimitsApi(checkNotNull(RemoteOrigin.parse(server.url("/").toString()))) {
            tokenReads++
            token
        }
    }

    @After
    fun stop() {
        server.close()
    }

    @Test
    fun allReadRoutesParseTheSharedFixtures() = runBlocking {
        enqueue("health")
        assertEquals(ContractFixtures.decode("health", HealthResponse.serializer()), success(api.health()))
        assertRead("/api/v1/health", authenticated = false)

        enqueue("info")
        assertEquals(ContractFixtures.decode("info", InfoResponse.serializer()), success(api.info()))
        assertRead("/api/v1/info")

        enqueue("monitors")
        assertEquals(ContractFixtures.decode("monitors", MonitorsResponse.serializer()), success(api.monitors()))
        assertRead("/api/v1/monitors")

        enqueue("monitor")
        val detail = success(api.monitor("legacy-codex"))
        assertEquals(ContractFixtures.decode("monitor", MonitorResponse.serializer()), detail)
        assertEquals(FieldValue.Number(42.5), detail.monitor.fields.first().value)
        assertRead("/api/v1/monitors/legacy-codex")

        enqueue("usage")
        assertEquals(ContractFixtures.decode("usage", MonitorsResponse.serializer()), success(api.usage()))
        assertRead("/api/v1/usage")
        assertEquals(4, tokenReads)
    }

    @Test
    fun pairingPostsOnlyTheContractBodyAndNeverReadsTheTokenSource() = runBlocking {
        val request = ContractFixtures.decode("pair-request", PairRequest.serializer())
        enqueue("pair-response")
        val result = success(api.pair(request))
        assertTrue(result == paired)
        val sent = recordedRequest()
        assertEquals("POST", sent.method)
        assertEquals("/api/v1/pair", sent.target)
        assertNull(sent.headers["Authorization"])
        assertTrue(sent.headers["Content-Type"]?.startsWith("application/json") == true)
        val sentBody = runCatching {
            apiJson.decodeFromString(PairRequest.serializer(), checkNotNull(sent.body).utf8())
        }.getOrNull()
        assertTrue(sentBody == request)
        assertEquals(0, tokenReads)
        assertFalse(request.toString().contains(request.code))
        assertFalse(result.toString().contains(result.deviceToken))
    }

    @Test
    fun everyErrorFixtureMapsToItsHttpOutcome() = runBlocking {
        data class Case(val fixture: String, val status: Int, val kind: HttpFailureKind)
        val cases = listOf(
            Case("invalid_pairing_code", 400, HttpFailureKind.BadRequest),
            Case("invalid_pairing_code", 413, HttpFailureKind.PayloadTooLarge),
            Case("unauthorized", 401, HttpFailureKind.RePair),
            Case("forbidden_origin", 403, HttpFailureKind.Forbidden),
            Case("pairing_disabled", 403, HttpFailureKind.Forbidden),
            Case("not_found", 404, HttpFailureKind.NotFound),
            Case("method_not_allowed", 405, HttpFailureKind.MethodNotAllowed),
            Case("too_many_devices", 409, HttpFailureKind.DeviceLimit),
            Case("pairing_code_expired", 410, HttpFailureKind.PairingExpired),
            Case("pairing_rate_limited", 429, HttpFailureKind.RateLimited),
            Case("rate_limited", 429, HttpFailureKind.RateLimited),
            Case("internal_error", 500, HttpFailureKind.ServerError),
        )
        val request = ContractFixtures.decode("pair-request", PairRequest.serializer())
        for ((fixture, status, kind) in cases) {
            enqueue(fixture, status, if (status == 429) "Retry-After" to "25" else null)
            val result = when (fixture) {
                "invalid_pairing_code", "pairing_disabled", "too_many_devices",
                "pairing_code_expired", "pairing_rate_limited" -> api.pair(request)
                else -> api.info()
            }
            val error = ContractFixtures.decode(fixture, ErrorEnvelope.serializer()).error
            assertEquals(ApiFailure.Http(status, kind, error.code, if (status == 429) 25L else null), failure(result))
        }
        assertEquals(cases.size, server.requestCount)
    }

    @Test
    fun aServiceUnavailableRetryHintCannotReplayAPairingCode() = runBlocking {
        val request = ContractFixtures.decode("pair-request", PairRequest.serializer())
        server.enqueue(MockResponse.Builder().code(503).addHeader("Retry-After", "0").build())
        enqueue("pair-response")
        val result = api.pair(request)
        assertEquals(1, server.requestCount)
        assertEquals(503, (failure(result) as ApiFailure.Http).status)
        val sent = recordedRequest()
        assertEquals(checkNotNull(sent.body).size.toString(), sent.headers["Content-Length"])
    }

    @Test
    fun aLostPairingResponseDoesNotReplayTheCode() = runBlocking {
        val request = ContractFixtures.decode("pair-request", PairRequest.serializer())
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        enqueue("pair-response")
        assertEquals(ApiFailure.Network, failure(api.pair(request)))
        assertEquals(1, server.requestCount)
        assertEquals(0, tokenReads)
    }

    @Test
    fun aClosedListConnectionDoesNotLoseTheNextDetailRead() = runBlocking {
        server.enqueue(MockResponse.Builder()
            .body(ContractFixtures.read("usage"))
            .onResponseEnd(SocketEffect.CloseSocket())
            .build())
        enqueue("monitor")
        success(api.usage())
        val list = assertRead("/api/v1/usage")
        val detail = success(api.monitor("legacy-codex"))
        assertEquals("legacy-codex", detail.monitor.id)
        val read = assertRead("/api/v1/monitors/legacy-codex")
        assertTrue(read.connectionIndex != list.connectionIndex)
        assertEquals(2, server.requestCount)
    }

    @Test
    fun missingOrInvalidStoredCredentialsStopAuthenticatedReadsBeforeDispatch() = runBlocking {
        for (unusable in listOf(null, "", "invalid")) {
            token = unusable
            server.enqueue(MockResponse.Builder().code(401).build())
            assertEquals(ApiFailure.CredentialUnavailable, failure(api.usage()))
        }
        assertEquals(3, tokenReads)
        assertEquals(0, server.requestCount)
    }

    @Test
    fun etagsAreRevalidatedAndEachReadGetsTheCurrentToken() = runBlocking {
        val etag = "W/\"snapshot\""
        enqueue("usage", header = "ETag" to etag)
        assertEquals(etag, (api.usage() as ApiResult.Success).etag)
        assertRead("/api/v1/usage")
        token = ContractFixtures.decode("pair-request", PairRequest.serializer()).code
        server.enqueue(MockResponse.Builder().code(304).addHeader("ETag", etag).build())
        assertEquals(ApiResult.NotModified(etag), api.usage(etag))
        val sent = assertRead("/api/v1/usage")
        assertEquals(etag, sent.headers["If-None-Match"])
        assertEquals(2, tokenReads)
    }

    @Test
    fun a304RequiresAConditionalRequestAndCannotReplaceTheCachedRepresentation() = runBlocking {
        for (tag in listOf(null, "invalid", "bad\nvalue")) {
            server.enqueue(MockResponse.Builder().code(304).build())
            assertEquals(ApiFailure.InvalidResponse, failure(api.usage(tag)))
            assertNull(assertRead("/api/v1/usage").headers["If-None-Match"])
        }
        val sent = "\"snapshot\""
        for (other in listOf("\"different\"", "invalid")) {
            server.enqueue(MockResponse.Builder().code(304).addHeader("ETag", other).build())
            assertEquals(ApiFailure.InvalidResponse, failure(api.usage(sent)))
        }
        server.enqueue(MockResponse.Builder().code(304).build())
        assertEquals(ApiResult.NotModified(null), api.usage(sent))
        server.enqueue(MockResponse.Builder().code(304).addHeader("ETag", "W/$sent").build())
        assertEquals(ApiResult.NotModified("W/$sent"), api.usage(sent))
    }

    @Test
    fun malformedPayloadsAndUnexpectedStatusesAreTypedFailures() = runBlocking {
        server.enqueue(MockResponse.Builder().body("{").build())
        assertEquals(ApiFailure.InvalidResponse, failure(api.health()))

        server.enqueue(MockResponse.Builder().body("""{"apiVersion":2,"status":"ok"}""").build())
        assertEquals(ApiFailure.UnsupportedVersion, failure(api.health()))

        server.enqueue(MockResponse.Builder().code(401).body("unavailable").build())
        assertEquals(HttpFailureKind.RePair, (failure(api.info()) as ApiFailure.Http).kind)

        server.enqueue(MockResponse.Builder().code(418).build())
        assertEquals(ApiFailure.Http(418, HttpFailureKind.UnexpectedStatus, null, null), failure(api.info()))
    }

    @Test
    fun returnsUnsupportedRedirectWithoutForwardingAuthorization() = runBlocking {
        MockWebServer().use { redirected ->
            redirected.start()
            server.enqueue(
                MockResponse.Builder().code(302).addHeader("Location", redirected.url("/")).build(),
            )
            assertEquals(ApiFailure.Http(302, HttpFailureKind.UnexpectedStatus, null, null), failure(api.usage()))
            assertRead("/api/v1/usage")
            assertEquals(0, redirected.requestCount)
        }
    }

    @Test
    fun connectionFailuresAndUnsupportedMonitorIdsHaveStableResults() = runBlocking {
        assertEquals(ApiFailure.InvalidRequest, failure(api.monitor("monitor / invalid")))
        assertEquals(0, server.requestCount)
        server.close()
        assertEquals(ApiFailure.Network, failure(api.info()))
    }

    @Test
    fun unknownEnumsAndAllScalarFieldTypesDecodeSafely() {
        val fixture = ContractFixtures.read("monitor").replace("\"provider\": \"codex\"", "\"provider\": \"future\"")
        assertEquals(Provider.Unknown, apiJson.decodeFromString(MonitorResponse.serializer(), fixture).monitor.provider)
        val types = mapOf(
            "3.5" to FieldValue.Number(3.5),
            "true" to FieldValue.Boolean(true),
            "\"42\"" to FieldValue.Text("42"),
            "null" to FieldValue.Null,
        )
        for ((json, expected) in types) {
            assertEquals(expected, apiJson.decodeFromString(FieldValue.serializer(), json))
        }
    }

    @Test
    fun invalidPrimaryPercentagesAreRejectedOnEveryMonitorRoute() = runBlocking {
        for (field in listOf("42.5", "57.5")) {
            for (invalid in listOf("-0.01", "100.01", "95")) {
                for (name in listOf("usage", "monitors", "monitor")) {
                    val body = ContractFixtures.read(name).replaceFirst(field, invalid)
                    server.enqueue(MockResponse.Builder().body(body).build())
                    val result = when (name) {
                        "usage" -> api.usage()
                        "monitors" -> api.monitors()
                        else -> api.monitor("legacy-codex")
                    }
                    assertEquals(ApiFailure.InvalidResponse, failure(result))
                }
            }
        }
    }

    @Test
    fun snapshotTimestampsAndPrimaryStatusMustMeetTheContract() = runBlocking {
        for (name in listOf("info", "usage", "monitors", "monitor")) {
            val body = ContractFixtures.read(name)
            val fields = if (name == "info") listOf("startedAt") else listOf("lastUpdated", "resetAt")
            val invalid = (fields + listOf("serverTime", "lastRefreshAt")).map { field ->
                body.replaceFirst(Regex(""""$field": [0-9]+"""), """"$field": -1""")
            }.toMutableList()
            if (name != "info") {
                invalid += body.replaceFirst(Regex("""("primary": \{[^}]*"status": )"ok""""), """$1"error"""")
            }
            if (name == "monitor") {
                invalid += body.replaceFirst("legacy-codex", "bad/id")
                invalid += body.replaceFirst("legacy-codex", "different-id")
                invalid += body.replaceFirst(Regex("""("fields":[^}]*"resetAt": )[0-9]+"""), "$1-1")
            }
            for (payload in invalid) {
                assertTrue(payload != body)
                server.enqueue(MockResponse.Builder().body(payload).build())
                val result = when (name) {
                    "info" -> api.info()
                    "usage" -> api.usage()
                    "monitors" -> api.monitors()
                    else -> api.monitor("legacy-codex")
                }
                assertEquals(ApiFailure.InvalidResponse, failure(result))
            }
        }
    }

    @Test
    fun quotedScalarsAreNotNumbersOrBooleans() = runBlocking {
        for (name in listOf("info", "usage", "monitors", "monitor")) {
            val body = ContractFixtures.read(name)
            val common = listOf("apiVersion", "serverTime", "lastRefreshAt")
            val extra = if (name == "info") listOf("startedAt") else listOf(
                "lastUpdated", "resetAt", "usedPercent", "remainingPercent", "enabled", "fromCache",
            )
            for (field in common + extra) {
                val token = Regex("""("$field": )([0-9.]+|true|false)""")
                val payload = body.replaceFirst(token, """$1"$2"""")
                assertTrue(payload != body)
                server.enqueue(MockResponse.Builder().body(payload).build())
                val result = when (name) {
                    "info" -> api.info()
                    "usage" -> api.usage()
                    "monitors" -> api.monitors()
                    else -> api.monitor("legacy-codex")
                }
                assertEquals("$name.$field", ApiResult.Failure(ApiFailure.InvalidResponse), result)
            }
        }
    }

    @Test
    fun malformedScalarsAndOverflowCannotBecomeValidReadings() = runBlocking {
        val body = ContractFixtures.read("usage")
        val replacements = mapOf(
            "serverTime" to listOf("1e", "1e+", "1.5", "01", "+1", "18446744073709551616", "9223372036854775808", "1e40"),
            "apiVersion" to listOf("18446744073709551617", "4294967297", "01"),
            "enabled" to listOf("TRUE", "True", "1"),
            "fromCache" to listOf("FALSE", "False", "0"),
            "usedPercent" to listOf("+42.5", "042.5", "42.5f", "42.5e", "4.25e1."),
        )
        for ((field, tokens) in replacements) {
            val original = Regex("""("$field": )([0-9.]+|true|false)""")
            for (token in tokens) {
                val payload = body.replaceFirst(original, "$1" + token)
                assertTrue(payload.contains(""""$field": $token,"""))
                server.enqueue(MockResponse.Builder().body(payload).build())
                assertEquals("$field=$token", ApiResult.Failure(ApiFailure.InvalidResponse), api.usage())
            }
        }
        for (token in listOf("TRUE", "042.5", "+42.5", "42.5f")) {
            val detail = ContractFixtures.read("monitor").replaceFirst(""""value": 42.5""", """"value": $token""")
            assertTrue(detail.contains(""""value": $token"""))
            server.enqueue(MockResponse.Builder().body(detail).build())
            assertEquals(ApiResult.Failure(ApiFailure.InvalidResponse), api.monitor("legacy-codex"))
        }
    }

    @Test
    fun validNumericExponentsPreserveExactIntegerValues() = runBlocking {
        val body = ContractFixtures.read("usage")
            .replaceFirst("1764960000000", "1.76496e12")
            .replaceFirst("42.5", "4.25E+1")
        server.enqueue(MockResponse.Builder().body(body).build())
        assertEquals(ContractFixtures.decode("usage", MonitorsResponse.serializer()), success(api.usage()))
        assertEquals(Long.MAX_VALUE, apiJson.decodeFromString(ApiLongSerializer, Long.MAX_VALUE.toString()))
        assertEquals(Long.MIN_VALUE, apiJson.decodeFromString(ApiLongSerializer, Long.MIN_VALUE.toString()))
    }

    @Test
    fun pendingAndDisabledMonitorsCannotCarryReadings() = runBlocking {
        val usage = ContractFixtures.decode("usage", MonitorsResponse.serializer())
        val detail = ContractFixtures.decode("monitor", MonitorResponse.serializer())
        val active = usage.monitors.first()
        for (status in listOf(MonitorStatus.Pending, MonitorStatus.Disabled)) {
            val inactive = active.copy(
                status = status, enabled = status == MonitorStatus.Pending,
                health = null, primary = null, lastUpdated = null,
            )
            val invalid = listOf(
                inactive.copy(enabled = !inactive.enabled),
                inactive.copy(health = active.health),
                inactive.copy(lastUpdated = active.lastUpdated),
                inactive.copy(primary = active.primary),
                active.copy(status = status, enabled = inactive.enabled),
            )
            for (item in invalid) {
                val body = apiJson.encodeToString(MonitorsResponse.serializer(), usage.copy(monitors = listOf(item)))
                server.enqueue(MockResponse.Builder().body(body).build())
                assertEquals(ApiResult.Failure(ApiFailure.InvalidResponse), api.usage())
                server.enqueue(MockResponse.Builder().body(body).build())
                assertEquals(ApiResult.Failure(ApiFailure.InvalidResponse), api.monitors())
            }
            val monitor = detail.monitor.copy(
                status = status, enabled = inactive.enabled, health = null, primary = null, lastUpdated = null,
            )
            val body = apiJson.encodeToString(MonitorResponse.serializer(), detail.copy(monitor = monitor))
            server.enqueue(MockResponse.Builder().body(body).build())
            assertEquals(ApiResult.Failure(ApiFailure.InvalidResponse), api.monitor(monitor.id))
            val empty = detail.copy(monitor = monitor.copy(fields = emptyList()))
            server.enqueue(MockResponse.Builder().body(apiJson.encodeToString(MonitorResponse.serializer(), empty)).build())
            assertEquals(empty, success(api.monitor(monitor.id)))
        }
    }

    @Test
    fun invalidOrDuplicateMonitorIdsAreRejectedBeforeCaching() = runBlocking {
        for (replacement in listOf("legacy-codex", "bad/id", "x".repeat(1008))) {
            val json = ContractFixtures.read("usage").replace("legacy-claude", replacement)
            server.enqueue(MockResponse.Builder().body(json).build())
            assertEquals(ApiFailure.InvalidResponse, failure(api.usage()))
        }
    }

    @Test
    fun definitiveErrorsReachTheCallerBeforeOkHttpDiscardsUnreadBytes() {
        for (status in listOf(401, 404, 429)) {
            var closed = false
            val body = object : ResponseBody() {
                override fun contentLength() = 2L
                override fun contentType() = null
                override fun source(): Nothing = error("Must not read the optional error body")
                override fun close() { closed = true }
            }
            val response = Response.Builder()
                .request(Request.Builder().url(server.url("/")).build())
                .protocol(Protocol.HTTP_1_1)
                .code(status)
                .message("Error")
                .body(body)
                .build()
            var delivered = false
            api.deliverResponse(response, MonitorsResponse.serializer()) {
                assertFalse(closed)
                assertEquals(status, (failure(it) as ApiFailure.Http).status)
                delivered = true
            }
            assertTrue(delivered)
            assertTrue(closed)
        }
    }

    @Test
    fun truncatedErrorBodiesPreserveRevocationAndBackoff() = runBlocking {
        for (code in listOf(401, 429)) {
            server.enqueue(MockResponse.Builder().code(code).body("{").setHeader("Content-Length", 100)
                .addHeader("Retry-After", "25").addHeader("Connection", "close").build())
            val result = failure(api.usage()) as ApiFailure.Http
            assertEquals(if (code == 401) HttpFailureKind.RePair else HttpFailureKind.RateLimited, result.kind)
            assertEquals(if (code == 429) 25L else null, result.retryAfterSeconds)
        }
    }

    @Test
    fun oversizedFixedAndChunkedResponsesAreRejectedWithoutLosingHttpStatus() = runBlocking {
        val json = ContractFixtures.read("usage") + " ".repeat(1_048_576)
        server.enqueue(MockResponse.Builder().body(json).build())
        server.enqueue(MockResponse.Builder().chunkedBody(json, 8192).build())
        repeat(2) { assertEquals(ApiFailure.InvalidResponse, failure(api.usage())) }
        for (status in listOf(401, 429)) {
            server.enqueue(MockResponse.Builder().code(status).addHeader("Retry-After", "23")
                .chunkedBody(" ".repeat(16385), 2048).build())
            val http = failure(api.usage()) as ApiFailure.Http
            assertEquals(if (status == 401) HttpFailureKind.RePair else HttpFailureKind.RateLimited, http.kind)
            assertEquals(if (status == 429) 23L else null, http.retryAfterSeconds)
        }
    }

    @Test
    fun unusableEtagsDoNotBreakTheNextRefresh() = runBlocking {
        for (invalid in listOf("unquoted", "*", "\"non ascii é\"", "bad\nvalue", "\"a\", \"b\"", "x".repeat(1025))) {
            enqueue("usage", header = "ETag" to "unquoted")
            assertNull((api.usage(invalid) as ApiResult.Success).etag)
            assertNull(assertRead("/api/v1/usage").headers["If-None-Match"])
        }
    }

    private fun enqueue(fixture: String, status: Int = 200, header: Pair<String, String>? = null) {
        val response = MockResponse.Builder().code(status).body(ContractFixtures.read(fixture))
        header?.let { response.addHeader(it.first, it.second) }
        server.enqueue(response.build())
    }

    private fun recordedRequest(): RecordedRequest =
        checkNotNull(server.takeRequest(1, TimeUnit.SECONDS))

    private fun assertRead(path: String, authenticated: Boolean = true): RecordedRequest {
        val request = recordedRequest()
        assertEquals(path, request.target)
        assertEquals("GET", request.method)
        assertEquals(0L, request.bodySize)
        assertTrue(request.headers["User-Agent"]?.startsWith("ProviderLimits-Android/") == true)
        if (authenticated) assertTrue(request.headers["Authorization"] == "Bearer $token")
        else assertNull(request.headers["Authorization"])
        return request
    }

    private fun <T> success(result: ApiResult<T>): T = when (result) {
        is ApiResult.Success -> result.value
        is ApiResult.Failure -> throw AssertionError("Expected success, got ${result.error.javaClass.simpleName}")
        is ApiResult.NotModified -> throw AssertionError("Expected success, got NotModified")
    }

    private fun failure(result: ApiResult<*>): ApiFailure = (result as ApiResult.Failure).error
}
