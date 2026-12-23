package com.franciscoknebel.providerlimits.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.franciscoknebel.providerlimits.R

private enum class Destination(val route: String, @get:StringRes val title: Int) {
    Setup("setup", R.string.setup_title),
    Monitors("monitors", R.string.monitors_title),
    Detail("monitors/detail", R.string.detail_title),
    Settings("settings", R.string.settings_title),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppShell(themeMode: ThemeMode, onThemeChange: (ThemeMode) -> Unit) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val current = Destination.entries.firstOrNull { it.route == entry?.destination?.route }
        ?: Destination.Setup

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(current.title)) },
                navigationIcon = {
                    if (current != Destination.Setup) {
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
                EmptyScreen(R.string.setup_empty) {
                    Button(onClick = { nav.navigate(Destination.Monitors.route) }) {
                        Text(stringResource(R.string.monitors_title))
                    }
                }
            }
            composable(Destination.Monitors.route) {
                EmptyScreen(R.string.monitors_empty) {
                    TextButton(onClick = { nav.navigate(Destination.Detail.route) }) {
                        Text(stringResource(R.string.detail_title))
                    }
                }
            }
            composable(Destination.Detail.route) {
                EmptyScreen(R.string.detail_empty)
            }
            composable(Destination.Settings.route) {
                ThemeSettings(themeMode, onThemeChange)
            }
        }
    }
}

@Composable
private fun EmptyScreen(@StringRes message: Int, actions: @Composable () -> Unit = {}) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
    ) {
        Text(stringResource(message))
        actions()
    }
}

@Composable
private fun ThemeSettings(mode: ThemeMode, onThemeChange: (ThemeMode) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(24.dp).selectableGroup()) {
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
