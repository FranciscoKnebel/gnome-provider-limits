package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonTransformingSerializer

// Kotlin's primitive decoders also accept quoted numbers and booleans.
internal abstract class UnquotedScalar<T : Any>(serializer: KSerializer<T>) : JsonTransformingSerializer<T>(serializer) {
    override fun transformDeserialize(element: JsonElement): JsonElement {
        if (element !is JsonPrimitive || element.isString) throw SerializationException("Expected an unquoted scalar")
        return element
    }
}

internal object ApiIntSerializer : UnquotedScalar<Int>(Int.serializer())
internal object ApiLongSerializer : UnquotedScalar<Long>(Long.serializer())
internal object ApiDoubleSerializer : UnquotedScalar<Double>(Double.serializer())
internal object ApiBooleanSerializer : UnquotedScalar<Boolean>(Boolean.serializer())
