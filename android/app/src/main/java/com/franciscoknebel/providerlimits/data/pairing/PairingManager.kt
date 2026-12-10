package com.franciscoknebel.providerlimits.data.pairing

import com.franciscoknebel.providerlimits.data.remote.ApiFailure
import com.franciscoknebel.providerlimits.data.remote.ApiResult
import com.franciscoknebel.providerlimits.data.remote.DeviceTokenSource
import com.franciscoknebel.providerlimits.data.remote.HttpFailureKind
import com.franciscoknebel.providerlimits.data.remote.HttpProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.PairRequest
import com.franciscoknebel.providerlimits.data.remote.PairingPayload
import com.franciscoknebel.providerlimits.data.remote.ProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.RemoteOrigin
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

enum class PairingProblem {
    InvalidQr,
    ExpiredQr,
    DeviceLimit,
    Unreachable,
    IncompatibleVersion,
    ServerError,
    StorageError,
    Revoked,
}

sealed interface PairingAttempt {
    data object Idle : PairingAttempt
    data object Exchanging : PairingAttempt
    data class Failed(val problem: PairingProblem) : PairingAttempt
}

class PairingManager(
    private val store: PairingStore,
    private val deviceName: String,
    private val appVersion: String,
    private val scope: CoroutineScope,
    private val createApi: (
        RemoteOrigin,
        suspend () -> Unit,
        DeviceTokenSource,
    ) -> ProviderLimitsApi = ::HttpProviderLimitsApi,
) {
    private val changes = Mutex()
    private val mutableNotice = MutableStateFlow<PairingProblem?>(null)
    val notice = mutableNotice.asStateFlow()
    private val mutableAttempt = MutableStateFlow<PairingAttempt>(PairingAttempt.Idle)
    val attempt = mutableAttempt.asStateFlow()

    val server = store.server.catch { error ->
        if (error !is IOException) throw error
        mutableNotice.value = PairingProblem.StorageError
        emit(null)
    }

    fun startPairing(payload: PairingPayload) {
        val previous = mutableAttempt.value
        if (previous == PairingAttempt.Exchanging ||
            !mutableAttempt.compareAndSet(previous, PairingAttempt.Exchanging)
        ) return

        scope.launch {
            var next: PairingAttempt = PairingAttempt.Idle
            try {
                pair(payload)?.let { next = PairingAttempt.Failed(it) }
            } finally {
                mutableAttempt.value = next
            }
        }
    }

    fun clearPairingFailure() {
        val previous = mutableAttempt.value
        if (previous is PairingAttempt.Failed) mutableAttempt.compareAndSet(previous, PairingAttempt.Idle)
    }

    internal suspend fun pair(payload: PairingPayload): PairingProblem? = changes.withLock {
        val api = createApi(payload.origin, {}, DeviceTokenSource { null })
        val result = api.pair(PairRequest(payload.code, deviceName, appVersion))
        if (result !is ApiResult.Success) return@withLock pairingProblem(result)
        val response = result.value
        if (response.serverId != payload.serverId) return@withLock PairingProblem.InvalidQr

        val record = PairedServer(
            serverId = response.serverId,
            baseUrl = payload.origin.toString(),
            deviceId = response.deviceId,
            displayName = response.serverName.ifBlank { payload.serverName },
        )
        try {
            store.save(record, response.deviceToken)
            mutableNotice.value = null
            null
        } catch (_: GeneralSecurityException) {
            PairingProblem.StorageError
        } catch (_: ProviderException) {
            PairingProblem.StorageError
        } catch (_: IOException) {
            PairingProblem.StorageError
        }
    }

    suspend fun check(server: PairedServer) {
        val result = apiFor(server)?.info()
        val problem = when ((result as? ApiResult.Failure)?.error) {
            ApiFailure.UnsupportedVersion -> PairingProblem.IncompatibleVersion
            ApiFailure.CredentialUnavailable -> PairingProblem.StorageError
            else -> null
        }
        if (problem != null) {
            changes.withLock {
                try {
                    if (store.server.first() == server) {
                        mutableNotice.value = problem
                    }
                } catch (_: IOException) {
                    mutableNotice.value = PairingProblem.StorageError
                }
            }
        }
    }

    suspend fun forget() {
        clear(null, null)
    }

    fun apiFor(server: PairedServer): ProviderLimitsApi? {
        val origin = RemoteOrigin.parse(server.baseUrl) ?: return null
        return createApi(
            origin,
            { clear(server, PairingProblem.Revoked) },
            DeviceTokenSource { store.readToken(server) },
        )
    }

    private suspend fun clear(expected: PairedServer?, reason: PairingProblem?) = changes.withLock {
        try {
            if (store.clear(expected)) {
                clearPairingFailure()
                mutableNotice.value = reason
            }
        } catch (_: IOException) {
            mutableNotice.value = PairingProblem.StorageError
        }
    }

    private fun pairingProblem(result: ApiResult<*>): PairingProblem =
        when (val error = (result as? ApiResult.Failure)?.error) {
            is ApiFailure.Http -> when (error.kind) {
                HttpFailureKind.PairingExpired -> PairingProblem.ExpiredQr
                HttpFailureKind.BadRequest -> PairingProblem.InvalidQr
                HttpFailureKind.DeviceLimit -> PairingProblem.DeviceLimit
                else -> PairingProblem.ServerError
            }
            ApiFailure.Timeout, ApiFailure.Network -> PairingProblem.Unreachable
            ApiFailure.UnsupportedVersion -> PairingProblem.IncompatibleVersion
            else -> PairingProblem.ServerError
        }
}
