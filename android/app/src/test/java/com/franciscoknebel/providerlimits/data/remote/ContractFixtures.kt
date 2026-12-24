package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationException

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
