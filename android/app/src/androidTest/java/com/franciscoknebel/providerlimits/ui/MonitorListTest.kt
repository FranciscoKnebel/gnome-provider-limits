package com.franciscoknebel.providerlimits.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.DisplayStatus
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorHealth
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorState
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.MonitorVisibility
import com.franciscoknebel.providerlimits.data.remote.PrimaryField
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.UsageSnapshot
import com.franciscoknebel.providerlimits.data.snapshot.UsageState
import java.text.NumberFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class MonitorListTest {
    @get:Rule val compose = createComposeRule()

    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val strings get() = context.resources
    private val locale get() = strings.configuration.locales[0]
    private val state = mutableStateOf(RepositoryState())
    private val showDisabled = mutableStateOf(false)
    private val dark = mutableStateOf(false)
    private var refreshes = 0
    private var selected: String? = null

    @Test
    fun loadingEmptyAndUnauthorizedHaveDistinctMessages() {
        showList(UsageState.Loading)
        compose.onNodeWithContentDescription(strings.getString(R.string.monitors_loading)).assertIsDisplayed()

        setUsage(UsageState.Empty(snapshot()))
        text(R.string.monitors_empty).assertIsDisplayed()
        text(R.string.monitors_empty_instruction).assertIsDisplayed()

        setUsage(UsageState.Unauthorized)
        text(R.string.pairing_revoked).assertIsDisplayed()
        text(R.string.monitors_retry).assertDoesNotExist()
    }

    @Test
    fun readyUsesServerOffsetAndOpensTheSelectedMonitor() {
        showList(UsageState.Ready(snapshot(monitor.copy(primary = primary))))
        val percent = NumberFormat.getPercentInstance(locale).apply { maximumFractionDigits = 1 }.format(0.425)
        val used = strings.getString(R.string.monitors_used_percent, percent)
        compose.onNodeWithContentDescription(used, useUnmergedTree = true)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.ProgressBarRangeInfo, ProgressBarRangeInfo(0.425f, 0f..1f)))
            .assertHeightIsAtLeast(24.dp)
            .assertIsDisplayed()

        val duration = MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT)
            .formatMeasures(Measure(30, MeasureUnit.SECOND))
        compose.onNodeWithText(strings.getString(R.string.monitors_resets_in, duration), useUnmergedTree = true)
            .assertIsDisplayed()
        val health = strings.getString(R.string.monitors_health, strings.getString(R.string.monitors_health_healthy))
        compose.onNodeWithContentDescription(health, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText(monitor.displayName).performClick()
        compose.runOnIdle { assertEquals(monitor.id, selected) }
    }

    @Test
    fun healthyConfiguredFieldsTakePrecedenceOverPartialReaderStatus() {
        val partial = monitor.copy(
            status = MonitorStatus.Partial,
            health = MonitorHealth(MonitorSeverity.Ok, DisplayStatus.Ok, MonitorState.Ok),
        )
        val healthy = strings.getString(R.string.monitors_health, strings.getString(R.string.monitors_health_healthy))
        val partialLabel = strings.getString(R.string.monitors_health, strings.getString(R.string.monitors_health_partial))
        showList(UsageState.Ready(snapshot(partial)))
        compose.onNodeWithContentDescription(healthy, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithContentDescription(partialLabel, useUnmergedTree = true).assertDoesNotExist()

        setUsage(UsageState.Ready(snapshot(partial.copy(health = null))))
        compose.onNodeWithContentDescription(partialLabel, useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun staleKeepsCachedRowsWithTimestampsAndRetry() {
        val cached = monitor.copy(fromCache = false)
        showList(UsageState.Stale(snapshot(cached), 31_000, SnapshotProblem.Unreachable))
        text(R.string.monitors_stale).assertIsDisplayed()
        text(R.string.pairing_unreachable).assertIsDisplayed()
        val timestamp = java.text.DateFormat.getDateTimeInstance(
            java.text.DateFormat.SHORT,
            java.text.DateFormat.SHORT,
            locale,
        ).format(java.util.Date(NOW))
        compose.onNodeWithText(strings.getString(R.string.monitors_snapshot_time, timestamp)).assertIsDisplayed()
        text(R.string.monitors_cached, unmerged = true).assertIsDisplayed()
        compose.onNodeWithText(cached.displayName).assertIsDisplayed()
        val phoneTime = monitorTime(NOW - 10_000, strings.configuration.locales[0])
        compose.onNodeWithText(strings.getString(R.string.monitors_updated, phoneTime), useUnmergedTree = true).assertIsDisplayed()

        text(R.string.monitors_retry).performClick()
        compose.runOnIdle {
            assertEquals(1, refreshes)
            state.value = state.value.copy(refreshing = true)
        }
        compose.onNodeWithText(cached.displayName).assertIsDisplayed()
    }

    @Test
    fun connectionAndServerFailuresOfferRetryAndHardMonitorErrorsShowDiagnostics() {
        showList(UsageState.Unreachable(SnapshotProblem.Unreachable))
        text(R.string.pairing_unreachable).assertIsDisplayed()
        text(R.string.monitors_retry).assertIsDisplayed()

        setUsage(UsageState.ServerError(SnapshotProblem.ServerError))
        text(R.string.snapshot_server_error).assertIsDisplayed()

        val failed = monitor.copy(status = MonitorStatus.Error, lastError = "Usage is unavailable.")
        setUsage(UsageState.Ready(snapshot(failed)))
        val health = strings.getString(R.string.monitors_health, strings.getString(R.string.monitors_health_error))
        compose.onNodeWithContentDescription(health, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("Usage is unavailable.", useUnmergedTree = true).assertIsDisplayed()
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo), useUnmergedTree = true)
            .assertCountEquals(0)
    }

    @Test
    fun pendingAndDisabledRowsFollowTheFilterAndServerOrder() {
        val disabled = monitor.copy(id = "first", displayName = "Disabled fixture", enabled = false, status = MonitorStatus.Disabled)
        val pending = monitor.copy(id = "second", displayName = "Pending fixture", status = MonitorStatus.Pending)
        showList(UsageState.Ready(snapshot(disabled, pending)))
        compose.onNodeWithText(disabled.displayName).assertDoesNotExist()
        val status = strings.getString(R.string.monitors_health_pending)
        compose.onNodeWithContentDescription(strings.getString(R.string.monitors_health, status), useUnmergedTree = true)
            .assertIsDisplayed()

        compose.runOnIdle { showDisabled.value = true }
        val first = compose.onNodeWithText(disabled.displayName).fetchSemanticsNode().boundsInRoot
        val second = compose.onNodeWithText(pending.displayName).fetchSemanticsNode().boundsInRoot
        assertTrue(first.top < second.top)
        compose.runOnIdle {
            showDisabled.value = false
            state.value = RepositoryState(usage = UsageState.Ready(snapshot(disabled)))
        }
        text(R.string.monitors_disabled_instruction).assertIsDisplayed()
    }

    @Test
    fun largeTextWrapsAndOnlyUserRefreshCallsTheRepository() {
        val label = "A Monitor with a configured name long enough to wrap at two hundred percent font scale"
        showList(
            UsageState.Ready(snapshot(monitor.copy(displayName = label, primary = primary))),
            fontScale = 2f,
            now = NOW + 30_000,
        )
        compose.runOnIdle { dark.value = true }
        val title = compose.onNodeWithText(label, useUnmergedTree = true)
        val results = mutableListOf<TextLayoutResult>()
        title.assertIsDisplayed().performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        assertTrue(results.single().lineCount > 1)
        assertFalse(results.single().hasVisualOverflow)

        compose.onNodeWithTag("monitor-list").performScrollToNode(
            hasText(strings.getString(R.string.monitors_reset_due)),
        )
        compose.runOnIdle { assertEquals(0, refreshes) }
        compose.onNodeWithTag("monitor-list").performTouchInput { swipeDown() }
        compose.runOnIdle { assertEquals(1, refreshes) }
        title.assertIsDisplayed()
    }

    private fun text(id: Int, unmerged: Boolean = false) =
        compose.onNodeWithText(strings.getString(id), useUnmergedTree = unmerged)

    private fun showList(usage: UsageState, fontScale: Float = 1f, now: Long = NOW) {
        state.value = RepositoryState(usage = usage)
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                ProviderLimitsTheme(dark.value) {
                    SnapshotList(
                        state = state.value,
                        showDisabled = showDisabled.value,
                        onRefresh = { refreshes++ },
                        onSelect = { selected = it },
                        nowMillis = { now },
                    )
                }
            }
        }
    }

    private fun setUsage(usage: UsageState) {
        compose.runOnIdle { state.value = RepositoryState(usage = usage) }
    }

    private fun snapshot(vararg monitors: MonitorSummary) = UsageSnapshot(
        response = UsageResponse(1, NOW + SKEW, NOW + SKEW - 10_000, monitors.toList()),
        fetchedAt = NOW,
        clockSkewMillis = SKEW,
        etag = null,
    )

    private companion object {
        const val NOW = 1_764_960_000_000L
        const val SKEW = 120_000L
        val monitor = MonitorSummary(
            id = "fixture",
            provider = Provider.Codex,
            displayName = "Work Monitor",
            shortDisplayName = "work",
            enabled = true,
            visibility = MonitorVisibility.Both,
            status = MonitorStatus.Ok,
            health = null,
            lastUpdated = NOW + SKEW - 10_000,
            fromCache = false,
            lastError = null,
            primary = null,
        )
        val primary = PrimaryField("used_percent_primary", "Used", 42.5, 57.5, NOW + SKEW + 30_000, FieldStatus.Ok)
    }
}
