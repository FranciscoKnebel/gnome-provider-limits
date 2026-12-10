package com.franciscoknebel.providerlimits

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.franciscoknebel.providerlimits.di.LocalAppContainer
import com.franciscoknebel.providerlimits.ui.AppShell
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.useDarkTheme

class MainActivity : ComponentActivity() {
    private val container get() = (application as ProviderLimitsApplication).container

    override fun onStart() {
        super.onStart()
        container.snapshots.setVisible(true)
        container.requestWidgetsOnOpen()
    }

    override fun onStop() {
        container.snapshots.setVisible(false)
        super.onStop()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val settings by container.settings.collectAsState()
            val darkTheme = useDarkTheme(settings.theme)
            SideEffect {
                val transparent = Color.Transparent.toArgb()
                val darkScrim = Color.Black.copy(alpha = 0.3f).toArgb()
                val style = SystemBarStyle.auto(transparent, darkScrim) { darkTheme }
                enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
            }
            CompositionLocalProvider(LocalAppContainer provides container) {
                ProviderLimitsTheme(darkTheme) {
                    AppShell(showDisabled = settings.showDisabled)
                }
            }
        }
    }
}
