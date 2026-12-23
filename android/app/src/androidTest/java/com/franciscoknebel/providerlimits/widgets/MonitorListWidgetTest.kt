package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.Rect
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.ViewFlipper
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.MainActivity
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.ui.message
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.util.Locale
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
    fun bothWidgetsDistinguishOfflineUpdatingAndWaitingWithoutAReading() {
        instrumentation.runOnMainSync {
            val empty = WidgetSnapshot.Unavailable(null)
            val states = listOf(
                WidgetRenderState(empty, configuration, updating = true, offline = true) to R.string.widget_offline,
                WidgetRenderState(empty, configuration, updating = true) to R.string.widget_updating,
                WidgetRenderState(empty, configuration) to R.string.widget_waiting,
            )
            for ((state, label) in states) {
                val single = singleMonitorViews(context, 512, state).apply(context, AppWidgetHostView(context))
                val list = monitorListViews(context, 513, state).apply(context, AppWidgetHostView(context))
                val expected = context.getString(label)
                assertEquals(expected, single.findViewById<TextView>(R.id.widget_title).text.toString())
                assertTrue(single.contentDescription.contains(expected))
                assertEquals(expected, list.findViewById<TextView>(R.id.widget_list_empty).text.toString())
            }
        }
    }

    private fun hostedList(): View {
        val host = AppWidgetHostView(context)
        return monitorListViews(context, 512, WidgetRenderState(snapshot, configuration))
            .apply(context, host).also { host.addView(it) }
    }

    private fun View.rowCount(): Int = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        findViewById<ListView>(R.id.widget_list_rows).count
    } else {
        findViewById<ViewFlipper>(R.id.widget_list_legacy).childCount
    }

    @Test
    fun reusedListDropsRowsWhenEmptyOrUnavailableAndRepopulatesOnRecovery() {
        instrumentation.runOnMainSync {
            val view = hostedList()
            val empty = snapshot.copy(rows = emptyList())
            val unavailable = WidgetSnapshot.Unavailable(null)
            for (state in listOf(empty, unavailable)) {
                assertEquals(6, view.rowCount())
                monitorListViews(context, 512, WidgetRenderState(state, configuration)).reapply(context, view)
                assertEquals(View.VISIBLE, view.findViewById<View>(R.id.widget_list_empty).visibility)
                assertEquals(View.VISIBLE, view.findViewById<View>(R.id.widget_action).visibility)
                assertEquals(View.GONE, view.findViewById<View>(R.id.widget_updated).visibility)
                assertEquals(0, view.rowCount())
                if (state == unavailable) {
                    assertTrue(view.findViewById<View>(R.id.widget_updated).contentDescription.isNullOrEmpty())
                    assertEquals(View.GONE, view.findViewById<View>(R.id.widget_empty_updated).visibility)
                }
                monitorListViews(context, 512, WidgetRenderState(snapshot, configuration)).reapply(context, view)
                assertEquals(View.GONE, view.findViewById<View>(R.id.widget_list_empty).visibility)
                assertEquals(View.GONE, view.findViewById<View>(R.id.widget_empty_updated).visibility)
                assertEquals(View.GONE, view.findViewById<View>(R.id.widget_action).visibility)
                assertEquals(View.VISIBLE, view.findViewById<View>(R.id.widget_updated).visibility)
                assertEquals(6, view.rowCount())
            }
        }
    }

    @Test
    fun legacyPagesReachEverySelectionAtMinimumSizeAndWrap() {
        assumeTrue(Build.VERSION.SDK_INT < Build.VERSION_CODES.S)
        for (size in 2..6) {
            val selected = rows.take(size)
            val config = configuration.copy(monitorIds = selected.map { it.id })
            lateinit var view: View
            instrumentation.runOnMainSync {
                view = inflate(snapshot.copy(rows = selected), config)
                layoutAtMinimumSize(view)
                val pages = view.findViewById<ViewFlipper>(R.id.widget_list_legacy)
                val next = view.findViewById<View>(R.id.widget_list_next)
                val target = (48 * context.resources.displayMetrics.density).toInt()
                assertTrue(pages.height >= target)
                assertEquals(size, pages.childCount)
                assertEquals(View.VISIBLE, next.visibility)
                assertTrue(next.width >= target && next.height >= target)
                assertTrue(next.hasOnClickListeners())
            }
            assertRowLaunches(view, selected, config)
            instrumentation.runOnMainSync {
                val pages = view.findViewById<ViewFlipper>(R.id.widget_list_legacy)
                assertEquals(0, pages.displayedChild)
            }
        }
    }

    @Test
    fun legacyNextAdvancesThroughTheWidgetService() {
        assumeTrue(Build.VERSION.SDK_INT < Build.VERSION_CODES.S)
        assumeTrue(InstrumentationRegistry.getArguments().getString("widgetHost") == "true")
        val manager = AppWidgetManager.getInstance(context)
        val provider = ComponentName(context, MonitorListWidget::class.java)
        lateinit var host: AppWidgetHost
        lateinit var view: AppWidgetHostView
        instrumentation.runOnMainSync { host = AppWidgetHost(context, 185) }
        val id = host.allocateAppWidgetId()
        try {
            check(manager.bindAppWidgetIdIfAllowed(id, provider)) { "Grant widget binding on a disposable emulator first" }
            instrumentation.runOnMainSync {
                host.startListening()
                view = host.createView(context, id, manager.getAppWidgetInfo(id))
                view.setPadding(0, 0, 0, 0)
            }
            awaitHost("initial setup") {
                view.findViewById<View>(R.id.widget_list_legacy) == null &&
                    view.findViewById<TextView>(R.id.widget_action)?.text == context.getString(R.string.widget_configure)
            }
            for (size in 2..6) {
                val selected = rows.take(size)
                val config = configuration.copy(monitorIds = selected.map { it.id })
                val model = WidgetRenderState(snapshot.copy(rows = selected), config)
                manager.updateAppWidget(id, monitorListViews(context, id, model, height = 110))
                for (step in 0..size) {
                    val index = step % size
                    awaitHost("page ${index + 1} of $size") {
                        val pages = view.findViewById<ViewFlipper>(R.id.widget_list_legacy)
                        pages?.childCount == size && pages.displayedChild == index
                    }
                    instrumentation.runOnMainSync {
                        layoutAtMinimumSize(view)
                        val page = view.findViewById<ViewFlipper>(R.id.widget_list_legacy).currentView
                        assertEquals(selected[index].displayName, page.findViewById<TextView>(R.id.widget_title).text.toString())
                        if (step < size) assertTrue(view.findViewById<View>(R.id.widget_list_next).performClick())
                    }
                }
            }
        } finally {
            host.stopListening()
            host.deleteHost()
        }
    }

    private fun awaitHost(expected: String, ready: () -> Boolean) {
        repeat(100) {
            var reached = false
            instrumentation.runOnMainSync { reached = ready() }
            if (reached) return
            Thread.sleep(50)
        }
        error("Widget host did not reach $expected")
    }

    private fun minimumList(locale: Locale, state: WidgetSnapshot, offline: Boolean = false): ViewGroup =
        minimumWidget(context, locale, 195) {
            monitorListViews(it, 512, WidgetRenderState(state, configuration, offline = offline))
        }

    private fun View.firstRow(): View {
        val row = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            findViewById<ListView>(R.id.widget_list_rows).getChildAt(0)
        } else {
            findViewById<ViewFlipper>(R.id.widget_list_legacy).currentView
        }
        return row.findViewById(R.id.widget_list_row)
    }

    @Test
    fun weeklyResetShowsTheClockAtMinimumSizeAndAnnouncesTheFullTime() {
        val reset = localEvening(7)
        val skew = 3_600_000L
        val weekly = snapshot.copy(clockSkewMillis = skew, rows = rows.map { it.copy(resetAt = reset + skew) })
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                assertWeeklyReset(minimumList(locale, weekly).firstRow(), reset, locale)
            }
        }
    }

    @Test
    fun yesterdaySnapshotClockFitsBesideTheListActionsAtMinimumSize() {
        val yesterday = localEvening(-1)
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                for (stale in listOf(true, false)) {
                    val view = minimumList(locale, snapshot.copy(fetchedAt = yesterday, stale = stale))
                    val clock = view.textBounds(R.id.widget_updated)
                    val timestamp = view.findViewById<TextView>(R.id.widget_updated)
                    assertClockAndDate(timestamp, yesterday, locale)
                    val warning = view.resources.getString(R.string.widget_cached_time, "").trim()
                    assertEquals(stale, timestamp.text.contains(warning))
                    val label = if (stale) R.string.widget_stale_at else R.string.monitors_snapshot_time
                    assertEquals(view.resources.getString(label, monitorTime(yesterday, locale)), timestamp.contentDescription)
                    val update = view.textBounds(R.id.widget_list_update, action = true)
                    assertTrue(!Rect.intersects(clock, update))
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                        val next = view.textBounds(R.id.widget_list_next, action = true)
                        assertTrue(!Rect.intersects(clock, next) && !Rect.intersects(next, update))
                    }
                }
            }
        }
    }

    @Test
    fun emptyListMessagesAndBothActionsFitAtMinimumSize() {
        val states = SnapshotProblem.entries.map { WidgetSnapshot.Unavailable(it) } + snapshot.copy(rows = emptyList())
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                for (state in states) {
                    val view = minimumList(locale, state)
                    val title = view.textBounds(R.id.widget_list_empty)
                    val open = view.textBounds(R.id.widget_action, action = true)
                    val update = view.textBounds(R.id.widget_list_update, action = true)
                    if (state is WidgetSnapshot.Monitors) {
                        val updated = view.textBounds(R.id.widget_empty_updated)
                        assertTrue(title.bottom <= updated.top && updated.bottom <= open.top)
                    }
                    assertTrue(title.bottom <= minOf(open.top, update.top))
                    assertTrue(!Rect.intersects(open, update))
                }
            }
        }
    }

    @Test
    fun rowClicksLaunchTheConfiguredMonitorAfterVisibilityChanges() {
        lateinit var view: View
        instrumentation.runOnMainSync { view = hostedList() }
        assertRowLaunches(view, rows)
        val visible = rows.drop(2)
        instrumentation.runOnMainSync {
            val model = WidgetRenderState(snapshot.copy(rows = visible), configuration)
            monitorListViews(context, 512, model).reapply(context, view)
        }
        assertRowLaunches(view, visible)
    }

    private fun visibleRow(view: View, index: Int): View {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            layoutAtMinimumSize(view)
            return view.findViewById<ViewFlipper>(R.id.widget_list_legacy).currentView
        }
        val list = view.findViewById<ListView>(R.id.widget_list_rows)
        val density = context.resources.displayMetrics.density
        val width = (175 * density).toInt()
        val height = (52 * density).toInt()
        list.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
        list.layout(0, 0, width, height)
        if (index == 0) {
            repeat(list.firstVisiblePosition + 1) { list.scrollListBy(-height) }
        } else {
            list.scrollListBy(list.getChildAt(0).bottom + list.dividerHeight)
        }
        return checkNotNull(list.getChildAt(index - list.firstVisiblePosition)) {
            "Missing row $index in ${list.firstVisiblePosition} to ${list.lastVisiblePosition} of ${list.count}"
        }
    }

    private fun assertRowLaunches(
        view: View,
        expected: List<WidgetMonitor>,
        config: WidgetConfiguration = configuration,
    ) {
        val server = PairedServer("server", "http://127.0.0.1:47821", "device", "Desktop")
        for ((index, monitor) in expected.withIndex()) {
            val launches = instrumentation.addMonitor(MainActivity::class.java.name, null, false)
            try {
                instrumentation.runOnMainSync {
                    val row = visibleRow(view, index)
                    val title = row.findViewById<TextView>(R.id.widget_title)
                    assertEquals(monitor.displayName, title.text.toString())
                    assertTrue(title.width > 0)
                    assertEquals(0, title.layout.getEllipsisCount(0))
                    assertTrue(row.findViewById<View>(R.id.widget_list_row).performClick())
                }
                val activity = checkNotNull(launches.waitForActivityWithTimeout(5_000))
                try {
                    val launch = checkNotNull(widgetLaunch(activity.intent))
                    assertEquals(512, launch.id)
                    assertEquals(monitor.id, config.configuredMonitorFor(server, WidgetKind.List, launch.monitorId))
                } finally {
                    instrumentation.runOnMainSync {
                        activity.finish()
                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                            pageViews(context, 512, (index + 1) % expected.size, expected.size).reapply(context, view)
                        }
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
        val pending = snapshot.copy(fetchedAt = localEvening(-1), rows = rows.map { it.copy(lastUpdated = null) })
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                val view = minimumList(locale, pending, offline = true)
                val row = view.firstRow()
                val description = row.contentDescription
                assertTrue(description.contains(view.resources.getString(R.string.widget_no_reading)))
                assertTrue(description.contains(view.resources.getString(R.string.monitors_snapshot_time, "").trim()))
                val caption = row.findViewById<TextView>(R.id.widget_row_updated)
                assertTextFits(caption)
                assertEquals(view.resources.getString(R.string.widget_stale_snapshot, "19:37"), caption.text)
                view.textBounds(R.id.widget_updated)
            }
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
        val yesterday = snapshot.copy(stale = true, fetchedAt = localEvening(-1))
        val captions = mapOf(
            SnapshotProblem.Unreachable to R.string.widget_status_unreachable,
            SnapshotProblem.TimedOut to R.string.widget_status_unreachable,
            SnapshotProblem.IncompatibleVersion to R.string.widget_status_incompatible,
            SnapshotProblem.CredentialsUnavailable to R.string.widget_status_storage,
            SnapshotProblem.RateLimited to R.string.widget_status_rate_limited,
            SnapshotProblem.AlreadyRefreshing to R.string.widget_status_busy,
            SnapshotProblem.SnapshotTooLarge to R.string.widget_status_too_large,
            SnapshotProblem.NotFound to R.string.widget_status_not_found,
            SnapshotProblem.InvalidResponse to R.string.widget_status_invalid,
            SnapshotProblem.ServerError to R.string.widget_status_server_error,
        )
        assertEquals(SnapshotProblem.entries.toSet(), captions.keys)
        instrumentation.runOnMainSync {
            for (locale in widgetLocales) {
                for (saved in listOf(yesterday, yesterday.copy(rows = emptyList()))) {
                    for ((problem, caption) in captions) {
                        assertStatusFits(locale, saved.copy(problem = problem), caption, problem.message())
                    }
                    val retry = saved.copy(problem = SnapshotProblem.Unreachable)
                    assertStatusFits(locale, retry, R.string.widget_status_updating, R.string.widget_updating, updating = true)
                    assertStatusFits(locale, retry, R.string.widget_offline, R.string.widget_offline, updating = true, offline = true)
                }
            }
        }
    }

    private fun assertStatusFits(
        locale: Locale,
        saved: WidgetSnapshot.Monitors,
        caption: Int,
        message: Int,
        updating: Boolean = false,
        offline: Boolean = false,
    ) {
        val state = WidgetRenderState(saved, configuration, updating, offline)
        val view = minimumWidget(context, locale, 195) { monitorListViews(it, 512, state) }
        val id = if (saved.rows.isEmpty()) R.id.widget_empty_updated else R.id.widget_updated
        val label = view.findViewById<TextView>(id)
        assertClockAndDate(label, saved.fetchedAt, locale)
        assertEquals(view.resources.getString(caption), label.text.toString().substringAfter('\n', ""))
        val time = view.resources.getString(R.string.widget_stale_at, monitorTime(saved.fetchedAt, locale))
        assertEquals("$time, ${view.resources.getString(message)}", label.contentDescription)
        view.textBounds(R.id.widget_list_update, action = true)
        if (saved.rows.isNotEmpty() && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            view.textBounds(R.id.widget_list_next, action = true)
        }
    }

    @Test
    fun emptyRevokedAndOfflinePlaceholdersOfferAnAppAction() {
        instrumentation.runOnMainSync {
            assertPlaceholder(snapshot.copy(rows = emptyList()), R.string.monitors_empty, R.string.widget_open_app)
            assertPlaceholder(
                WidgetSnapshot.Unavailable(SnapshotProblem.SnapshotTooLarge),
                R.string.snapshot_too_large, R.string.widget_open_app,
            )
            assertPlaceholder(WidgetSnapshot.Revoked, R.string.widget_revoked, R.string.widget_pair_again)
            assertPlaceholder(
                WidgetSnapshot.Unavailable(SnapshotProblem.Unreachable),
                R.string.widget_offline, R.string.widget_open_app, offline = true,
            )
        }
    }

    private fun assertPlaceholder(model: WidgetSnapshot, title: Int, action: Int, offline: Boolean = false) {
        val view = inflate(model, offline = offline)
        val label = if (model is WidgetSnapshot.Revoked) R.id.widget_title else R.id.widget_list_empty
        assertEquals(context.getString(title), view.findViewById<TextView>(label).text.toString())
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
