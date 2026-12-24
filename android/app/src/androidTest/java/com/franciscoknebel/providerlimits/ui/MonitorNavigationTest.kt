package com.franciscoknebel.providerlimits.ui

import android.net.Uri
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.widgets.WidgetConfiguration
import com.franciscoknebel.providerlimits.widgets.WidgetKind
import com.franciscoknebel.providerlimits.widgets.configuredMonitorFor
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class MonitorNavigationTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun literalNullIdSurvivesNavigationFromTheListAndBothWidgets() {
        val paired = PairedServer("server", "http://127.0.0.1:47821", "device", "Desktop")
        val single = WidgetConfiguration(paired.serverId, paired.deviceId, listOf("null"))
        val list = single.copy(monitorIds = listOf("other", "null"))
        val targets = listOf(
            "null",
            checkNotNull(single.configuredMonitorFor(paired)),
            checkNotNull(list.configuredMonitorFor(paired, WidgetKind.List, "null")),
        )
        lateinit var nav: NavHostController
        compose.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = "monitors") {
                composable("monitors") {}
                composable("monitors/{monitorId}", listOf(navArgument("monitorId") { type = monitorIdType })) {}
            }
        }
        for (target in targets) {
            compose.runOnIdle {
                nav.navigate("monitors/${Uri.encode(target)}")
                assertEquals("null", nav.currentBackStackEntry?.arguments?.getString("monitorId"))
                nav.popBackStack()
            }
        }
    }
}
