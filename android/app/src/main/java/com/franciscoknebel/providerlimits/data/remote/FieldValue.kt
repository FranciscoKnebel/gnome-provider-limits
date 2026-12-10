package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

@Serializable(with = FieldValueSerializer::class)
sealed interface FieldValue {
    data class Number(val value: Double) : FieldValue
    data class Boolean(val value: kotlin.Boolean) : FieldValue
    data class Text(val value: String) : FieldValue
    data object Null : FieldValue
}

internal object FieldValueSerializer : KSerializer<FieldValue> {
    override val descriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): FieldValue {
        val value = (decoder as JsonDecoder).decodeJsonElement() as? JsonPrimitive
            ?: throw SerializationException("Expected a scalar field value")
        if (value === JsonNull) return FieldValue.Null
        if (value.isString) return FieldValue.Text(value.content)
        value.booleanOrNull?.let { return FieldValue.Boolean(it) }
        value.doubleOrNull?.takeIf(Double::isFinite)?.let { return FieldValue.Number(it) }
        throw SerializationException("Invalid field value")
    }

    override fun serialize(encoder: Encoder, value: FieldValue) {
        val json = when (value) {
            is FieldValue.Number -> JsonPrimitive(value.value)
            is FieldValue.Boolean -> JsonPrimitive(value.value)
            is FieldValue.Text -> JsonPrimitive(value.value)
            FieldValue.Null -> JsonNull
        }
        (encoder as JsonEncoder).encodeJsonElement(json)
    }
}
