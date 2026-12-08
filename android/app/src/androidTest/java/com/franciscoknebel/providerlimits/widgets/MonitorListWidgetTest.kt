package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetHostView
import android.os.Build
import android.view.View
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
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
