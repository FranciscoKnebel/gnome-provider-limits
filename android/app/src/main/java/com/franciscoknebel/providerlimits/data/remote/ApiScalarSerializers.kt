package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive

private val jsonNumber = Regex("""-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?""")

internal fun String.jsonDoubleOrNull(): Double? =
    if (jsonNumber.matches(this)) toDoubleOrNull()?.takeIf(Double::isFinite) else null

private fun String.jsonLongOrNull(): Long? {
    if (!jsonNumber.matches(this)) return null
    if (none { it == '.' || it == 'e' || it == 'E' }) return toLongOrNull()
    // An exponent or fractional spelling can still denote an exact JSON integer.
    val value = toBigDecimalOrNull() ?: return null
    if (value.signum() == 0) return 0L
    if (value.precision().toLong() - value.scale() !in 1L..19L) return null
    return try {
        value.longValueExact()
    } catch (_: ArithmeticException) {
        null
    }
}

internal abstract class ApiScalarSerializer<T : Any>(
    serializer: KSerializer<T>,
    private val parse: (String) -> T?,
) : KSerializer<T> by serializer {
    override fun deserialize(decoder: Decoder): T {
        val value = (decoder as JsonDecoder).decodeJsonElement() as? JsonPrimitive
        if (value == null || value.isString) throw SerializationException("Expected an unquoted scalar")
        return parse(value.content) ?: throw SerializationException("Invalid scalar value")
    }
}

internal object ApiLongSerializer : ApiScalarSerializer<Long>(Long.serializer(), String::jsonLongOrNull)
internal object ApiIntSerializer : ApiScalarSerializer<Int>(Int.serializer(), { token ->
    token.jsonLongOrNull()?.takeIf { it in Int.MIN_VALUE..Int.MAX_VALUE }?.toInt()
})
internal object ApiDoubleSerializer : ApiScalarSerializer<Double>(Double.serializer(), String::jsonDoubleOrNull)
internal object ApiBooleanSerializer : ApiScalarSerializer<Boolean>(Boolean.serializer(), String::toBooleanStrictOrNull)
