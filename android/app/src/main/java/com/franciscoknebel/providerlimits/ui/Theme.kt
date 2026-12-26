package com.franciscoknebel.providerlimits.ui

import android.content.Context
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.annotation.StringRes
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode

internal fun ComponentActivity.enableAppEdgeToEdge(darkTheme: Boolean) {
    val transparent = Color.Transparent.toArgb()
    val darkScrim = Color.Black.copy(alpha = 0.3f).toArgb()
    val style = SystemBarStyle.auto(transparent, darkScrim) { darkTheme }
    enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
}

@Composable
fun useDarkTheme(mode: ThemeMode): Boolean = when (mode) {
    ThemeMode.System -> isSystemInDarkTheme()
    ThemeMode.Light -> false
    ThemeMode.Dark -> true
}

internal fun appColorScheme(context: Context, darkTheme: Boolean): ColorScheme = when {
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && darkTheme -> dynamicDarkColorScheme(context)
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> dynamicLightColorScheme(context)
    darkTheme -> darkColorScheme()
    else -> lightColorScheme()
}

internal fun ColorScheme.healthColor(@StringRes label: Int): Color = when (label) {
    R.string.monitors_health_healthy -> primary
    R.string.monitors_health_warning, R.string.monitors_health_partial -> tertiary
    R.string.monitors_health_critical, R.string.monitors_health_error -> error
    else -> onSurfaceVariant
}

@Composable
fun ProviderLimitsTheme(darkTheme: Boolean, content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = appColorScheme(LocalContext.current, darkTheme), content = content)
}
