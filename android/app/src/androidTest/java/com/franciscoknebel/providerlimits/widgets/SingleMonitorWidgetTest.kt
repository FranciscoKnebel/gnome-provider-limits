package com.franciscoknebel.providerlimits.widgets

import android.os.Build
import android.view.View
import android.widget.Chronometer
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SingleMonitorWidgetTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    @Test
    fun cachedWidgetInflatesWithItsProgressTimestampAndAccessibleHealth() {
        val view = inflate(cached, configuration)
        assertEquals(monitor.displayName, view.findViewById<TextView>(R.id.widget_title).text.toString())
        assertEquals(425, view.findViewById<ProgressBar>(R.id.widget_progress).progress)
        assertTrue(
            view.findViewById<TextView>(R.id.widget_updated).text
                .contains(context.getString(R.string.widget_stale_at, "").trim()),
        )
        val label = context.getString(R.string.monitors_health, context.getString(R.string.monitors_health_healthy))
        assertTrue(view.contentDescription.contains(label))
        assertTrue(view.contentDescription.contains(context.getString(R.string.widget_reset_at, "").trim()))
        assertTrue(view.isClickable)
    }

    @Test
    fun resetVisibilityAndTheChosenThemeApplyToRemoteViews() {
        val first = inflate(cached.copy(stale = false), configuration.copy(theme = ThemeMode.Light))
        val second = inflate(cached.copy(stale = false), configuration.copy(theme = ThemeMode.Dark, showResetTime = false))
        assertEquals(View.VISIBLE, first.findViewById<Chronometer>(R.id.widget_countdown).visibility)
        assertTrue(first.findViewById<Chronometer>(R.id.widget_countdown).isCountDown)
        assertEquals(View.GONE, second.findViewById<Chronometer>(R.id.widget_countdown).visibility)
        assertEquals(View.GONE, second.findViewById<TextView>(R.id.widget_reset).visibility)
        assertEquals(View.GONE, second.findViewById<TextView>(R.id.widget_updated).visibility)
        assertNotEquals(
            first.findViewById<TextView>(R.id.widget_title).currentTextColor,
            second.findViewById<TextView>(R.id.widget_title).currentTextColor,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            assertNotEquals(first.backgroundTintList?.defaultColor, second.backgroundTintList?.defaultColor)
        }
    }

    @Test
    fun expiredResetShowsDueWithoutStartingACountdown() {
        val view = inflate(cached.copy(stale = false, rows = listOf(monitor.copy(remainingMillis = 0))), configuration)
        assertEquals(View.GONE, view.findViewById<Chronometer>(R.id.widget_countdown).visibility)
        assertEquals(context.getString(R.string.monitors_reset_due), view.findViewById<TextView>(R.id.widget_reset).text)
    }

    @Test
    fun setupRevocationAndRemovedMonitorsHaveDistinctActions() {
        val setup = inflate(WidgetSnapshot.Setup, null)
        assertEquals(context.getString(R.string.widget_configure), setup.findViewById<TextView>(R.id.widget_action).text)
        val revoked = inflate(WidgetSnapshot.Revoked, configuration)
        assertEquals(context.getString(R.string.widget_pair_again), revoked.findViewById<TextView>(R.id.widget_action).text)
        val removed = inflate(cached.copy(rows = emptyList()), configuration)
        assertEquals(
            context.getString(R.string.snapshot_monitor_unavailable),
            removed.findViewById<TextView>(R.id.widget_title).text,
        )
    }

    private fun inflate(snapshot: WidgetSnapshot, configuration: WidgetConfiguration?): View {
        lateinit var result: View
        instrumentation.runOnMainSync {
            val views = singleMonitorViews(context, 512, WidgetRenderState(snapshot, configuration))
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
