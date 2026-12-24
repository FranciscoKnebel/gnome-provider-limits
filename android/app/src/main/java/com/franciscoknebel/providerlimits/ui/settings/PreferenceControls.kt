package com.franciscoknebel.providerlimits.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.snapshot.MAX_POLL_SECONDS
import com.franciscoknebel.providerlimits.data.snapshot.MIN_POLL_SECONDS

@Composable
internal fun PollingSetting(seconds: Int, onChange: (Int) -> Unit) {
    var pending by rememberSaveable(seconds) { mutableStateOf(seconds.toString()) }
    val interval = pending.toIntOrNull()
    val valid = interval != null && interval in MIN_POLL_SECONDS..MAX_POLL_SECONDS
    val focus = LocalFocusManager.current
    OutlinedTextField(
        value = pending,
        onValueChange = { if (it.length <= 12) pending = it },
        label = { Text(stringResource(R.string.settings_poll_seconds)) },
        supportingText = {
            Text(stringResource(R.string.settings_poll_bounds, MIN_POLL_SECONDS, MAX_POLL_SECONDS))
        },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        singleLine = true,
        isError = pending.isNotEmpty() && !valid,
        modifier = Modifier.fillMaxWidth(),
    )
    Button(enabled = valid && interval != seconds, onClick = {
        interval?.let(onChange)
        focus.clearFocus()
    }) { Text(stringResource(R.string.settings_apply)) }
    Text(stringResource(R.string.settings_poll_help), style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun ThemeSetting(theme: ThemeMode, onChange: (ThemeMode) -> Unit) {
    Column(Modifier.fillMaxWidth().selectableGroup()) {
        for (option in ThemeMode.entries) {
            val label = when (option) {
                ThemeMode.System -> R.string.theme_system
                ThemeMode.Light -> R.string.theme_light
                ThemeMode.Dark -> R.string.theme_dark
            }
            val selected = theme == option
            PreferenceChoice(
                modifier = Modifier.selectable(selected = selected, role = Role.RadioButton, onClick = { onChange(option) }),
                label = stringResource(label),
                control = { RadioButton(selected = selected, onClick = null) },
            )
        }
    }
}

@Composable
internal fun ShowDisabledSetting(checked: Boolean, onChange: (Boolean) -> Unit) {
    PreferenceChoice(
        modifier = Modifier.toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
        label = stringResource(R.string.monitors_show_disabled),
        control = { Switch(checked = checked, onCheckedChange = null) },
    )
}

@Composable
internal fun WidgetDefaultsSetting(
    monitors: List<MonitorSummary>,
    selected: Set<String>,
    onChange: (String, Boolean) -> Unit,
) {
    if (monitors.isEmpty()) {
        Text(stringResource(R.string.monitors_empty), style = MaterialTheme.typography.bodyMedium)
        return
    }
    Text(stringResource(R.string.settings_widget_help), style = MaterialTheme.typography.bodySmall)
    Column {
        for (monitor in monitors) {
            val checked = monitor.id in selected
            PreferenceChoice(
                modifier = Modifier.toggleable(value = checked, role = Role.Checkbox) { onChange(monitor.id, it) },
                label = monitor.displayName,
                control = { Checkbox(checked = checked, onCheckedChange = null) },
            )
        }
    }
}

@Composable
private fun PreferenceChoice(modifier: Modifier, label: String, control: @Composable () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).then(modifier).padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        control()
        Text(label)
    }
}
