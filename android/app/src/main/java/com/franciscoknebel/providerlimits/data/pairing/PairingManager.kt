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
import com.franciscoknebel.providerlimits.data.settings.retryPreferenceReads
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.onEach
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
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val forgetPairing: suspend () -> Boolean = { store.clear() },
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

    val server = store.server.retryPreferenceReads {
        mutableNotice.compareAndSet(null, PairingProblem.StorageError)
    }.onEach { mutableNotice.compareAndSet(PairingProblem.StorageError, null) }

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
            deviceName = deviceName,
            pairedAt = nowMillis(),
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

    internal suspend fun restoreNotice() = changes.withLock {
        try {
            if (store.pairingState.first().revoked) mutableNotice.value = PairingProblem.Revoked
        } catch (_: IOException) {
            mutableNotice.value = PairingProblem.StorageError
        }
    }

    suspend fun forget() {
        clear(null, null)
    }

    suspend fun revoke(server: PairedServer) {
        clear(server, PairingProblem.Revoked)
    }

    fun apiFor(
        server: PairedServer,
        onRevoked: suspend () -> Unit = { revoke(server) },
    ): ProviderLimitsApi? {
        val origin = RemoteOrigin.parse(server.baseUrl) ?: return null
        return createApi(
            origin,
            onRevoked,
            DeviceTokenSource { store.readToken(server) },
        )
    }

    private suspend fun clear(expected: PairedServer?, reason: PairingProblem?) = changes.withLock {
        try {
            val cleared = if (expected == null) forgetPairing() else store.clear(expected, revoked = true)
            if (cleared) {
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
