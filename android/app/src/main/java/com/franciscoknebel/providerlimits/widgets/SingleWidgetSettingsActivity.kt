package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.franciscoknebel.providerlimits.ProviderLimitsApplication
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.snapshot.UsageState
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.enableAppEdgeToEdge
import com.franciscoknebel.providerlimits.ui.settings.ThemeSetting
import com.franciscoknebel.providerlimits.ui.useDarkTheme
import java.io.IOException
import kotlinx.coroutines.launch

class SingleWidgetSettingsActivity : ComponentActivity() {
    private val container get() = (application as ProviderLimitsApplication).container

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        setResult(RESULT_CANCELED, result)
        if (!isSingleMonitorWidget(this, widgetId)) {
            finish()
            return
        }

        lifecycleScope.launch {
            val saved = try {
                container.widgets.configurations.read(widgetId)
            } catch (_: IOException) {
                null
            }
            setContent {
                val settings by container.settings.collectAsState()
                val defaults by container.widgetDefaults.collectAsState()
                val state by container.snapshots.state.collectAsState()
                val darkTheme = useDarkTheme(settings.theme)
                SideEffect { enableAppEdgeToEdge(darkTheme) }
                ProviderLimitsTheme(darkTheme) {
                    WidgetSettings(
                        server = state.server.takeUnless { state.usage == UsageState.Unauthorized },
                        loaded = state.sessionLoaded,
                        usage = state.usage,
                        saved = saved,
                        defaults = defaults,
                        defaultTheme = settings.theme,
                        onPair = { startActivity(openProviderLimits(this@SingleWidgetSettingsActivity)) },
                        onRetry = { container.widgets.requestRefresh() },
                        onSave = { configuration -> saveConfiguration(widgetId, configuration, result) },
                    )
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        if (!isFinishing) lifecycleScope.launch { container.widgets.synchronize() }
    }

    private suspend fun saveConfiguration(widgetId: Int, configuration: WidgetConfiguration, result: Intent): Boolean {
        val state = container.snapshots.state.value
        val server = state.server?.takeUnless { state.usage == UsageState.Unauthorized } ?: return false
        val id = configuration.configuredMonitorFor(server) ?: return false
        if (!isSingleMonitorWidget(this, widgetId) ||
            state.usage.snapshot?.response?.monitors?.any { it.id == id } != true
        ) return false

        return try {
            container.widgets.configurations.save(widgetId, configuration)
            container.widgets.renderWidgets(setOf(widgetId)) { boundId, renderState ->
                publishSingleMonitorWidget(this, boundId, renderState)
            }
            container.widgets.synchronize()
            setResult(RESULT_OK, result)
            finish()
            true
        } catch (_: IOException) {
            false
        }
    }
}

@Composable
private fun WidgetSettings(
    server: PairedServer?,
    loaded: Boolean,
    usage: UsageState,
    saved: WidgetConfiguration?,
    defaults: Set<String>,
    defaultTheme: ThemeMode,
    onPair: () -> Unit,
    onRetry: () -> Unit,
    onSave: suspend (WidgetConfiguration) -> Boolean,
) {
    val monitors = usage.snapshot?.response?.monitors.orEmpty()
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(stringResource(R.string.widget_configure), style = MaterialTheme.typography.headlineSmall)
            when {
                !loaded -> Text(stringResource(R.string.widget_waiting))
                server == null -> {
                    Text(stringResource(R.string.widget_pair_first))
                    Button(onClick = onPair) { Text(stringResource(R.string.widget_open_app)) }
                }
                else -> ConfiguredWidgetSettings(server, monitors, saved, defaults, defaultTheme, onRetry, onSave)
            }
        }
    }
}

@Composable
private fun ConfiguredWidgetSettings(
    server: PairedServer,
    monitors: List<MonitorSummary>,
    saved: WidgetConfiguration?,
    defaults: Set<String>,
    defaultTheme: ThemeMode,
    onRetry: () -> Unit,
    onSave: suspend (WidgetConfiguration) -> Boolean,
) {
    var selected by rememberSaveable { mutableStateOf(saved?.monitorIds?.singleOrNull()) }
    var theme by rememberSaveable { mutableStateOf(saved?.theme ?: defaultTheme) }
    var showReset by rememberSaveable { mutableStateOf(saved?.showResetTime ?: true) }
    var pending by rememberSaveable { mutableStateOf(false) }
    var failed by rememberSaveable { mutableStateOf(false) }
    val valid = monitors.any { it.id == selected }

    LaunchedEffect(monitors, defaults) {
        if (selected == null) selected = monitors.firstOrNull { it.id in defaults }?.id
    }

    LaunchedEffect(pending) {
        if (!pending) return@LaunchedEffect
        val monitorId = selected
        failed = monitorId == null || !onSave(
            WidgetConfiguration(server.serverId, server.deviceId, listOf(monitorId), theme = theme, showResetTime = showReset),
        )
        pending = false
    }

    Text(stringResource(R.string.settings_server), style = MaterialTheme.typography.labelLarge)
    Text(server.displayName)
    Text(stringResource(R.string.widget_select_monitor), style = MaterialTheme.typography.titleMedium)
    WidgetMonitorChoices(monitors, selected) { selected = it }
    if (selected != null && !valid) Text(stringResource(R.string.widget_selection_missing))
    if (monitors.isEmpty()) {
        Text(stringResource(R.string.monitors_empty))
        TextButton(onClick = onRetry) { Text(stringResource(R.string.monitors_retry)) }
    }

    Text(stringResource(R.string.theme_title), style = MaterialTheme.typography.titleMedium)
    ThemeSetting(theme) { theme = it }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .toggleable(value = showReset, role = Role.Switch) { showReset = it },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Switch(checked = showReset, onCheckedChange = null)
        Text(stringResource(R.string.widget_show_reset))
    }
    if (failed) Text(stringResource(R.string.widget_save_error), color = MaterialTheme.colorScheme.error)
    Button(enabled = valid && !pending, onClick = { pending = true }) {
        Text(stringResource(R.string.widget_save))
    }
}

@Composable
private fun WidgetMonitorChoices(monitors: List<MonitorSummary>, selectedId: String?, onSelect: (String) -> Unit) {
    Column(Modifier.selectableGroup()) {
        for (monitor in monitors) {
            val selected = selectedId == monitor.id
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .selectable(selected, role = Role.RadioButton) { onSelect(monitor.id) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                RadioButton(selected = selected, onClick = null)
                Text(monitor.displayName)
            }
        }
    }
}
