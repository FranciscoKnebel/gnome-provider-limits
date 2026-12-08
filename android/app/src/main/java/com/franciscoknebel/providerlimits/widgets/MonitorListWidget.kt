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
import com.franciscoknebel.providerlimits.ui.message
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
            context, palette, when {
                model.offline -> R.string.widget_offline
                model.updating -> R.string.widget_updating
                else -> snapshot.problem?.message() ?: R.string.widget_waiting
            }, widgetId, model.configuration != null,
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
    if (canUpdate) showUpdate(context, widgetId, palette)
    else setViewVisibility(R.id.widget_list_update, View.GONE)
}

private fun RemoteViews.setListMessage(context: Context, widgetId: Int, title: Int, palette: WidgetPalette) {
    setViewVisibility(R.id.widget_list_rows, View.GONE)
    setViewVisibility(R.id.widget_list_legacy, View.GONE)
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
        showRows(context, widgetId, rows, height) { monitor ->
            listRow(context, snapshot.clockSkewMillis, monitor, model.configuration?.showResetTime != false, palette)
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
    renderRow: (WidgetMonitor) -> RemoteViews,
) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setViewVisibility(R.id.widget_list_rows, View.VISIBLE)
        attachCollection(context, widgetId, rows, renderRow)
    } else {
        val count = ((height - 34) / 36).coerceIn(WidgetKind.List.selectionSize)
        removeAllViews(R.id.widget_list_legacy)
        for (monitor in rows.take(count)) {
            addView(R.id.widget_list_legacy, renderRow(monitor).apply {
                setOnClickPendingIntent(R.id.widget_list_row, openListRow(context, widgetId, monitor.id))
            })
        }
        setViewVisibility(R.id.widget_list_rows, View.GONE)
        setViewVisibility(R.id.widget_list_legacy, View.VISIBLE)
    }
}

private fun RemoteViews.showFooter(
    context: Context,
    snapshot: WidgetSnapshot.Monitors,
    model: WidgetRenderState,
    palette: WidgetPalette,
) {
    val stale = snapshot.stale || model.offline
    val timestamp = shortWidgetTime(context, snapshot.fetchedAt)
    val freshness = context.getString(if (stale) R.string.widget_stale_at else R.string.monitors_updated, timestamp)
    val status = when {
        model.offline -> R.string.widget_offline
        model.updating -> R.string.widget_updating
        else -> snapshot.problem?.message()
    }?.let(context::getString)
    widgetLine(R.id.widget_updated, listOfNotNull(freshness, status).joinToString("\n"), palette.muted)
    setContentDescription(
        R.id.widget_updated,
        listOfNotNull(
            context.getString(
                if (stale) R.string.widget_stale_at else R.string.monitors_updated,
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
    clockSkewMillis: Long,
    monitor: WidgetMonitor,
    showReset: Boolean,
    palette: WidgetPalette,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor_list_row).apply {
    val locale = context.resources.configuration.locales[0]
    val health = monitorHealthLabel(monitor.status, monitor.severity)
    val used = monitor.usedPercent
    val percentage = used?.let { context.getString(R.string.monitors_used_percent, monitorPercent(it, locale)) }
        ?: monitor.remainingPercent?.let { context.getString(R.string.widget_remaining_percent, monitorPercent(it, locale)) }
    val resetAt = monitor.resetAt?.takeIf { showReset }?.minus(clockSkewMillis)
    val resetDue = context.getString(R.string.monitors_reset_due).takeIf { showReset && monitor.remainingMillis == 0L }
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
            context.getString(R.string.monitors_cached).takeIf { monitor.fromCache },
        ).joinToString(", "),
    )
}

private fun shortWidgetTime(context: Context, timestamp: Long): String {
    val locale = context.resources.configuration.locales[0]
    return if (DateUtils.isToday(timestamp)) DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(Date(timestamp))
        else monitorTime(timestamp, locale)
}
