package com.franciscoknebel.providerlimits.data.remote

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import okhttp3.HttpUrl

private val credential = Regex("[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]")

internal fun isCredential(value: String): Boolean = credential.matches(value)

internal fun isIdentifier(value: String): Boolean =
    value.isNotBlank() && value.none { it.isISOControl() }

class RemoteOrigin private constructor(internal val url: HttpUrl) {
    override fun toString(): String {
        val host = if (':' in url.host) "[${url.host}]" else url.host
        return "${url.scheme}://$host:${url.port}"
    }

    companion object {
        fun parse(value: String): RemoteOrigin? {
            val uri = parseUri(value) ?: return null
            val host = uri.host ?: return null
            val scheme = uri.scheme?.lowercase() ?: return null
            if (
                (scheme != "http" && scheme != "https") ||
                uri.port !in 1..65535 ||
                uri.rawUserInfo != null ||
                uri.rawQuery != null ||
                uri.rawFragment != null ||
                uri.rawPath !in listOf("", "/")
            ) return null

            return try {
                RemoteOrigin(HttpUrl.Builder().scheme(scheme).host(host).port(uri.port).build())
            } catch (_: IllegalArgumentException) {
                null
            }
        }
    }
}

class PairingPayload internal constructor(
    val origin: RemoteOrigin,
    val code: String,
    val serverId: String,
    val serverName: String,
) {
    override fun toString(): String = "PairingPayload(redacted)"
}

sealed interface PairingUriResult {
    data class Valid(val payload: PairingPayload) : PairingUriResult
    data object UnsupportedVersion : PairingUriResult
    data object Invalid : PairingUriResult
}

fun parsePairingUri(value: String): PairingUriResult {
    val uri = parseUri(value) ?: return PairingUriResult.Invalid
    if (
        !uri.scheme.equals("providerlimits", ignoreCase = true) ||
        !uri.rawAuthority.equals("pair", ignoreCase = true) ||
        uri.rawPath != "" ||
        uri.rawFragment != null
    ) return PairingUriResult.Invalid

    val params = queryParameters(uri.rawQuery ?: return PairingUriResult.Invalid)
        ?: return PairingUriResult.Invalid
    val version = params["v"] ?: return PairingUriResult.Invalid
    if (version != "1") return PairingUriResult.UnsupportedVersion

    val origin = params["url"]?.let(RemoteOrigin::parse) ?: return PairingUriResult.Invalid
    val code = params["code"]?.takeIf(::isCredential) ?: return PairingUriResult.Invalid
    val serverId = params["server"]?.takeIf(::isIdentifier) ?: return PairingUriResult.Invalid
    val serverName = params["name"] ?: return PairingUriResult.Invalid
    if (serverName.any { it.isISOControl() }) return PairingUriResult.Invalid

    return PairingUriResult.Valid(PairingPayload(origin, code, serverId, serverName))
}

private fun parseUri(value: String): URI? = try {
    URI(value)
} catch (_: URISyntaxException) {
    null
}

private fun queryParameters(query: String): Map<String, String>? {
    val values = mutableMapOf<String, String>()
    for (part in query.split('&')) {
        val halves = part.split('=', limit = 2)
        if (halves.size != 2) return null
        val key = decodeQuery(halves[0])
        val value = decodeQuery(halves[1])
        if (values.putIfAbsent(key, value) != null) return null
    }
    return values
}

private fun decodeQuery(value: String): String =
    URLDecoder.decode(value.replace("+", "%2B"), Charsets.UTF_8.name())
