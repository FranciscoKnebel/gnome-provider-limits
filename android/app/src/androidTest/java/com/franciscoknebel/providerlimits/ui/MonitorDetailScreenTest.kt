package com.franciscoknebel.providerlimits.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.DisplayStatus
import com.franciscoknebel.providerlimits.data.remote.FieldCategory
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.FieldType
import com.franciscoknebel.providerlimits.data.remote.FieldValue
import com.franciscoknebel.providerlimits.data.remote.FieldValueKind
import com.franciscoknebel.providerlimits.data.remote.MonitorDetail
import com.franciscoknebel.providerlimits.data.remote.MonitorHealth
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorState
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorVisibility
import com.franciscoknebel.providerlimits.data.remote.PrimaryField
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.remote.SnapshotField
import com.franciscoknebel.providerlimits.data.remote.UsageResponse
import com.franciscoknebel.providerlimits.data.remote.asSummary
import com.franciscoknebel.providerlimits.data.snapshot.DetailSnapshot
import com.franciscoknebel.providerlimits.data.snapshot.DetailState
import com.franciscoknebel.providerlimits.data.snapshot.UsageSnapshot
import com.franciscoknebel.providerlimits.data.snapshot.UsageState
import com.franciscoknebel.providerlimits.data.snapshot.RepositoryState
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import java.text.NumberFormat
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class MonitorDetailScreenTest {
    @get:Rule val compose = createComposeRule()

    private val strings get() = InstrumentationRegistry.getInstrumentation().targetContext.resources
    private val list get() = compose.onNodeWithTag("monitor-detail")
    private val state = mutableStateOf(repositoryState(monitor))
    private var refreshes = 0

    @Test
    fun readyRendersPrimaryAndLimitsFromRawPercentAndPairsTheResetOnce() {
        val primary = limit("primary", "Five-hour window", 42.5)
        val weekly = limit("weekly", "Weekly window", 25.0).copy(valueKind = FieldValueKind.Remaining)
        val reset = field("reset", "Reset timestamp", FieldType.Timestamp, FieldValue.Number(RESET.toDouble()), "Desktop time")
        showMonitor(monitor.copy(
            primary = PrimaryField(primary.name, primary.label, 42.5, 57.5, RESET, FieldStatus.Ok),
            fields = listOf(reset, weekly, primary),
            statusFields = listOf(primary.name, reset.name),
            panelFields = listOf(weekly.name),
        ))

        compose.onNodeWithText(monitor.displayName).assertIsDisplayed()
        val phoneTime = monitorTime(NOW - 10_000, strings.configuration.locales[0])
        compose.onNodeWithText(strings.getString(R.string.monitors_updated, phoneTime)).assertIsDisplayed()
        assertProgress(0.425f)
        val duration = MeasureFormat.getInstance(strings.configuration.locales[0], MeasureFormat.FormatWidth.SHORT)
            .formatMeasures(Measure(30, MeasureUnit.SECOND))
        val countdown = strings.getString(R.string.monitors_resets_in, duration)
        list.performScrollToNode(hasText(countdown))
        compose.onNodeWithText(countdown).assertIsDisplayed()
        compose.onAllNodes(hasText(countdown)).assertCountEquals(1)
        assertProgress(0.75f)
        compose.onNodeWithText(reset.label).assertDoesNotExist()
    }

    @Test
    fun aSuccessfulDetailReadClearsTheWarningEvenWhenTheListIsStillStale() {
        val summary = monitor.asSummary()
        val snapshot = UsageSnapshot(UsageResponse(1, NOW + SKEW, NOW, listOf(summary)), NOW, SKEW, null)
        val stale = UsageState.Stale(snapshot, 30_000, SnapshotProblem.Unreachable)
        state.value = RepositoryState(usage = stale, detail = DetailState(monitor.id, summary = summary))
        compose.setContent { Content() }
        text(R.string.monitors_cached).assertIsDisplayed()
        compose.runOnIdle {
            state.value = repositoryState(monitor).copy(usage = stale)
        }
        text(R.string.monitors_cached).assertDoesNotExist()
        compose.runOnIdle {
            val detail = checkNotNull(state.value.detail)
            state.value = state.value.copy(detail = detail.copy(problem = SnapshotProblem.Unreachable, refreshing = true))
        }
        text(R.string.monitors_cached).assertIsDisplayed()
    }

    @Test
    fun anOlderDetailIsMarkedCachedWhileRevalidationWaits() {
        val saved = repositoryState(monitor)
        val detail = checkNotNull(saved.detail)
        val reading = checkNotNull(detail.snapshot)
        state.value = saved.copy(detail = detail.copy(snapshot = reading.copy(stale = true), refreshing = true))
        compose.setContent { Content() }
        text(R.string.monitors_cached).assertIsDisplayed()
        compose.runOnIdle { state.value = saved }
        text(R.string.monitors_cached).assertDoesNotExist()
    }

    @Test
    fun aConflictDoesNotMakeAnOfflineReadingCurrent() {
        showMonitor(monitor)
        fun report(problem: SnapshotProblem?) {
            compose.runOnIdle {
                val detail = checkNotNull(state.value.detail)
                state.value = state.value.copy(detail = detail.copy(problem = problem))
            }
        }
        report(SnapshotProblem.Unreachable)
        text(R.string.monitors_cached).assertIsDisplayed()
        report(SnapshotProblem.AlreadyRefreshing)
        text(R.string.detail_already_refreshing).assertIsDisplayed()
        text(R.string.monitors_cached).assertIsDisplayed()
        report(null)
        text(R.string.monitors_cached).assertDoesNotExist()
    }

    @Test
    fun aNewerListCannotChangeTheSavedDetailTime() {
        val cached = monitor.copy(lastUpdated = null, fromCache = true)
        val later = NOW + 600_000
        val summary = cached.asSummary()
        val snapshot = UsageSnapshot(UsageResponse(1, later, later, listOf(summary)), later, 0, null)
        val usage = UsageState.Ready(snapshot)
        state.value = repositoryState(cached).copy(usage = usage)
        compose.setContent { Content() }
        fun time(millis: Long) = compose.onNodeWithText(
            strings.getString(R.string.monitors_snapshot_time, monitorTime(millis, strings.configuration.locales[0])),
        )
        time(later).assertDoesNotExist()
        time(NOW).assertIsDisplayed()
        compose.runOnIdle {
            state.value = RepositoryState(usage = usage, detail = DetailState(monitor.id, summary = summary))
        }
        time(later).assertIsDisplayed()
        time(NOW).assertDoesNotExist()
    }

    @Test
    fun summaryAndDetailUseTheirOwnDesktopClockOffsets() {
        val updated = NOW - 2 * SKEW
        val reading = monitor.copy(lastUpdated = updated)
        val summary = reading.asSummary()
        val snapshot = UsageSnapshot(UsageResponse(1, NOW - SKEW, updated, listOf(summary)), NOW, -SKEW, null)
        val usage = UsageState.Ready(snapshot)
        state.value = RepositoryState(usage = usage, detail = DetailState(monitor.id, summary = summary))
        compose.setContent { Content() }
        fun stamp(time: Long) = compose.onNodeWithText(
            strings.getString(R.string.monitors_updated, monitorTime(time, strings.configuration.locales[0])),
        )
        stamp(updated + SKEW).assertIsDisplayed()
        compose.runOnIdle { state.value = repositoryState(reading).copy(usage = usage) }
        stamp(updated - SKEW).assertIsDisplayed()
        stamp(updated + SKEW).assertDoesNotExist()
    }

    @Test
    fun telemetryShowsFormattedValuesForAllScalarTypes() {
        val fields = listOf(
            field("count", "Requests", FieldType.Count, FieldValue.Number(6.0), "6 requests"),
            field("tokens", "Tokens", FieldType.Tokens, FieldValue.Number(1200.0), "1.2k"),
            field("cost", "Cost", FieldType.Cost, FieldValue.Number(3.0), "US$ 3.00"),
            field("time", "Time", FieldType.Timestamp, FieldValue.Number(NOW.toDouble()), "Desktop timestamp"),
            field("bool", "Included", FieldType.Boolean, FieldValue.Boolean(true), "Yes"),
            field("text", "Tier", FieldType.Text, FieldValue.Text("pro"), "Professional"),
            field("percent", "Allowance", FieldType.Percent, FieldValue.Number(12.0), "12 percent"),
        )
        showMonitor(monitor.copy(fields = fields))
        for (field in fields) {
            val displayValue = checkNotNull(field.displayValue)
            list.performScrollToNode(hasText(displayValue))
            compose.onNodeWithText(displayValue).assertIsDisplayed()
        }
    }

    @Test
    fun partialCachedErrorAndUnavailableRemainDistinct() {
        val diagnostic = "Usage is unavailable."
        showMonitor(monitor.copy(
            status = MonitorStatus.Partial,
            health = MonitorHealth(MonitorSeverity.Partial, DisplayStatus.Partial, MonitorState.Partial),
            lastError = diagnostic,
        ))
        assertHealth(R.string.monitors_health_partial)
        compose.onNodeWithText(diagnostic).assertIsDisplayed()

        compose.runOnIdle {
            val partial = checkNotNull(state.value.detail?.snapshot?.monitor)
            state.value = repositoryState(partial.copy(fromCache = true))
        }
        text(R.string.monitors_cached).assertIsDisplayed()
        assertHealth(R.string.monitors_health_partial)

        compose.runOnIdle {
            state.value = repositoryState(monitor.copy(status = MonitorStatus.Error, health = null, lastError = diagnostic))
        }
        assertHealth(R.string.monitors_health_error)
        compose.onNodeWithText(diagnostic).assertIsDisplayed()

        compose.runOnIdle {
            state.value = repositoryState(monitor.copy(
                status = MonitorStatus.Unavailable,
                health = null,
                lastError = "<redacted>",
            ))
        }
        assertHealth(R.string.monitors_health_unavailable)
        text(R.string.snapshot_monitor_unavailable).assertIsDisplayed()
        compose.onNodeWithText("<redacted>").assertDoesNotExist()
    }

    @Test
    fun disabledAndZeroFieldMonitorsHaveTheirOwnMessages() {
        showMonitor(monitor.copy(enabled = false, status = MonitorStatus.Disabled, health = null))
        assertHealth(R.string.monitors_health_disabled)
        text(R.string.detail_disabled_message).assertIsDisplayed()
        text(R.string.detail_no_fields).assertDoesNotExist()

        compose.runOnIdle { state.value = repositoryState(monitor) }
        text(R.string.detail_no_fields).assertIsDisplayed()
    }

    @Test
    fun notApplicableFieldsStayHiddenUntilRequestedAndTheFilterRestores() {
        val gated = field("gated", "Plan allowance", FieldType.Count, FieldValue.Null, null)
            .copy(status = FieldStatus.NotApplicable)
        state.value = repositoryState(monitor.copy(fields = listOf(gated)))
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Content() }
        compose.onNodeWithText(gated.label).assertDoesNotExist()
        text(R.string.detail_show_not_applicable).performClick()
        list.performScrollToNode(hasText(gated.label))
        compose.onNodeWithText(gated.label).assertIsDisplayed()

        restoration.emulateSavedInstanceStateRestore()
        list.performScrollToNode(hasText(gated.label))
        text(R.string.detail_not_applicable).assertIsDisplayed()
    }

    @Test
    fun manualRefreshKeepsDetailsAndConflictOffersAnotherAttempt() {
        showMonitor(monitor)
        text(R.string.detail_refresh).performClick()
        compose.runOnIdle {
            assertEquals(1, refreshes)
            val detail = checkNotNull(state.value.detail)
            state.value = state.value.copy(detail = detail.copy(refreshing = true))
        }
        text(R.string.detail_refresh).assertIsNotEnabled()
        compose.onNodeWithText(monitor.displayName).assertIsDisplayed()
        compose.runOnIdle {
            val detail = checkNotNull(state.value.detail)
            state.value = state.value.copy(detail = detail.copy(refreshing = false, problem = SnapshotProblem.AlreadyRefreshing))
        }
        text(R.string.detail_already_refreshing).assertIsDisplayed()
        list.performScrollToIndex(0)
        list.performTouchInput { swipeDown() }
        compose.runOnIdle { assertEquals(2, refreshes) }
    }

    private fun showMonitor(value: MonitorDetail) {
        state.value = repositoryState(value)
        compose.setContent { Content() }
    }

    @androidx.compose.runtime.Composable
    private fun Content() {
        ProviderLimitsTheme(darkTheme = false) {
            SnapshotDetail(monitor.id, state.value, { refreshes++ }, nowMillis = { NOW })
        }
    }

    private fun text(id: Int) = compose.onNodeWithText(strings.getString(id))

    private fun assertHealth(label: Int) {
        val description = strings.getString(R.string.monitors_health, strings.getString(label))
        compose.onNodeWithContentDescription(description).assertIsDisplayed()
    }

    private fun assertProgress(ratio: Float) {
        val percent = NumberFormat.getPercentInstance(strings.configuration.locales[0])
            .apply { maximumFractionDigits = 1 }
            .format(ratio)
        val description = strings.getString(R.string.monitors_used_percent, percent)
        list.performScrollToNode(hasContentDescription(description))
        compose.onNodeWithContentDescription(description)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.ProgressBarRangeInfo, ProgressBarRangeInfo(ratio, 0f..1f)))
            .assertHeightIsAtLeast(24.dp)
            .assertIsDisplayed()
    }

    private companion object {
        const val NOW = 1_764_960_000_000L
        const val SKEW = 120_000L
        const val RESET = NOW + SKEW + 30_000L

        val monitor = MonitorDetail(
            id = "fixture",
            provider = Provider.Codex,
            displayName = "Work Monitor",
            shortDisplayName = "work",
            enabled = true,
            visibility = MonitorVisibility.Both,
            status = MonitorStatus.Ok,
            health = MonitorHealth(MonitorSeverity.Ok, DisplayStatus.Ok, MonitorState.Ok),
            lastUpdated = NOW + SKEW - 10_000L,
            fromCache = false,
            lastError = null,
            primary = null,
            statusFields = emptyList(),
            panelFields = emptyList(),
            fields = emptyList(),
        )

        fun repositoryState(monitor: MonitorDetail) = RepositoryState(
            detail = DetailState(monitor.id, snapshot = DetailSnapshot(monitor, NOW, SKEW), loading = false),
        )

        fun limit(name: String, label: String, percent: Double) =
            field(name, label, FieldType.Percent, FieldValue.Number(percent), "$percent%").copy(
                category = FieldCategory.Limit,
                valueKind = FieldValueKind.Used,
                resetAt = RESET,
                resetField = "reset",
            )

        fun field(name: String, label: String, type: FieldType, value: FieldValue, formatted: String?) = SnapshotField(
            name = name,
            label = label,
            type = type,
            category = FieldCategory.Telemetry,
            valueKind = null,
            resetField = null,
            value = value,
            status = FieldStatus.Ok,
            error = null,
            displayValue = formatted,
            resetAt = null,
        )
    }
}
