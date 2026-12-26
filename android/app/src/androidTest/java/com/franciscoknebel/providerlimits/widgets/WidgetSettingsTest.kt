package com.franciscoknebel.providerlimits.widgets

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.MonitorVisibility
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.UsageSnapshot
import com.franciscoknebel.providerlimits.data.snapshot.UsageState
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.monitorTime
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class WidgetSettingsTest {
    @get:Rule val compose = createComposeRule()

    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val usage = mutableStateOf<UsageState>(UsageState.Loading)
    private val offline = mutableStateOf(false)
    private var retries = 0

    @Test
    fun offlineSetupShowsLoadingThenEmptyAfterReconnectingWithoutRetry() {
        offline.value = true
        show(WidgetKind.List)
        val spinner = compose.onNodeWithContentDescription(context.getString(R.string.monitors_loading))
        text(R.string.widget_offline).assertIsDisplayed()
        text(R.string.monitors_retry).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()
        spinner.assertDoesNotExist()

        compose.runOnIdle { offline.value = false }
        text(R.string.widget_offline).assertDoesNotExist()
        spinner.assertIsDisplayed()
        update(UsageState.Empty(snapshot()))
        text(R.string.monitors_empty).assertIsDisplayed()
        compose.runOnIdle { assertEquals(0, retries) }
    }

    @Test
    fun loadingAndFailuresDoNotClaimTheServerHasNoMonitors() {
        show(WidgetKind.List)
        compose.onNodeWithContentDescription(context.getString(R.string.monitors_loading)).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()

        update(UsageState.Unreachable(SnapshotProblem.Unreachable))
        text(R.string.pairing_unreachable).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()
        text(R.string.monitors_retry).performClick()
        compose.runOnIdle { assertEquals(1, retries) }

        update(UsageState.ServerError(SnapshotProblem.InvalidResponse))
        text(R.string.snapshot_server_error).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()

        update(UsageState.Empty(snapshot()))
        text(R.string.monitors_empty).assertIsDisplayed()
        text(R.string.widget_save).assertDoesNotExist()
    }

    @Test
    fun offlineSetupDatesSavedResultsWithoutTreatingAnEmptySnapshotAsCurrent() {
        val saved = snapshot(monitor)
        val date = context.getString(
            R.string.monitors_snapshot_time,
            monitorTime(saved.fetchedAt, context.resources.configuration.locales[0]),
        )
        offline.value = true
        usage.value = UsageState.Ready(saved)
        show(WidgetKind.Single)
        text(R.string.widget_offline).assertIsDisplayed()
        text(R.string.snapshot_stale).assertIsDisplayed()
        compose.onNodeWithText(date).assertIsDisplayed()
        compose.onNodeWithText(monitor.displayName).performScrollTo().performClick()

        compose.runOnIdle { offline.value = false }
        text(R.string.widget_offline).assertDoesNotExist()
        compose.onNodeWithText(monitor.displayName).assertIsDisplayed()

        compose.runOnIdle {
            offline.value = true
            usage.value = UsageState.Empty(snapshot())
        }
        text(R.string.widget_offline).assertIsDisplayed()
        compose.onNodeWithText(date).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()
        compose.runOnIdle { offline.value = false }
        text(R.string.monitors_empty).assertIsDisplayed()
        compose.onNodeWithText(date).assertDoesNotExist()
    }

    @Test
    fun onlineSetupKeepsTheSelectionAndWarnsWhenReadingsExpire() {
        val ready = snapshot(monitor)
        usage.value = UsageState.Ready(ready)
        show(WidgetKind.Single)
        val choice = compose.onNodeWithText(monitor.displayName)
        choice.performScrollTo().performClick()
        text(R.string.monitors_stale).assertDoesNotExist()

        update(UsageState.Stale(ready, 30_000))
        text(R.string.snapshot_stale).performScrollTo().assertIsDisplayed()
        choice.performScrollTo().assertIsSelected()

        val empty = snapshot()
        update(UsageState.Empty(empty))
        text(R.string.monitors_empty).performScrollTo().assertIsDisplayed()
        update(UsageState.Stale(empty, 30_000))
        text(R.string.monitors_empty).assertDoesNotExist()
        text(R.string.monitors_stale).performScrollTo().assertIsDisplayed()
        compose.runOnIdle { assertEquals(0, retries) }
    }

    @Test
    fun savedChoicesStayAvailableWithAWarningUntilTheNextSuccess() {
        show(WidgetKind.Single)
        update(UsageState.Stale(snapshot(monitor), 5_000, SnapshotProblem.TimedOut))
        text(R.string.monitors_stale).assertIsDisplayed()
        text(R.string.pairing_unreachable).assertIsDisplayed()
        text(R.string.monitors_empty).assertDoesNotExist()
        compose.onNodeWithText(monitor.displayName).performScrollTo().performClick()

        update(UsageState.Ready(snapshot(monitor)))
        text(R.string.monitors_stale).assertDoesNotExist()
        compose.onNodeWithText(monitor.displayName).performScrollTo().assertIsDisplayed()
    }

    private fun show(kind: WidgetKind) {
        compose.setContent {
            ProviderLimitsTheme(false) {
                WidgetSettings(
                    kind = kind,
                    server = PairedServer("server", "http://127.0.0.1:47821", "device", "Desktop"),
                    loaded = true,
                    usage = usage.value,
                    offline = offline.value,
                    saved = null,
                    defaults = emptySet(),
                    defaultTheme = ThemeMode.System,
                    onPair = {},
                    onRetry = { retries++ },
                    onSave = { true },
                )
            }
        }
    }

    private fun update(state: UsageState) = compose.runOnIdle { usage.value = state }

    private fun text(id: Int) = compose.onNodeWithText(context.getString(id))

    private fun snapshot(vararg monitors: MonitorSummary) =
        UsageSnapshot(UsageResponse(1, 1_000, 1_000, monitors.toList()), 1_000, 0, null)

    private companion object {
        private val monitor = MonitorSummary(
            id = "fixture", provider = Provider.Codex, displayName = "Work Monitor", shortDisplayName = "work",
            enabled = true, visibility = MonitorVisibility.Both, status = MonitorStatus.Ok, health = null,
            lastUpdated = 1_000, fromCache = false, lastError = null, primary = null,
        )
    }
}
