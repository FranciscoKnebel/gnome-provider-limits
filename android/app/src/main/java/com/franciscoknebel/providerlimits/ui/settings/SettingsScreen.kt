package com.franciscoknebel.providerlimits.ui.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingProblem
import com.franciscoknebel.providerlimits.data.remote.InfoResponse
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.di.LocalAppContainer
import com.franciscoknebel.providerlimits.ui.monitorTime
import com.franciscoknebel.providerlimits.ui.pairing.PairedServerSettings
import com.franciscoknebel.providerlimits.ui.pairing.PairingNotice

private const val REPOSITORY = "https://github.com/FranciscoKnebel/gnome-provider-limits"
private const val MOBILE_GUIDE = "$REPOSITORY/blob/c79b275ec35117bb579079a1e3efe30a1a79f285/api/remote-monitoring.md"

@Composable
internal fun SettingsScreen(state: RepositoryState, notice: PairingProblem?, onRepair: () -> Unit) {
    val container = LocalAppContainer.current
    val options by container.settings.collectAsState()
    val selectedDefaults by container.widgetDefaults.collectAsState()
    val error by container.settingsError.collectAsState()
    val server = state.server
    val monitors = state.usage.snapshot?.response?.monitors.orEmpty()

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PairingNotice(notice)
        if (error) Text(stringResource(R.string.settings_save_error), color = MaterialTheme.colorScheme.error)
        SettingsSection(R.string.settings_server) {
            if (server == null) {
                Text(stringResource(R.string.settings_unpaired))
            } else {
                ServerDetails(server, container.deviceName)
                PairedServerSettings(onRepair = onRepair, onForget = container::forgetServer)
                Text(stringResource(R.string.settings_revoke_help), style = MaterialTheme.typography.bodySmall)
            }
        }
        SettingsSection(R.string.settings_poll_interval) {
            PollingSetting(options.pollSeconds, container::setPollSeconds)
        }
        SettingsSection(R.string.theme_title) {
            ThemeSetting(options.theme, container::setTheme)
            ShowDisabledSetting(options.showDisabled, container::setShowDisabled)
        }
        SettingsSection(R.string.settings_widget_defaults) {
            WidgetDefaultsSetting(monitors, selectedDefaults) { id, selected ->
                if (server != null) container.setWidgetDefault(server, id, selected)
            }
        }
        SettingsSection(R.string.settings_about) {
            AboutSettings(state.info)
        }
        SettingsSection(R.string.settings_privacy) {
            Text(stringResource(R.string.settings_privacy_copy), style = MaterialTheme.typography.bodyMedium)
            DiagnosticExport(paired = server != null, apiVersion = state.info?.apiVersion)
        }
    }
}

@Composable
private fun SettingsSection(@StringRes title: Int, content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth(),
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.medium,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun ServerDetails(server: PairedServer, fallbackDeviceName: String) {
    Text(server.displayName, style = MaterialTheme.typography.titleSmall)
    SettingsValue(R.string.settings_server_address, server.baseUrl)
    SettingsValue(R.string.settings_device_name, server.deviceName ?: fallbackDeviceName)
    SettingsValue(R.string.settings_device_id, server.deviceId)
    SettingsValue(R.string.settings_paired_date, server.pairedAt?.let { monitorTime(it) })
}

@Composable
private fun SettingsValue(@StringRes label: Int, value: String?) {
    Column {
        Text(stringResource(label), style = MaterialTheme.typography.labelMedium)
        Text(value ?: stringResource(R.string.monitors_health_unknown), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun AboutSettings(info: InfoResponse?) {
    val links = LocalUriHandler.current
    var openError by remember { mutableStateOf(false) }
    val openLink: (String) -> Unit = { url ->
        openError = try {
            links.openUri(url)
            false
        } catch (_: IllegalArgumentException) {
            true
        }
    }
    SettingsValue(R.string.settings_app_version, BuildConfig.VERSION_NAME)
    SettingsValue(R.string.settings_api_version, info?.apiVersion?.toString())
    SettingsValue(R.string.settings_extension_version, info?.extensionVersion?.take(64)?.takeIf { it.isNotBlank() })
    TextButton(onClick = { openLink(MOBILE_GUIDE) }) { Text(stringResource(R.string.settings_guide)) }
    TextButton(onClick = { openLink(REPOSITORY) }) { Text(stringResource(R.string.settings_repository)) }
    if (openError) Text(stringResource(R.string.settings_open_error), color = MaterialTheme.colorScheme.error)
}
