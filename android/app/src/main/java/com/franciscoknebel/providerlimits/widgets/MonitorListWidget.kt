package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.ui.monitorHealthLabel
import com.franciscoknebel.providerlimits.ui.monitorPercent
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.DateFormat
import java.util.Date
import kotlin.math.roundToInt

internal class MonitorListWidget : SnapshotWidgetProvider() {
    override suspend fun render(context: Context, widgetId: Int, model: WidgetRenderState) {
        publishMonitorListWidget(context, widgetId, model)
    }
}

internal fun publishMonitorListWidget(context: Context, widgetId: Int, model: WidgetRenderState) {
    val manager = AppWidgetManager.getInstance(context)
    val height = manager.getAppWidgetOptions(widgetId).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
    manager.updateAppWidget(widgetId, monitorListViews(context, widgetId, model, height))
    if (!model.updating && (model.snapshot as? WidgetSnapshot.Monitors)?.rows?.isNotEmpty() == true) {
        WidgetTrial.ListRows.record()
    }
}

internal fun monitorListViews(
    context: Context,
    widgetId: Int,
    model: WidgetRenderState,
    height: Int = 110,
): RemoteViews {
    val palette = WidgetPalette(context, model.configuration?.theme ?: ThemeMode.System)
    return when (val snapshot = model.snapshot) {
        WidgetSnapshot.Setup -> widgetPlaceholder(
            context, palette, R.string.widget_list, R.string.widget_configure, configureMonitorWidget(context, widgetId),
        )
        WidgetSnapshot.Revoked -> widgetPlaceholder(
            context, palette, R.string.widget_revoked, R.string.widget_pair_again, repairMonitorWidget(context, widgetId),
        )
        is WidgetSnapshot.Unavailable -> listUnavailable(
            context, palette, model.statusLabel(snapshot.problem) ?: R.string.widget_waiting,
            widgetId, model.configuration != null,
        )
        is WidgetSnapshot.Monitors -> listViews(context, widgetId, snapshot, model, palette, height)
    }
}

private fun listUnavailable(
    context: Context,
    palette: WidgetPalette,
    title: Int,
    widgetId: Int,
    canUpdate: Boolean,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor_list).apply {
    palette.background(this)
    setListMessage(context, widgetId, title, palette)
    widgetLine(R.id.widget_updated, null, palette.muted)
    setContentDescription(R.id.widget_updated, null)
    if (canUpdate) showUpdate(context, widgetId, palette)
    else setViewVisibility(R.id.widget_list_update, View.GONE)
}

private fun RemoteViews.setListMessage(context: Context, widgetId: Int, title: Int, palette: WidgetPalette) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setRemoteAdapter(R.id.widget_list_rows, RemoteViews.RemoteCollectionItems.Builder().setViewTypeCount(1).build())
    } else {
        removeAllViews(R.id.widget_list_legacy)
    }
    setViewVisibility(R.id.widget_list_rows, View.GONE)
    setViewVisibility(R.id.widget_list_legacy, View.GONE)
    setViewVisibility(R.id.widget_list_next, View.GONE)
    setViewVisibility(R.id.widget_list_empty, View.VISIBLE)
    widgetLine(R.id.widget_title, context.getString(title), palette.text)
    widgetLine(R.id.widget_action, context.getString(R.string.widget_open_app), palette.accent)
    setOnClickPendingIntent(R.id.widget_action, openMonitorWidget(context, widgetId))
}

private fun listViews(
    context: Context,
    widgetId: Int,
    snapshot: WidgetSnapshot.Monitors,
    model: WidgetRenderState,
    palette: WidgetPalette,
    height: Int,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor_list).apply {
    palette.background(this)
    val rows = snapshot.rows.take(WidgetKind.List.selectionSize.last)
    if (rows.isEmpty()) {
        setListMessage(context, widgetId, R.string.monitors_empty, palette)
    } else {
        setViewVisibility(R.id.widget_list_empty, View.GONE)
        showRows(context, widgetId, rows, height, palette) { monitor ->
            listRow(context, snapshot, monitor, model.configuration?.showResetTime != false,
                snapshot.stale || model.offline, palette)
        }
    }
    showFooter(context, snapshot, model, palette)
    showUpdate(context, widgetId, palette)
}

private fun RemoteViews.showRows(
    context: Context,
    widgetId: Int,
    rows: List<WidgetMonitor>,
    height: Int,
    palette: WidgetPalette,
    renderRow: (WidgetMonitor) -> RemoteViews,
) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setViewVisibility(R.id.widget_list_rows, View.VISIBLE)
        attachCollection(context, widgetId, rows, renderRow)
    } else {
        val rowHeight = maxOf(48, (40 * context.resources.configuration.fontScale).roundToInt())
        val count = ((height - 54) / rowHeight).coerceIn(1, WidgetKind.List.selectionSize.last)
        removeAllViews(R.id.widget_list_legacy)
        val pages = rows.chunked(count)
        for (page in pages) {
            val container = RemoteViews(context.packageName, R.layout.widget_monitor_page)
            for (monitor in page) {
                container.addView(R.id.widget_page_rows, renderRow(monitor).apply {
                    setOnClickPendingIntent(R.id.widget_list_row, openListRow(context, widgetId, monitor.id))
                })
            }
            addView(R.id.widget_list_legacy, container)
        }
        val next = context.getString(R.string.widget_list_next).takeIf { pages.size > 1 }
        widgetLine(R.id.widget_list_next, next, palette.accent)
        showPage(context, widgetId, 0, pages.size)
        setViewVisibility(R.id.widget_list_rows, View.GONE)
        setViewVisibility(R.id.widget_list_legacy, View.VISIBLE)
    }
}

