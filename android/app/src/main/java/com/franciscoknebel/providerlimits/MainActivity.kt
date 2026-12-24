package com.franciscoknebel.providerlimits

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import com.franciscoknebel.providerlimits.di.LocalAppContainer
import com.franciscoknebel.providerlimits.ui.AppShell
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.enableAppEdgeToEdge
import com.franciscoknebel.providerlimits.ui.useDarkTheme
import com.franciscoknebel.providerlimits.widgets.WidgetLaunch
import com.franciscoknebel.providerlimits.widgets.widgetLaunch

class MainActivity : ComponentActivity() {
    private var requestedWidget by mutableStateOf<WidgetLaunch?>(null)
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
        requestedWidget = if (savedInstanceState == null) widgetLaunch(intent) else {
            savedInstanceState.getInt("requested_widget").takeIf { it > 0 }
                ?.let {
                    WidgetLaunch(it, savedInstanceState.getBoolean("requested_repair"), savedInstanceState.getString("requested_monitor"))
                }
        }
        setContent {
            val settings by container.settings.collectAsState()
            val darkTheme = useDarkTheme(settings.theme)
            SideEffect { enableAppEdgeToEdge(darkTheme) }
            CompositionLocalProvider(LocalAppContainer provides container) {
                ProviderLimitsTheme(darkTheme) {
                    AppShell(
                        showDisabled = settings.showDisabled,
                        requestedWidget = requestedWidget,
                        onWidgetHandled = { requestedWidget = null },
                    )
                }
            }
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        requestedWidget = widgetLaunch(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        requestedWidget?.let {
            outState.putInt("requested_widget", it.id)
            outState.putBoolean("requested_repair", it.repair)
            outState.putString("requested_monitor", it.monitorId)
        }
    }
}
