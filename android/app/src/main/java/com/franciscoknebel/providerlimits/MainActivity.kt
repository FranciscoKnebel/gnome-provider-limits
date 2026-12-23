package com.franciscoknebel.providerlimits

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.franciscoknebel.providerlimits.di.LocalAppContainer
import com.franciscoknebel.providerlimits.ui.AppShell
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.ThemeMode
import com.franciscoknebel.providerlimits.ui.useDarkTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = (application as ProviderLimitsApplication).container
        setContent {
            var themeMode by rememberSaveable { mutableStateOf(ThemeMode.System) }
            val darkTheme = useDarkTheme(themeMode)
            SideEffect {
                val transparent = Color.Transparent.toArgb()
                val darkScrim = Color.Black.copy(alpha = 0.3f).toArgb()
                val style = SystemBarStyle.auto(transparent, darkScrim) { darkTheme }
                enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
            }
            CompositionLocalProvider(LocalAppContainer provides container) {
                ProviderLimitsTheme(darkTheme) {
                    AppShell(themeMode = themeMode, onThemeChange = { themeMode = it })
                }
            }
        }
    }
}