// The widget service merges partial updates into the full view. A relative showNext can be lost.
private fun RemoteViews.showPage(context: Context, widgetId: Int, page: Int, count: Int) {
    setDisplayedChild(R.id.widget_list_legacy, page)
    val next = if (count > 1) nextWidgetPage(context, widgetId, (page + 1) % count, count) else null
    setOnClickPendingIntent(R.id.widget_list_next, next)
}

internal fun pageViews(context: Context, widgetId: Int, page: Int, count: Int): RemoteViews =
    RemoteViews(context.packageName, R.layout.widget_monitor_list).apply {
        showPage(context, widgetId, page, count)
    }

private fun RemoteViews.showFooter(
    context: Context,
    snapshot: WidgetSnapshot.Monitors,
    model: WidgetRenderState,
    palette: WidgetPalette,
) {
    val stale = snapshot.stale || model.offline
    val timestamp = shortWidgetTime(context, snapshot.fetchedAt)
    val freshness = context.getString(if (stale) R.string.widget_stale_at else R.string.monitors_snapshot_time, timestamp)
    val status = model.statusLabel(snapshot.problem)?.let(context::getString)
    widgetLine(R.id.widget_updated, listOfNotNull(freshness, status).joinToString("\n"), palette.muted)
    setContentDescription(
        R.id.widget_updated,
        listOfNotNull(
            context.getString(
                if (stale) R.string.widget_stale_at else R.string.monitors_snapshot_time,
                monitorTime(snapshot.fetchedAt, context.resources.configuration.locales[0]),
            ),
            status,
        ).joinToString(", "),
    )
}

private fun RemoteViews.showUpdate(context: Context, widgetId: Int, palette: WidgetPalette) {
    widgetLine(R.id.widget_list_update, context.getString(R.string.widget_update), palette.accent)
    setOnClickPendingIntent(R.id.widget_list_update, refreshListWidget(context, widgetId))
}

@RequiresApi(Build.VERSION_CODES.S)
private fun RemoteViews.attachCollection(
    context: Context,
    widgetId: Int,
    rows: List<WidgetMonitor>,
    renderRow: (WidgetMonitor) -> RemoteViews,
) {
    val items = RemoteViews.RemoteCollectionItems.Builder()
    rows.forEachIndexed { index, monitor ->
        items.addItem(index.toLong(), renderRow(monitor).apply {
            setOnClickFillInIntent(R.id.widget_list_row, listRowIntent(monitor.id))
        })
    }
    setRemoteAdapter(R.id.widget_list_rows, items.build())
    setPendingIntentTemplate(R.id.widget_list_rows, openListRow(context, widgetId))
}

private fun listRow(
    context: Context,
    snapshot: WidgetSnapshot.Monitors,
    monitor: WidgetMonitor,
    showReset: Boolean,
    stale: Boolean,
    palette: WidgetPalette,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor_list_row).apply {
    val locale = context.resources.configuration.locales[0]
    val clockSkewMillis = snapshot.clockSkewMillis
    val health = monitorHealthLabel(monitor.status, monitor.severity)
    val used = monitor.usedPercent
    val percentage = used?.let { context.getString(R.string.monitors_used_percent, monitorPercent(it, locale)) }
        ?: monitor.remainingPercent?.let { context.getString(R.string.widget_remaining_percent, monitorPercent(it, locale)) }
    val resetAt = monitor.resetAt?.takeIf { showReset && monitor.remainingMillis != 0L }?.minus(clockSkewMillis)
    val resetDue = context.getString(R.string.monitors_reset_due).takeIf { showReset && monitor.remainingMillis == 0L }
    val updated = monitor.lastUpdated?.minus(clockSkewMillis)
    val cached = stale || monitor.fromCache
    val freshness = updated?.let { readingTime(context, it, cached) } ?: missingReading(context, snapshot.fetchedAt, cached)
    widgetLine(R.id.widget_row_updated, freshness, if (cached) palette.accent else palette.muted)
    widgetLine(R.id.widget_title, monitor.displayName, palette.text)
    widgetLine(R.id.widget_percent, percentage, palette.text)
    widgetLine(
        R.id.widget_reset,
        resetAt?.let { context.getString(R.string.widget_reset_at, shortWidgetTime(context, it)) } ?: resetDue,
        palette.muted,
    )
    setInt(R.id.widget_health, "setColorFilter", palette.health(health))
    palette.progress(this)
    val progress = used ?: monitor.remainingPercent?.let { 100.0 - it }
    setViewVisibility(R.id.widget_progress, if (progress == null) View.GONE else View.VISIBLE)
    if (progress != null) setProgressBar(R.id.widget_progress, 1_000, (progress * 10).roundToInt(), false)
    setContentDescription(
        R.id.widget_list_row,
        listOfNotNull(
            monitor.displayName, context.getString(R.string.monitors_health, context.getString(health)), percentage,
            resetAt?.let { context.getString(R.string.widget_reset_at, monitorTime(it, locale)) }, resetDue,
            updated?.let {
                context.getString(if (cached) R.string.widget_stale_at else R.string.monitors_updated, monitorTime(it, locale))
            } ?: missingReading(context, snapshot.fetchedAt, cached, spoken = true),
        ).joinToString(", "),
    )
}

private fun shortWidgetTime(context: Context, timestamp: Long): String {
    val locale = context.resources.configuration.locales[0]
    return if (DateUtils.isToday(timestamp)) DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(Date(timestamp))
        else monitorTime(timestamp, locale)
}
