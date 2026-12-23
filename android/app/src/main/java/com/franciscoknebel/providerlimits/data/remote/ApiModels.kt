@file:UseSerializers(
    ApiIntSerializer::class,
    ApiLongSerializer::class,
    ApiDoubleSerializer::class,
    ApiBooleanSerializer::class,
)

package com.franciscoknebel.providerlimits.data.remote

import kotlinx.serialization.Serializable
import kotlinx.serialization.UseSerializers

interface VersionedResponse {
    val apiVersion: Int
}

interface SnapshotResponse : VersionedResponse {
    val serverTime: Long
    val lastRefreshAt: Long?
}

@Serializable
data class HealthResponse(
    override val apiVersion: Int,
    val status: HealthStatus,
) : VersionedResponse

@Serializable
data class PairRequest(
    val code: String,
    val deviceName: String,
    val appVersion: String,
    val platform: String = "android",
) {
    override fun toString(): String = "PairRequest(redacted)"
}

@Serializable
data class PairResponse(
    override val apiVersion: Int,
    val serverId: String,
    val serverName: String,
    val deviceId: String,
    val deviceToken: String,
) : VersionedResponse {
    override fun toString(): String = "PairResponse(redacted)"
}

@Serializable
data class InfoResponse(
    override val apiVersion: Int,
    override val serverTime: Long,
    override val lastRefreshAt: Long?,
    val extensionVersion: String,
    val startedAt: Long,
) : SnapshotResponse

@Serializable
data class MonitorsResponse(
    override val apiVersion: Int,
    override val serverTime: Long,
    override val lastRefreshAt: Long?,
    val monitors: List<MonitorSummary>,
) : SnapshotResponse

typealias UsageResponse = MonitorsResponse

@Serializable
data class MonitorResponse(
    override val apiVersion: Int,
    override val serverTime: Long,
    override val lastRefreshAt: Long?,
    val monitor: MonitorDetail,
) : SnapshotResponse

@Serializable
data class MonitorSummary(
    val id: String,
    val provider: Provider,
    val displayName: String,
    val shortDisplayName: String,
    val enabled: Boolean,
    val visibility: MonitorVisibility,
    val status: MonitorStatus,
    val health: MonitorHealth?,
    val lastUpdated: Long?,
    val fromCache: Boolean,
    val lastError: String?,
    val primary: PrimaryField?,
)

@Serializable
data class MonitorDetail(
    val id: String,
    val provider: Provider,
    val displayName: String,
    val shortDisplayName: String,
    val enabled: Boolean,
    val visibility: MonitorVisibility,
    val status: MonitorStatus,
    val health: MonitorHealth?,
    val lastUpdated: Long?,
    val fromCache: Boolean,
    val lastError: String?,
    val primary: PrimaryField?,
    val statusFields: List<String>,
    val panelFields: List<String>,
    val fields: List<SnapshotField>,
)

internal fun MonitorDetail.asSummary() = MonitorSummary(
    id = id,
    provider = provider,
    displayName = displayName,
    shortDisplayName = shortDisplayName,
    enabled = enabled,
    visibility = visibility,
    status = status,
    health = health,
    lastUpdated = lastUpdated,
    fromCache = fromCache,
    lastError = lastError,
    primary = primary,
)

@Serializable
data class MonitorHealth(
    val severity: MonitorSeverity,
    val displayStatus: DisplayStatus,
    val state: MonitorState,
)

@Serializable
data class PrimaryField(
    val field: String,
    val label: String,
    val usedPercent: Double,
    val remainingPercent: Double,
    val resetAt: Long?,
    val status: FieldStatus,
)

@Serializable
data class SnapshotField(
    val name: String,
    val label: String,
    val type: FieldType,
    val category: FieldCategory,
    val valueKind: FieldValueKind?,
    val resetField: String?,
    val value: FieldValue,
    val status: FieldStatus,
    val error: String?,
    val displayValue: String?,
    val resetAt: Long?,
)

@Serializable
data class ErrorEnvelope(val error: ErrorBody)

@Serializable
data class ErrorBody(val code: ApiErrorCode, val message: String)
