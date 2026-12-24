package com.franciscoknebel.providerlimits.ui

import android.net.Uri
import android.os.Bundle
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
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
import com.franciscoknebel.providerlimits.ui.pairing.PairingScreen
import com.franciscoknebel.providerlimits.ui.settings.SettingsScreen
import com.franciscoknebel.providerlimits.widgets.WidgetLaunch
import com.franciscoknebel.providerlimits.widgets.configuredMonitorFor
import com.franciscoknebel.providerlimits.widgets.widgetKind
import java.io.IOException

// Navigation's default StringType treats the valid Monitor ID "null" as a missing value.
internal val monitorIdType: NavType<String> = object : NavType<String>(isNullableAllowed = false) {
    override fun put(bundle: Bundle, key: String, value: String) = bundle.putString(key, value)
    override fun get(bundle: Bundle, key: String) = bundle.getString(key)
    override fun parseValue(value: String) = value
}

private enum class Destination(val route: String, @get:StringRes val title: Int) {
    Setup("setup", R.string.setup_title),
    Monitors("monitors", R.string.monitors_title),
    Detail("monitors/{monitorId}", R.string.detail_title),
    Settings("settings", R.string.settings_title),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AppShell(showDisabled: Boolean, requestedWidget: WidgetLaunch? = null, onWidgetHandled: () -> Unit = {}) {
    val context = LocalContext.current
    val container = LocalAppContainer.current
    val pairing = container.pairing
    val snapshots = container.snapshots
    val repositoryState by snapshots.state.collectAsState()
    val server = repositoryState.server
    val notice by pairing.notice.collectAsState()
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val current = Destination.entries.firstOrNull { it.route == entry?.destination?.route }
        ?: Destination.Setup

    val activeServer = server.takeUnless { repositoryState.usage == UsageState.Unauthorized }
    var routedDevice by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(activeServer, repositoryState.sessionLoaded, requestedWidget) {
        val device = activeServer?.let { "${it.serverId}\n${it.baseUrl}\n${it.deviceId}\n${it.pairedAt}" }
        if (!repositoryState.sessionLoaded) return@LaunchedEffect
        if (device != routedDevice) {
            routedDevice = device
            val destination = if (activeServer == null) Destination.Setup else Destination.Monitors
            nav.navigate(destination.route) {
                popUpTo(nav.graph.id) { inclusive = true }
                launchSingleTop = true
            }
        }
        if (requestedWidget != null) {
            val kind = widgetKind(context, requestedWidget.id)
            if (kind != null && requestedWidget.repair && activeServer == null) {
                nav.navigate(Destination.Setup.route) {
                    popUpTo(nav.graph.id) { inclusive = true }
                    launchSingleTop = true
                }
            } else if (kind != null && !requestedWidget.repair && activeServer != null) {
                val monitor = try {
                    container.widgets.configurations.read(requestedWidget.id)
                        .configuredMonitorFor(activeServer, kind, requestedWidget.monitorId)
                } catch (_: IOException) {
                    null
                }
                if (monitor != null) nav.navigate("monitors/${Uri.encode(monitor)}") {
                    popUpTo(Destination.Monitors.route)
                    launchSingleTop = true
                }
            }
            onWidgetHandled()
        }
    }

    DisposableEffect(snapshots, current) {
        snapshots.setSettingsVisible(current == Destination.Settings)
        onDispose { snapshots.setSettingsVisible(false) }
    }

    val monitorId = entry?.arguments?.getString("monitorId")
    LaunchedEffect(monitorId, activeServer) {
        snapshots.selectMonitor(if (activeServer == null) null else monitorId)
    }

    Scaffold(
        topBar = {
            AppBar(
                destination = current,
                onBack = if (nav.previousBackStackEntry == null) null else { { nav.popBackStack() } },
                onSettings = if (current == Destination.Settings) null else { { nav.navigate(Destination.Settings.route) } },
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
                arguments = listOf(navArgument("monitorId") { type = monitorIdType }),
            ) { detailEntry ->
                val id = detailEntry.arguments?.getString("monitorId") ?: return@composable
                SnapshotDetail(
                    id = id,
                    state = if (activeServer == null) RepositoryState() else repositoryState,
                    onRefresh = snapshots::refresh,
                )
            }
            composable(Destination.Settings.route) {
                SettingsScreen(
                    state = if (activeServer == null) RepositoryState() else repositoryState,
                    notice = notice,
                    onRepair = { nav.navigate(Destination.Setup.route) },
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AppBar(destination: Destination, onBack: (() -> Unit)?, onSettings: (() -> Unit)?) {
    val density = LocalDensity.current
    val largeText = density.fontScale > 1.3f
    val title = stringResource(destination.title)
    val back: @Composable () -> Unit = {
        if (onBack != null) TextButton(onClick = onBack) { Text(stringResource(R.string.back)) }
    }
    val settings: @Composable () -> Unit = {
        if (onSettings != null) TextButton(onClick = onSettings) { Text(stringResource(R.string.settings_title)) }
    }
    if (largeText && onBack != null && onSettings != null) {
        Surface {
            Column(Modifier.fillMaxWidth().windowInsetsPadding(TopAppBarDefaults.windowInsets)) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    back()
                    settings()
                }
                Text(
                    title,
                    Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge,
                )
            }
        }
    } else {
        val lineHeight = MaterialTheme.typography.titleLarge.lineHeight
        val expandedHeight = if (largeText) maxOf(64.dp, with(density) { lineHeight.toDp() } * 2 + 8.dp) else 64.dp
        TopAppBar(
            expandedHeight = expandedHeight,
            title = { Text(title, Modifier.semantics { heading() }) },
            navigationIcon = back,
            actions = { settings() },
        )
    }
}
