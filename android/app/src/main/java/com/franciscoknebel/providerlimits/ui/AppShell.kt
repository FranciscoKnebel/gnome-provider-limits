package com.franciscoknebel.providerlimits.ui

import android.net.Uri
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.NavType
import androidx.navigation.navArgument
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.data.snapshot.UsageState
import com.franciscoknebel.providerlimits.di.LocalAppContainer
import com.franciscoknebel.providerlimits.ui.pairing.PairedServerSettings
import com.franciscoknebel.providerlimits.ui.pairing.PairingNotice
import com.franciscoknebel.providerlimits.ui.pairing.PairingScreen
import kotlinx.coroutines.launch

private enum class Destination(val route: String, @get:StringRes val title: Int) {
    Setup("setup", R.string.setup_title),
    Monitors("monitors", R.string.monitors_title),
    Detail("monitors/{monitorId}", R.string.detail_title),
    Settings("settings", R.string.settings_title),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppShell(themeMode: ThemeMode, onThemeChange: (ThemeMode) -> Unit) {
    val container = LocalAppContainer.current
    val pairing = container.pairing
    val snapshots = container.snapshots
    val repositoryState by snapshots.state.collectAsState()
    val server = repositoryState.server
    val notice by pairing.notice.collectAsState()
    val scope = rememberCoroutineScope()
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val current = Destination.entries.firstOrNull { it.route == entry?.destination?.route }
        ?: Destination.Setup

    val activeServer = server.takeUnless { repositoryState.usage == UsageState.Unauthorized }
    var showDisabled by rememberSaveable { mutableStateOf(false) }
    var routedDevice by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(activeServer, repositoryState.sessionLoaded) {
        val device = activeServer?.let { "${it.serverId}\n${it.baseUrl}\n${it.deviceId}" }
        if (!repositoryState.sessionLoaded || device == routedDevice) return@LaunchedEffect
        routedDevice = device
        val destination = if (activeServer == null) Destination.Setup else Destination.Monitors
        nav.navigate(destination.route) {
            popUpTo(nav.graph.id) { inclusive = true }
            launchSingleTop = true
        }
    }

    val monitorId = entry?.arguments?.getString("monitorId")
    LaunchedEffect(monitorId, activeServer) {
        snapshots.selectMonitor(if (activeServer == null) null else monitorId)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(current.title)) },
                navigationIcon = {
                    if (nav.previousBackStackEntry != null) {
                        TextButton(onClick = { nav.popBackStack() }) {
                            Text(stringResource(R.string.back))
                        }
                    }
                },
                actions = {
                    if (current != Destination.Settings) {
                        TextButton(onClick = { nav.navigate(Destination.Settings.route) }) {
                            Text(stringResource(R.string.settings_title))
                        }
                    }
                },
            )
        },
    ) { padding ->
        NavHost(
            navController = nav,
            startDestination = Destination.Setup.route,
            modifier = Modifier.padding(padding),
        ) {
            composable(Destination.Setup.route) {
                PairingScreen(pairing, notice)
            }
            composable(Destination.Monitors.route) {
                SnapshotList(
                    state = if (activeServer != null || repositoryState.usage == UsageState.Unauthorized) {
                        repositoryState
                    } else {
                        RepositoryState()
                    },
                    showDisabled = showDisabled,
                    onRefresh = snapshots::refresh,
                    onSelect = { nav.navigate("monitors/${Uri.encode(it)}") },
                )
            }
            composable(
                Destination.Detail.route,
                arguments = listOf(navArgument("monitorId") { type = NavType.StringType }),
            ) { detailEntry ->
                val id = detailEntry.arguments?.getString("monitorId") ?: return@composable
                SnapshotDetail(
                    id = id,
                    state = if (activeServer == null) RepositoryState() else repositoryState,
                    onRefresh = snapshots::refresh,
                )
            }
            composable(Destination.Settings.route) {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp)) {
                    ThemeSettings(themeMode, onThemeChange)
                    ShowDisabledSetting(showDisabled) { showDisabled = it }
                    if (server != null) {
                        PairedServerSettings(
                            onRepair = { nav.navigate(Destination.Setup.route) },
                            onForget = { scope.launch { pairing.forget() } },
                        )
                    }
                    PairingNotice(notice)
                }
            }
        }
    }
}

@Composable
private fun ThemeSettings(mode: ThemeMode, onThemeChange: (ThemeMode) -> Unit) {
    Column(Modifier.fillMaxWidth().selectableGroup()) {
        Text(stringResource(R.string.theme_title), style = MaterialTheme.typography.titleMedium)
        for (option in ThemeMode.entries) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .selectable(
                        selected = mode == option,
                        role = Role.RadioButton,
                        onClick = { onThemeChange(option) },
                    )
                    .padding(vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = mode == option, onClick = null)
                Text(stringResource(option.label))
            }
        }
    }
}

@Composable
private fun ShowDisabledSetting(checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange)
            .padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Switch(checked = checked, onCheckedChange = null)
        Text(stringResource(R.string.monitors_show_disabled))
    }
}
