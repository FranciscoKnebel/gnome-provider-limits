package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Build
import android.view.View
import android.widget.ListView
import android.widget.ViewFlipper
import android.view.ViewGroup
import android.widget.ProgressBar
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.MainActivity
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

class MonitorListWidgetTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val rows = (6 downTo 1).map { index ->
        WidgetMonitor(
            id = "monitor-$index",
            displayName = "Monitor $index",
            provider = Provider.Codex,
            status = MonitorStatus.Ok,
            severity = MonitorSeverity.Ok,
            fromCache = false,
            lastUpdated = 1_764_960_000_000,
            usedPercent = 42.5,
            remainingPercent = 57.5,
            resetAt = 1_764_960_030_000,
            remainingMillis = 30_000,
        )
    }
    private val snapshot = WidgetSnapshot.Monitors(rows, 1_764_960_000_000, 0, false, null)
    private val configuration = WidgetConfiguration("server", "device", rows.map { it.id })

    @Test
    fun existingWidgetHostsDropRowsAndOfferSetupAfterForget() {
        instrumentation.runOnMainSync {
            val state = WidgetRenderState(WidgetSnapshot.Setup, null)
            for (single in listOf(true, false)) {
                val host = AppWidgetHostView(context)
                val widget = if (single) SingleMonitorWidget::class.java else MonitorListWidget::class.java
                val info = AppWidgetManager.getInstance(context).installedProviders.first {
                    it.provider == ComponentName(context, widget)
                }
                host.setAppWidget(512, info)
                val configured = WidgetRenderState(snapshot.copy(rows = if (single) rows.take(1) else rows), configuration)
                fun render(model: WidgetRenderState) = if (single) singleMonitorViews(context, 512, model)
                    else monitorListViews(context, 512, model)
                host.updateAppWidget(render(configured))
                host.updateAppWidget(render(state))
                val configure = host.findViewById<TextView>(R.id.widget_action)
                assertEquals(context.getString(R.string.widget_configure), configure.text)
                assertTrue(host.findViewById<View>(android.R.id.background).hasOnClickListeners())
                host.updateAppWidget(render(configured))
                assertTrue(host.findViewById<View>(R.id.widget_updated) != null)
            }
        }
    }

    @Test
    fun legacyPagesExposeEveryRowAtMinimumHeightAndWrap() {
        assumeTrue(Build.VERSION.SDK_INT < Build.VERSION_CODES.S)
        instrumentation.runOnMainSync {
            val view = inflate()
            val pages = view.findViewById<ViewFlipper>(R.id.widget_list_legacy)
            assertTrue(view.findViewById<View>(R.id.widget_list_next).hasOnClickListeners())
            val density = context.resources.displayMetrics.density
            val width = (195 * density).toInt()
            val height = (110 * density).toInt()
            view.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
            view.layout(0, 0, width, height)
            assertTrue(pages.height >= (48 * density).toInt())
            assertEquals(6, pages.childCount)
            for (monitor in rows) {
                val row = pages.currentView
                assertEquals(monitor.displayName, row.findViewById<TextView>(R.id.widget_title).text.toString())
                assertTrue(row.findViewById<View>(R.id.widget_list_row).hasOnClickListeners())
                nextPageViews(context).reapply(context, view)
            }
            assertEquals(0, pages.displayedChild)
        }
    }

    @Test
    fun legacyRowClicksLaunchTheConfiguredMonitor() {
        assumeTrue(Build.VERSION.SDK_INT < Build.VERSION_CODES.S)
        val server = PairedServer("server", "http://127.0.0.1:47821", "device", "Desktop")
        lateinit var view: View
        instrumentation.runOnMainSync { view = inflate() }
        for (monitor in rows) {
            val launches = instrumentation.addMonitor(MainActivity::class.java.name, null, false)
            try {
                instrumentation.runOnMainSync {
                    val page = view.findViewById<ViewFlipper>(R.id.widget_list_legacy).currentView
                    assertTrue(page.findViewById<View>(R.id.widget_list_row).performClick())
                }
                val activity = checkNotNull(launches.waitForActivityWithTimeout(5_000))
                try {
                    val launch = checkNotNull(widgetLaunch(activity.intent))
                    assertEquals(512, launch.id)
                    assertEquals(monitor.id, configuration.configuredMonitorFor(server, WidgetKind.List, launch.monitorId))
                } finally {
                    instrumentation.runOnMainSync {
                        activity.finish()
                        nextPageViews(context).reapply(context, view)
                    }
                    instrumentation.waitForIdleSync()
                }
            } finally {
                instrumentation.removeMonitor(launches)
            }
        }
    }

    @Test
    fun mixedRowsShowIndependentTimesAndAnnounceExpiredReset() {
        instrumentation.runOnMainSync {
            val mixed = listOf(rows.first(), rows.last().copy(fromCache = true, remainingMillis = 0L))
            val view = inflate(snapshot.copy(rows = mixed))
            val list = view.findViewById<ListView>(R.id.widget_list_rows)
            fun row(index: Int): View = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                list.adapter.getView(index, null, list)
            } else {
                (view.findViewById<ViewFlipper>(R.id.widget_list_legacy).getChildAt(index) as ViewGroup).getChildAt(0)
            }
            val stale = context.getString(R.string.widget_cached_time, "").trim()
            assertTrue(!row(0).findViewById<TextView>(R.id.widget_row_updated).text.contains(stale))
            val cached = row(1)
            assertTrue(cached.findViewById<TextView>(R.id.widget_row_updated).text.contains(stale))
            val description = cached.findViewById<View>(R.id.widget_list_row).contentDescription
            assertTrue(description.contains(context.getString(R.string.widget_stale_at, "").trim()))
            assertTrue(description.contains(context.getString(R.string.monitors_reset_due)))
            assertTrue(!description.contains(context.getString(R.string.widget_reset_at, "").trim()))
        }
    }

    @Test
    fun offlineRowsWithoutReadingTimesIdentifyTheSnapshot() {
        instrumentation.runOnMainSync {
            val view = inflate(snapshot.copy(rows = rows.map { it.copy(lastUpdated = null) }), offline = true)
            val list = view.findViewById<ListView>(R.id.widget_list_rows)
            val row = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) list.adapter.getView(0, null, list)
                else view.findViewById<ViewFlipper>(R.id.widget_list_legacy).currentView
            val description = row.findViewById<View>(R.id.widget_list_row).contentDescription
            assertTrue(description.contains(context.getString(R.string.widget_no_reading)))
            assertTrue(description.contains(context.getString(R.string.monitors_snapshot_time, "").trim()))
            val caption = row.findViewById<TextView>(R.id.widget_row_updated).text
            assertTrue(caption.contains(context.getString(R.string.widget_stale_snapshot, "").trim()))
        }
    }

    @Test
    fun allSixRowsStayAvailableInConfiguredOrder() {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        instrumentation.runOnMainSync {
            val view = inflate()
            val list = view.findViewById<ListView>(R.id.widget_list_rows)
            assertEquals(6, list.adapter.count)
            for ((index, monitor) in rows.withIndex()) {
                val row = list.adapter.getView(index, null, list)
                assertEquals(monitor.displayName, row.findViewById<TextView>(R.id.widget_title).text.toString())
                assertEquals(425, row.findViewById<ProgressBar>(R.id.widget_progress).progress)
                val target = row.findViewById<View>(R.id.widget_list_row)
                val label = target.contentDescription
                val item = row.findViewById<View>(R.id.widget_list_item)
                assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO, item.importantForAccessibility)
                assertTrue(target.parent === item)
                assertTrue(target.hasOnClickListeners())
                assertTrue(label.contains(context.getString(R.string.monitors_health_healthy)))
                assertTrue(label.contains(context.getString(R.string.widget_reset_at, "").trim()))
            }
            assertTrue(view.findViewById<TextView>(R.id.widget_list_update).hasOnClickListeners())
        }
    }

    @Test
    fun removedRowsAreOmittedAndTheResetToggleHidesTheTime() {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        instrumentation.runOnMainSync {
            val actual = snapshot.copy(rows = rows.filterNot { it.id == "monitor-5" })
            val list = inflate(actual, configuration.copy(showResetTime = false)).findViewById<ListView>(R.id.widget_list_rows)
            assertEquals(5, list.adapter.count)
            val row = list.adapter.getView(1, null, list)
            assertEquals("Monitor 4", row.findViewById<TextView>(R.id.widget_title).text.toString())
            assertEquals(View.GONE, row.findViewById<TextView>(R.id.widget_reset).visibility)
        }
    }

    @Test
    fun updateAndFailureStatesKeepTheSavedSnapshotTimestamp() {
        instrumentation.runOnMainSync {
            val update = inflate(updating = true).findViewById<TextView>(R.id.widget_updated)
            assertTrue(update.text.contains(context.getString(R.string.widget_updating)))
            val offline = inflate(offline = true).findViewById<TextView>(R.id.widget_updated)
            assertTrue(offline.text.contains(context.getString(R.string.widget_offline)))
            assertTrue(offline.text.contains(context.getString(R.string.widget_stale_at, "").trim()))
            for ((problem, message) in mapOf(
                SnapshotProblem.AlreadyRefreshing to R.string.detail_already_refreshing,
                SnapshotProblem.RateLimited to R.string.snapshot_rate_limited,
            )) {
                val failure = inflate(snapshot.copy(stale = true, problem = problem))
                assertTrue(failure.findViewById<TextView>(R.id.widget_updated).text.contains(context.getString(message)))
            }
        }
    }

    @Test
    fun emptyRevokedAndOfflinePlaceholdersOfferAnAppAction() {
        instrumentation.runOnMainSync {
            assertPlaceholder(snapshot.copy(rows = emptyList()), R.string.monitors_empty, R.string.widget_open_app)
            assertPlaceholder(WidgetSnapshot.Revoked, R.string.widget_revoked, R.string.widget_pair_again)
            assertPlaceholder(
                WidgetSnapshot.Unavailable(SnapshotProblem.Unreachable),
                R.string.widget_offline, R.string.widget_open_app, offline = true,
            )
        }
    }

    private fun assertPlaceholder(model: WidgetSnapshot, title: Int, action: Int, offline: Boolean = false) {
        val view = inflate(model, offline = offline)
        assertEquals(context.getString(title), view.findViewById<TextView>(R.id.widget_title).text.toString())
        val appAction = view.findViewById<TextView>(R.id.widget_action)
        assertEquals(context.getString(action), appAction.text.toString())
        if (model is WidgetSnapshot.Revoked) {
            assertTrue(view.hasOnClickListeners())
        } else {
            assertTrue(appAction.hasOnClickListeners())
            assertTrue(view.findViewById<TextView>(R.id.widget_list_update).hasOnClickListeners())
        }
    }

    private fun inflate(
        model: WidgetSnapshot = snapshot,
        config: WidgetConfiguration = configuration,
        updating: Boolean = false,
        offline: Boolean = false,
    ): View = monitorListViews(context, 512, WidgetRenderState(model, config, updating, offline))
        .apply(context, AppWidgetHostView(context))
}
