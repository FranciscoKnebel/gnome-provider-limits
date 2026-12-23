package com.franciscoknebel.providerlimits.ui.settings

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.ui.ConfirmationDialog

@Composable
internal fun DiagnosticExport(paired: Boolean, apiVersion: Int?) {
    val context = LocalContext.current
    var confirm by rememberSaveable { mutableStateOf(false) }
    var shareError by rememberSaveable { mutableStateOf(false) }
    val title = stringResource(R.string.settings_export)
    TextButton(onClick = {
        shareError = false
        confirm = true
    }) { Text(title) }
    if (shareError) Text(stringResource(R.string.settings_open_error), color = MaterialTheme.colorScheme.error)
    if (!confirm) return

    val report = diagnosticText(paired, apiVersion)
    ConfirmationDialog(
        onDismissRequest = { confirm = false },
        title = title,
        text = { Text(report, modifier = Modifier.fillMaxWidth()) },
        confirmButton = {
            TextButton(onClick = {
                confirm = false
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, report)
                try {
                    context.startActivity(Intent.createChooser(send, null))
                } catch (_: ActivityNotFoundException) {
                    shareError = true
                }
            }) { Text(stringResource(R.string.settings_share)) }
        },
    )
}

@Composable
private fun diagnosticText(paired: Boolean, apiVersion: Int?): String {
    val state = stringResource(if (paired) R.string.settings_paired else R.string.settings_unpaired)
    val app = stringResource(R.string.settings_app_version)
    val android = stringResource(R.string.settings_android_api)
    val remote = stringResource(R.string.settings_api_version)
    return listOfNotNull(
        "$app: ${BuildConfig.VERSION_NAME}",
        "$android: ${Build.VERSION.SDK_INT}",
        apiVersion?.let { "$remote: $it" },
        state,
    ).joinToString("\n")
}
