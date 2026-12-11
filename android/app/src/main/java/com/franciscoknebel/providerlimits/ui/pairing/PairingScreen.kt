package com.franciscoknebel.providerlimits.ui.pairing

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairingAttempt
import com.franciscoknebel.providerlimits.data.pairing.PairingManager
import com.franciscoknebel.providerlimits.data.pairing.PairingProblem
import com.franciscoknebel.providerlimits.data.pairing.requiresNetworkWarning
import com.franciscoknebel.providerlimits.data.remote.PairingPayload
import com.franciscoknebel.providerlimits.data.remote.PairingUriResult
import com.franciscoknebel.providerlimits.data.remote.parsePairingUri

@Composable
internal fun PairingScreen(pairing: PairingManager, notice: PairingProblem?) {
    val context = LocalContext.current
    val attempt by pairing.attempt.collectAsState()
    val busy = attempt == PairingAttempt.Exchanging
    var pending by remember { mutableStateOf<PairingPayload?>(null) }
    var problem by remember { mutableStateOf<PairingProblem?>(null) }
    var permissionDenied by remember { mutableStateOf(false) }

    var scanning by remember { mutableStateOf(false) }
    var cameraUnavailable by remember { mutableStateOf(false) }

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        permissionDenied = !granted
        scanning = granted
    }

    if (scanning) {
        BackHandler { scanning = false }
        QrCamera(
            onScanned = { contents ->
                scanning = false
                when (val result = parsePairingUri(contents)) {
                    is PairingUriResult.Valid -> pending = result.payload
                    PairingUriResult.Invalid -> problem = PairingProblem.InvalidQr
                    PairingUriResult.UnsupportedVersion -> problem = PairingProblem.IncompatibleVersion
                }
            },
            onError = {
                scanning = false
                cameraUnavailable = true
            },
            onCancel = { scanning = false },
        )
        return
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
    ) {
        Text(stringResource(R.string.scan_qr_instruction), textAlign = TextAlign.Center)
        PairingNotice(problem ?: (attempt as? PairingAttempt.Failed)?.problem ?: notice)
        Button(
            enabled = !busy,
            onClick = {
                problem = null
                pairing.clearPairingFailure()
                cameraUnavailable = false
                val hasPermission = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED
                if (hasPermission) {
                    permissionDenied = false
                    scanning = true
                } else {
                    permission.launch(Manifest.permission.CAMERA)
                }
            },
        ) {
            Text(stringResource(R.string.scan_qr))
        }
        if (permissionDenied) {
            Text(stringResource(R.string.camera_permission_denied), textAlign = TextAlign.Center)
            TextButton(onClick = {
                val uri = Uri.fromParts("package", context.packageName, null)
                context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri))
            }) {
                Text(stringResource(R.string.open_app_settings))
            }
        }
        if (cameraUnavailable) Text(stringResource(R.string.scan_camera_unavailable), textAlign = TextAlign.Center)
        if (busy) CircularProgressIndicator()
    }

    pending?.let { payload ->
        ConfirmPairing(
            payload = payload,
            onDismiss = { pending = null },
            onConfirm = {
                pending = null
                pairing.startPairing(payload)
            },
        )
    }
}

@Composable
private fun ConfirmPairing(payload: PairingPayload, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val warning by produceState<Boolean?>(null, payload.origin) {
        value = requiresNetworkWarning(payload.origin)
    }
    PairingConfirmation(payload.serverName, payload.origin.toString(), warning, onDismiss, onConfirm)
}

@Composable
internal fun PairingConfirmation(
    serverName: String,
    address: String,
    warning: Boolean?,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.confirm_pairing)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (serverName.isNotBlank()) Text(serverName)
                Text(address)
                when (warning) {
                    true -> Text(stringResource(R.string.pairing_network_warning))
                    null -> CircularProgressIndicator()
                    false -> Unit
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.pairing_cancel)) }
        },
        confirmButton = {
            Button(onClick = onConfirm, enabled = warning != null) {
                Text(stringResource(R.string.pair_device))
            }
        },
    )
}

@Composable
internal fun PairingNotice(problem: PairingProblem?) {
    if (problem == null) return
    Text(
        stringResource(problem.message()),
        color = MaterialTheme.colorScheme.error,
        textAlign = TextAlign.Center,
    )
}

@StringRes
private fun PairingProblem.message(): Int = when (this) {
    PairingProblem.InvalidQr -> R.string.pairing_invalid
    PairingProblem.ExpiredQr -> R.string.pairing_expired
    PairingProblem.DeviceLimit -> R.string.pairing_device_limit
    PairingProblem.Unreachable -> R.string.pairing_unreachable
    PairingProblem.IncompatibleVersion -> R.string.pairing_incompatible
    PairingProblem.ServerError -> R.string.pairing_server_error
    PairingProblem.StorageError -> R.string.pairing_storage_error
    PairingProblem.Revoked -> R.string.pairing_revoked
}
