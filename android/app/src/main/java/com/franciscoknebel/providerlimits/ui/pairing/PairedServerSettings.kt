package com.franciscoknebel.providerlimits.ui.pairing

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import com.franciscoknebel.providerlimits.R

@Composable
internal fun PairedServerSettings(onRepair: () -> Unit, onForget: () -> Unit) {
    var confirmForget by rememberSaveable { mutableStateOf(false) }
    Column {
        TextButton(onClick = onRepair) { Text(stringResource(R.string.pairing_repair)) }
        TextButton(onClick = { confirmForget = true }) {
            Text(stringResource(R.string.pairing_forget))
        }
    }

    if (confirmForget) {
        AlertDialog(
            onDismissRequest = { confirmForget = false },
            title = { Text(stringResource(R.string.pairing_forget)) },
            text = { Text(stringResource(R.string.pairing_forget_message)) },
            dismissButton = {
                TextButton(onClick = { confirmForget = false }) {
                    Text(stringResource(R.string.pairing_cancel))
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmForget = false
                    onForget()
                }) {
                    Text(stringResource(R.string.pairing_forget))
                }
            },
        )
    }
}
