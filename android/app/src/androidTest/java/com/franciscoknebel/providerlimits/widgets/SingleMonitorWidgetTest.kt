package com.franciscoknebel.providerlimits.widgets

import android.os.Build
import android.view.View
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.SimpleDateFormat
import java.util.Date
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SingleMonitorWidgetTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    @Test
    fun offlineReadingAnnouncesDisconnectionAndClearsItOnReconnect() {
        val snapshot = cached.copy(stale = false)
        val state = WidgetRenderState(snapshot, configuration, offline = true)
        val view = inflate(state)
        val offline = context.getString(R.string.widget_offline)
        val stale = context.getString(R.string.widget_stale_at, "").trim()
        assertTrue(view.contentDescription.contains(offline))
        assertTrue(view.contentDescription.contains(stale))
        instrumentation.runOnMainSync {
            singleMonitorViews(context, 512, state.copy(offline = false)).reapply(context, view)
        }
        assertTrue(!view.contentDescription.contains(offline))
        assertTrue(!view.contentDescription.contains(stale))
    }

    @Test
    fun aRemainingOnlyReadingKeepsItsLabelAndUsesTheComplementForProgress() {
        val remaining = monitor.copy(usedPercent = null, remainingPercent = 25.0)
        val view = inflate(cached.copy(rows = listOf(remaining)), configuration)
        val percentage = view.findViewById<TextView>(R.id.widget_percent)
        assertEquals(View.VISIBLE, percentage.visibility)
        assertTrue(percentage.text.contains(context.getString(R.string.widget_remaining_percent, "").trim()))
        assertEquals(750, view.findViewById<ProgressBar>(R.id.widget_progress).progress)
    }

    @Test
    fun weeklyResetFitsTheSingleWidgetAndRetainsTheSpokenTime() {
        val reset = localEvening(7)
        val skew = 3_600_000L
        val weekly = cached.copy(clockSkewMillis = skew, rows = listOf(monitor.copy(resetAt = reset + skew)))
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                val view = minimumWidget(context, locale, 110) {
                    singleMonitorViews(it, 512, WidgetRenderState(weekly, configuration))
                }
                assertWeeklyReset(view, reset, locale)
            }
        }
    }

    @Test
    fun warningsAndRecoveryActionsFitTheMinimumSingleWidget() {
        val states = SnapshotProblem.entries.map { WidgetSnapshot.Unavailable(it) } + listOf(
            WidgetSnapshot.Revoked,
            WidgetSnapshot.Setup,
            cached.copy(rows = emptyList()),
        )
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                for (state in states) {
                    val view = minimumWidget(context, locale, 110) {
                        singleMonitorViews(it, 512, WidgetRenderState(state, configuration))
                    }
                    val title = view.textBounds(R.id.widget_title)
                    val action = view.textBounds(R.id.widget_action)
                    assertTrue(title.bottom <= action.top)
                    assertTrue(view.hasOnClickListeners())
                    for (id in listOf(R.id.widget_title, R.id.widget_action)) {
                        assertTrue(view.contentDescription.contains(view.findViewById<TextView>(id).text))
                    }
                }
            }
        }
    }

    @Test
    fun minimumWidgetPreservesTheCachedClockAtDoubleFontScale() {
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                val view = minimumWidget(context, locale, 110) {
                    singleMonitorViews(it, 512, WidgetRenderState(cached, configuration))
                }
                assertCachedClockFits(view)
            }
        }
    }

    private fun assertCachedClockFits(view: View) {
        val resources = view.resources
        val updated = view.findViewById<TextView>(R.id.widget_updated)
        assertTrue(updated.height >= updated.layout.height)
        assertTrue(updated.bottom <= view.height)
        val visible = updated.text.length - updated.layout.getEllipsisCount(0)
        val time = SimpleDateFormat("HH:mm", resources.configuration.locales[0])
            .format(Date(requireNotNull(monitor.lastUpdated)))
        assertTrue(updated.text.take(visible).contains(resources.getString(R.string.widget_cached_time, time)))
    }

    @Test
    fun cachedWidgetInflatesWithItsProgressTimestampAndAccessibleHealth() {
        val view = inflate(cached, configuration)
        assertEquals(monitor.displayName, view.findViewById<TextView>(R.id.widget_title).text.toString())
        assertEquals(425, view.findViewById<ProgressBar>(R.id.widget_progress).progress)
        val timestamp = requireNotNull(monitor.lastUpdated)
        val locale = context.resources.configuration.locales[0]
        instrumentation.runOnMainSync {
            layoutAtMinimumSize(view, 110)
            assertCachedClockFits(view)
        }
        assertTrue(view.contentDescription.contains(context.getString(R.string.widget_stale_at, monitorTime(timestamp, locale))))
        val label = context.getString(R.string.monitors_health, context.getString(R.string.monitors_health_healthy))
        assertTrue(view.contentDescription.contains(label))
        assertTrue(view.contentDescription.contains(context.getString(R.string.widget_reset_at, "").trim()))
        assertTrue(view.isClickable)
    }

    @Test
    fun missingReadingUsesTheSnapshotClockWithoutInventingAnUpdate() {
        val pending = cached.copy(rows = listOf(monitor.copy(lastUpdated = null)))
        val view = inflate(pending, configuration)
        val clock = SimpleDateFormat("HH:mm", context.resources.configuration.locales[0]).format(Date(pending.fetchedAt))
        assertEquals(context.getString(R.string.widget_stale_snapshot, clock),
            view.findViewById<TextView>(R.id.widget_updated).text.toString())
        assertTrue(view.contentDescription.contains(context.getString(R.string.widget_no_reading)))
        assertTrue(view.contentDescription.contains(context.getString(R.string.monitors_snapshot_time, "").trim()))
    }

    @Test
    fun resetVisibilityAndTheChosenThemeApplyToRemoteViews() {
        val first = inflate(cached.copy(stale = false), configuration.copy(theme = ThemeMode.Light))
        val second = inflate(cached.copy(stale = false), configuration.copy(theme = ThemeMode.Dark, showResetTime = false))
        assertEquals(View.VISIBLE, first.findViewById<TextView>(R.id.widget_reset).visibility)
        assertEquals(View.GONE, second.findViewById<TextView>(R.id.widget_reset).visibility)
        assertEquals(View.VISIBLE, second.findViewById<TextView>(R.id.widget_updated).visibility)
        assertNotEquals(
            first.findViewById<TextView>(R.id.widget_title).currentTextColor,
            second.findViewById<TextView>(R.id.widget_title).currentTextColor,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            assertNotEquals(first.backgroundTintList?.defaultColor, second.backgroundTintList?.defaultColor)
        }
    }

    @Test
    fun resetTimeBecomesDueAtTheDeadline() {
        val before = inflate(cached.copy(stale = false), configuration)
        val expired = cached.copy(stale = false, rows = listOf(monitor.copy(remainingMillis = 0)))
        val after = inflate(expired, configuration)
        val stale = inflate(expired.copy(stale = true), configuration)
        val locale = context.resources.configuration.locales[0]
        val reset = context.getString(R.string.widget_reset_at, monitorTime(requireNotNull(monitor.resetAt), locale))
        val due = context.getString(R.string.monitors_reset_due)
        assertTrue(before.contentDescription.contains(reset))
        val clock = SimpleDateFormat("HH:mm", locale).format(Date(requireNotNull(monitor.resetAt)))
        assertTrue(before.findViewById<TextView>(R.id.widget_reset).text.contains(clock))
        for (view in listOf(after, stale)) {
            assertEquals(due, view.findViewById<TextView>(R.id.widget_reset).text.toString())
            assertEquals(View.VISIBLE, view.findViewById<TextView>(R.id.widget_updated).visibility)
            assertTrue(!view.contentDescription.contains(reset))
        }
        assertTrue(stale.contentDescription.contains(due))
    }

    @Test
    fun setupRevocationAndRemovedMonitorsHaveDistinctActions() {
        val setup = inflate(WidgetSnapshot.Setup, null)
        assertEquals(context.getString(R.string.widget_configure), setup.findViewById<TextView>(R.id.widget_action).text)
        val revoked = inflate(WidgetSnapshot.Revoked, configuration)
        assertEquals(context.getString(R.string.widget_pair_again), revoked.findViewById<TextView>(R.id.widget_action).text)
        val oversized = inflate(WidgetSnapshot.Unavailable(SnapshotProblem.SnapshotTooLarge), configuration)
        assertEquals(context.getString(R.string.snapshot_too_large), oversized.findViewById<TextView>(R.id.widget_title).text)
        val removed = inflate(cached.copy(rows = emptyList()), configuration)
        assertEquals(
            context.getString(R.string.snapshot_monitor_unavailable),
            removed.findViewById<TextView>(R.id.widget_title).text,
        )
    }

    private fun inflate(snapshot: WidgetSnapshot, configuration: WidgetConfiguration?): View =
        inflate(WidgetRenderState(snapshot, configuration))

    private fun inflate(state: WidgetRenderState): View {
        lateinit var result: View
        instrumentation.runOnMainSync {
            val views = singleMonitorViews(context, 512, state)
            result = views.apply(context, FrameLayout(context))
        }
        return result
    }

    private companion object {
        val configuration = WidgetConfiguration("server", "device", listOf("codex"))
        val monitor = WidgetMonitor(
            id = "codex",
            displayName = "Codex",
            provider = Provider.Codex,
            status = MonitorStatus.Ok,
            severity = MonitorSeverity.Ok,
            fromCache = false,
            lastUpdated = 1_764_960_000_000L,
            usedPercent = 42.5,
            remainingPercent = 57.5,
            resetAt = 1_764_960_030_000L,
            remainingMillis = 30_000L,
        )
        val cached = WidgetSnapshot.Monitors(listOf(monitor), 1_764_960_000_000L, 0L, stale = true, problem = null)
    }
}
