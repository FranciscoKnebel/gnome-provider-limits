package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import mockwebserver3.RecordedRequest

internal object ContractFixtures {
    fun read(name: String): String =
        javaClass.getResourceAsStream("/$name.json")?.bufferedReader()?.use { it.readText() }
            ?: error("Missing shared API fixture: $name")

    fun <T> decode(name: String, serializer: DeserializationStrategy<T>): T = try {
        apiJson.decodeFromString(serializer, read(name))
    } catch (_: SerializationException) {
        error("Invalid shared API fixture: $name")
    }
}

internal fun RecordedRequest.hasJsonBody(expected: JsonObject): Boolean {
    val json = body?.utf8() ?: return false
    return runCatching { Json.parseToJsonElement(json) }.getOrNull() == expected
}
