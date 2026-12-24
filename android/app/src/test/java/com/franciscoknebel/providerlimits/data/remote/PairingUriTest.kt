package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingUriTest {
    private val uri = ContractFixtures.decode("pair-uri", JsonObject.serializer())
        .getValue("uri").jsonPrimitive.content

    @Test
    fun parsesTheSharedQrWithoutExposingTheCodeInDiagnostics() {
        val result = parsePairingUri(uri) as PairingUriResult.Valid
        val payload = result.payload
        assertEquals("http://192.0.2.10:47821", payload.origin.toString())
        assertEquals("00000000-0000-4000-8000-000000000001", payload.serverId)
        assertEquals("Example desktop", payload.serverName)
        val request = ContractFixtures.decode("pair-request", PairRequest.serializer())
        assertTrue(payload.code == request.code)
        assertFalse(result.toString().contains(request.code))
    }

    @Test
    fun rejectsUnsupportedAndMalformedQrData() {
        val unsupported = uri.replace("v=1&", "v=2&")
        assertEquals(PairingUriResult.UnsupportedVersion, parsePairingUri(unsupported))
        val invalid = listOf(
            uri.replace("providerlimits:", "http:"),
            uri.replace("://pair?", "://setup?"),
            uri.replace("://pair?", "://pair/scan?"),
            uri.replace(Regex("&code=[^&]+"), ""),
            uri.replace(Regex("&code=[^&]+"), "&code=short"),
            uri.replace(Regex("&server=[^&]+"), "&server=%20"),
            uri.replace("http%3A", "file%3A"),
            uri + "&v=1",
            uri + "#fragment",
        )
        for (value in invalid) assertTrue(parsePairingUri(value) === PairingUriResult.Invalid)
    }

    @Test
    fun normalizesHttpAndHttpsOriginsWithAnExplicitPort() {
        assertEquals("http://desktop.local:47821", RemoteOrigin.parse("HTTP://Desktop.Local:47821/").toString())
        assertEquals("http://desktop.local:80", RemoteOrigin.parse("http://desktop.local:80").toString())
        assertEquals("https://desktop.local:443", RemoteOrigin.parse("https://desktop.local:443/").toString())
        for (origin in listOf(
            "http://desktop.local",
            "http://desktop.local:65536",
            "http://desktop.local:47821/usage",
            "http://desktop.local:47821/?mode=test",
            "http://user@desktop.local:47821",
            "http://desktop.local:47821#fragment",
        )) assertNull(RemoteOrigin.parse(origin))
    }
}
