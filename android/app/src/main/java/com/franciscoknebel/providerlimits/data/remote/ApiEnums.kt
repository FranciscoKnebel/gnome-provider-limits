package com.franciscoknebel.providerlimits.data.remote

import com.franciscoknebel.providerlimits.BuildConfig
import java.util.logging.Logger
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

interface WireValue {
    val wireValue: String
}

internal open class WireValueSerializer<T : WireValue>(
    private val name: String,
    values: Iterable<T>,
    private val unknown: T,
) : KSerializer<T> {
    private val byWireValue = values.associateBy(WireValue::wireValue)
    override val descriptor = PrimitiveSerialDescriptor(name, PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): T {
        val value = byWireValue[decoder.decodeString()]
        if (value == null && BuildConfig.DEBUG) {
            logger.warning("Unknown Remote API enum value for $name")
        }
        return value ?: unknown
    }

    override fun serialize(encoder: Encoder, value: T) = encoder.encodeString(value.wireValue)

    private companion object {
        val logger = Logger.getLogger("ProviderLimits.RemoteApi")
    }
}

@Serializable(with = HealthStatusSerializer::class)
enum class HealthStatus(override val wireValue: String) : WireValue {
    Ok("ok"), Unknown("unknown"),
}

internal object HealthStatusSerializer :
    WireValueSerializer<HealthStatus>("HealthStatus", HealthStatus.entries, HealthStatus.Unknown)

@Serializable(with = ProviderSerializer::class)
enum class Provider(override val wireValue: String) : WireValue {
    Codex("codex"), Claude("claude"), OpenCode("opencode"), Grok("grok"), Cursor("cursor"),
    Google("google"), Unknown("unknown"),
}

internal object ProviderSerializer :
    WireValueSerializer<Provider>("Provider", Provider.entries, Provider.Unknown)

@Serializable(with = MonitorVisibilitySerializer::class)
enum class MonitorVisibility(override val wireValue: String) : WireValue {
    Both("both"), PanelOnly("panel-only"), Unknown("unknown"),
}

internal object MonitorVisibilitySerializer :
    WireValueSerializer<MonitorVisibility>("MonitorVisibility", MonitorVisibility.entries, MonitorVisibility.Unknown)

@Serializable(with = MonitorStatusSerializer::class)
enum class MonitorStatus(override val wireValue: String) : WireValue {
    Ok("ok"), Partial("partial"), Error("error"), Unavailable("unavailable"), Disabled("disabled"),
    Pending("pending"), Unknown("unknown"),
}

internal object MonitorStatusSerializer :
    WireValueSerializer<MonitorStatus>("MonitorStatus", MonitorStatus.entries, MonitorStatus.Unknown)

@Serializable(with = MonitorSeveritySerializer::class)
enum class MonitorSeverity(override val wireValue: String) : WireValue {
    Idle("idle"), Ok("ok"), Warning("warning"), Partial("partial"), PartialWarning("partial-warning"),
    Cached("cached"), CachedWarning("cached-warning"), Critical("critical"),
    CriticalPartial("critical-partial"), Error("error"), Unavailable("unavailable"), Unknown("unknown"),
}

internal object MonitorSeveritySerializer :
    WireValueSerializer<MonitorSeverity>("MonitorSeverity", MonitorSeverity.entries, MonitorSeverity.Unknown)

@Serializable(with = DisplayStatusSerializer::class)
enum class DisplayStatus(override val wireValue: String) : WireValue {
    Ok("ok"), Partial("partial"), Error("error"), Unavailable("unavailable"), Unknown("unknown"),
}

internal object DisplayStatusSerializer :
    WireValueSerializer<DisplayStatus>("DisplayStatus", DisplayStatus.entries, DisplayStatus.Unknown)

@Serializable(with = MonitorStateSerializer::class)
enum class MonitorState(override val wireValue: String) : WireValue {
    Idle("idle"), Ok("ok"), Partial("partial"), Cached("cached"), Error("error"),
    Unavailable("unavailable"), Unknown("unknown"),
}

internal object MonitorStateSerializer :
    WireValueSerializer<MonitorState>("MonitorState", MonitorState.entries, MonitorState.Unknown)

@Serializable(with = FieldTypeSerializer::class)
enum class FieldType(override val wireValue: String) : WireValue {
    Percent("percent"), Count("count"), Tokens("tokens"), Cost("cost"), Timestamp("timestamp"),
    Boolean("bool"), Text("text"), Unknown("unknown"),
}

internal object FieldTypeSerializer :
    WireValueSerializer<FieldType>("FieldType", FieldType.entries, FieldType.Unknown)

@Serializable(with = FieldCategorySerializer::class)
enum class FieldCategory(override val wireValue: String) : WireValue {
    Limit("limit"), Telemetry("telemetry"), Unknown("unknown"),
}

internal object FieldCategorySerializer :
    WireValueSerializer<FieldCategory>("FieldCategory", FieldCategory.entries, FieldCategory.Unknown)

@Serializable(with = FieldValueKindSerializer::class)
enum class FieldValueKind(override val wireValue: String) : WireValue {
    Used("used"), Remaining("remaining"), Unknown("unknown"),
}

internal object FieldValueKindSerializer :
    WireValueSerializer<FieldValueKind>("FieldValueKind", FieldValueKind.entries, FieldValueKind.Unknown)

@Serializable(with = FieldStatusSerializer::class)
enum class FieldStatus(override val wireValue: String) : WireValue {
    Ok("ok"), Unavailable("unavailable"), NotApplicable("not_applicable"), Error("error"), Unknown("unknown"),
}

internal object FieldStatusSerializer :
    WireValueSerializer<FieldStatus>("FieldStatus", FieldStatus.entries, FieldStatus.Unknown)

@Serializable(with = ApiErrorCodeSerializer::class)
enum class ApiErrorCode(override val wireValue: String) : WireValue {
    InvalidPairingCode("invalid_pairing_code"), Unauthorized("unauthorized"),
    ForbiddenOrigin("forbidden_origin"), PairingDisabled("pairing_disabled"), NotFound("not_found"),
    MethodNotAllowed("method_not_allowed"), TooManyDevices("too_many_devices"),
    PairingCodeExpired("pairing_code_expired"), PairingRateLimited("pairing_rate_limited"),
    RateLimited("rate_limited"), InternalError("internal_error"), Unknown("unknown"),
}

internal object ApiErrorCodeSerializer :
    WireValueSerializer<ApiErrorCode>("ApiErrorCode", ApiErrorCode.entries, ApiErrorCode.Unknown)
