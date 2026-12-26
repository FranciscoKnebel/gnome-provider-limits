package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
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
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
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
import com.franciscoknebel.providerlimits.ui.ListNotice
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.UsageNotice
import com.franciscoknebel.providerlimits.ui.enableAppEdgeToEdge
import com.franciscoknebel.providerlimits.ui.settings.ThemeSetting
import com.franciscoknebel.providerlimits.ui.useDarkTheme
import java.io.IOException
import kotlinx.coroutines.launch

class WidgetSettingsActivity : ComponentActivity() {
    private val container get() = (application as ProviderLimitsApplication).container

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        setResult(RESULT_CANCELED, result)
        val kind = widgetKind(this, widgetId)
        if (kind == null) {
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
                        kind = kind,
                        server = state.server.takeUnless { state.usage == UsageState.Unauthorized },
                        loaded = state.sessionLoaded,
                        usage = state.usage,
                        offline = state.server != null && isOffline(),
                        saved = saved,
                        defaults = defaults,
                        defaultTheme = settings.theme,
                        onPair = { startActivity(openProviderLimits(this@WidgetSettingsActivity)) },
                        onRetry = { container.widgets.requestRefresh() },
                        onSave = { configuration -> saveConfiguration(widgetId, kind, configuration, result) },
                    )
                }
            }
        }
    }

    @Composable
    private fun isOffline(): Boolean {
        val connectivity = getSystemService(ConnectivityManager::class.java)
        val offline by produceState(connectivity.activeNetwork == null, connectivity) {
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    value = false
                }

                override fun onLost(network: Network) {
                    value = true
                }
            }
            connectivity.registerDefaultNetworkCallback(callback)
            value = connectivity.activeNetwork == null
            awaitDispose { connectivity.unregisterNetworkCallback(callback) }
        }
        return offline
    }

    override fun onStart() {
        super.onStart()
        container.snapshots.onWidgetSetupStarted()
        if (!isFinishing) lifecycleScope.launch { container.widgets.synchronize() }
    }

    override fun onStop() {
        container.snapshots.onWidgetSetupStopped()
        super.onStop()
    }

    private suspend fun saveConfiguration(
        widgetId: Int,
        kind: WidgetKind,
        configuration: WidgetConfiguration,
        result: Intent,
    ): Boolean {
        val state = container.snapshots.state.value
        val server = state.server?.takeUnless { state.usage == UsageState.Unauthorized } ?: return false
        val visible = state.usage.snapshot?.response?.monitors.orEmpty().mapTo(mutableSetOf(), MonitorSummary::id)
        val ids = configuration.monitorIds
        if (widgetKind(this, widgetId) != kind || !configuration.matches(server) ||
            ids.size !in kind.selectionSize || ids.distinct().size != ids.size || !visible.containsAll(ids)
        ) {
            return false
        }

        return try {
            if (!container.widgets.saveConfiguration(widgetId, configuration)) return false
            container.widgets.renderWidgets(setOf(widgetId)) { boundId, renderState ->
                when (kind) {
                    WidgetKind.Single -> publishSingleMonitorWidget(this, boundId, renderState)
                    WidgetKind.List -> publishMonitorListWidget(this, boundId, renderState)
                }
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
internal fun WidgetSettings(
    kind: WidgetKind,
    server: PairedServer?,
    loaded: Boolean,
    usage: UsageState,
    offline: Boolean,
    saved: WidgetConfiguration?,
    defaults: Set<String>,
    defaultTheme: ThemeMode,
    onPair: () -> Unit,
    onRetry: () -> Unit,
    onSave: suspend (WidgetConfiguration) -> Boolean,
) {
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
                else -> {
                    val snapshot = usage.snapshot
                    if (offline && (usage == UsageState.Loading || snapshot != null)) {
                        ListNotice(
                            title = R.string.widget_offline,
                            message = snapshot?.let { R.string.snapshot_stale },
                            timestamp = snapshot?.fetchedAt,
                            onRetry = onRetry,
                        )
                    } else {
                        UsageNotice(usage, onRetry)
                    }
                    val monitors = snapshot?.response?.monitors.orEmpty()
                    if (monitors.isNotEmpty()) {
                        ConfiguredWidgetSettings(
                            kind, server, monitors, saved?.takeIf { it.matches(server) }, defaults, defaultTheme, onSave,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ConfiguredWidgetSettings(
    kind: WidgetKind,
    server: PairedServer,
    monitors: List<MonitorSummary>,
    saved: WidgetConfiguration?,
    defaults: Set<String>,
    defaultTheme: ThemeMode,
    onSave: suspend (WidgetConfiguration) -> Boolean,
) {
    var selected by rememberSaveable(server.serverId, server.deviceId) {
        mutableStateOf<List<String>>(ArrayList(saved?.monitorIds.orEmpty()))
    }
    var touched by rememberSaveable(server.serverId, server.deviceId) { mutableStateOf(false) }
    var theme by rememberSaveable { mutableStateOf(saved?.theme ?: defaultTheme) }
    var showReset by rememberSaveable { mutableStateOf(saved?.showResetTime ?: true) }
    var pending by rememberSaveable { mutableStateOf(false) }
    var failed by rememberSaveable { mutableStateOf(false) }
    val monitorIds = monitors.mapTo(mutableSetOf(), MonitorSummary::id)
    val available = selected.filter { it in monitorIds }
    val valid = available.size in kind.selectionSize

    LaunchedEffect(monitors, defaults, touched) {
        if (selected.isEmpty() && !touched) {
            selected = ArrayList(monitors.filter { it.id in defaults }.take(kind.selectionSize.last).map(MonitorSummary::id))
        }
    }

    LaunchedEffect(pending) {
        if (!pending) return@LaunchedEffect
        failed = !valid || !onSave(
            WidgetConfiguration(server.serverId, server.deviceId, available, theme = theme, showResetTime = showReset),
        )
        pending = false
    }

    Text(stringResource(R.string.settings_server), style = MaterialTheme.typography.labelLarge)
    Text(server.displayName)
    if (kind == WidgetKind.Single) {
        Text(stringResource(R.string.widget_select_monitor), style = MaterialTheme.typography.titleMedium)
        WidgetMonitorChoices(monitors, selected.singleOrNull()) {
            touched = true
            selected = arrayListOf(it)
        }
    } else {
        Text(stringResource(R.string.widget_select_list), style = MaterialTheme.typography.titleMedium)
        ListMonitorChoices(monitors, available, kind.selectionSize.last) {
            touched = true
            selected = ArrayList(it)
        }
    }
    if (selected.size != available.size) {
        Text(stringResource(if (kind == WidgetKind.Single) R.string.widget_selection_missing else R.string.widget_list_missing))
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
private fun ListMonitorChoices(
    monitors: List<MonitorSummary>,
    selected: List<String>,
    limit: Int,
    onSelection: (List<String>) -> Unit,
) {
    val byId = monitors.associateBy(MonitorSummary::id)
    val ordered = selected.mapNotNull(byId::get) + monitors.filterNot { it.id in selected }
    for (monitor in ordered) {
        val position = selected.indexOf(monitor.id)
        val checked = position >= 0
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).heightIn(min = 48.dp)
                    .toggleable(checked, enabled = checked || selected.size < limit, role = Role.Checkbox) {
                        onSelection(if (it) selected + monitor.id else selected - monitor.id)
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Checkbox(checked, onCheckedChange = null, enabled = checked || selected.size < limit)
                Text(monitor.displayName)
            }
            if (checked) {
                IconButton(enabled = position > 0, onClick = { onSelection(selected.moved(position, position - 1)) }) {
                    Icon(painterResource(R.drawable.widget_move_up), stringResource(R.string.widget_move_up, monitor.displayName))
                }
                IconButton(
                    enabled = position < selected.lastIndex,
                    onClick = { onSelection(selected.moved(position, position + 1)) },
                ) {
                    Icon(painterResource(R.drawable.widget_move_down), stringResource(R.string.widget_move_down, monitor.displayName))
                }
            }
        }
    }
}

private fun List<String>.moved(from: Int, to: Int): List<String> = toMutableList().apply {
    add(to, removeAt(from))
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
