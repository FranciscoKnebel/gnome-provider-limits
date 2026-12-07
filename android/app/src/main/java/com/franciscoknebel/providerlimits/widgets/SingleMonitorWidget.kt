package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.text.format.DateUtils
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.ui.message
import com.franciscoknebel.providerlimits.ui.monitorHealthLabel
import com.franciscoknebel.providerlimits.ui.monitorPercent
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.DateFormat
import java.util.Date
import kotlin.math.roundToInt

internal class SingleMonitorWidget : SnapshotWidgetProvider() {
    override suspend fun render(context: Context, widgetId: Int, model: WidgetRenderState) {
        publishSingleMonitorWidget(context, widgetId, model)
    }
}

internal fun publishSingleMonitorWidget(context: Context, widgetId: Int, model: WidgetRenderState) {
    AppWidgetManager.getInstance(context).updateAppWidget(widgetId, singleMonitorViews(context, widgetId, model))
}

internal fun singleMonitorViews(context: Context, widgetId: Int, model: WidgetRenderState): RemoteViews {
    val palette = WidgetPalette(context, model.configuration?.theme ?: ThemeMode.System)
    return when (val snapshot = model.snapshot) {
        WidgetSnapshot.Setup -> placeholder(
            context, palette, R.string.widget_monitor, R.string.widget_configure, configureMonitorWidget(context, widgetId),
        )
        WidgetSnapshot.Revoked -> placeholder(
            context, palette, R.string.widget_revoked, R.string.widget_pair_again, repairMonitorWidget(context, widgetId),
        )
        is WidgetSnapshot.Unavailable -> placeholder(
            context, palette, snapshot.problem?.message() ?: R.string.widget_waiting, R.string.widget_open_app,
            openMonitorWidget(context, widgetId),
        )
        is WidgetSnapshot.Monitors -> {
            val monitor = snapshot.rows.singleOrNull()
            if (monitor == null) placeholder(
                context, palette, R.string.snapshot_monitor_unavailable, R.string.widget_configure,
                configureMonitorWidget(context, widgetId),
            ) else monitorViews(context, widgetId, monitor, snapshot, palette, model.configuration?.showResetTime != false)
        }
    }
}

private fun placeholder(
    context: Context,
    palette: WidgetPalette,
    title: Int,
    label: Int,
    action: PendingIntent,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor_placeholder).apply {
    palette.background(this)
    val titleText = context.getString(title)
    val actionText = context.getString(label)
    setTextViewText(R.id.widget_title, titleText)
    setTextColor(R.id.widget_title, palette.text)
    setTextViewText(R.id.widget_action, actionText)
    setTextColor(R.id.widget_action, palette.accent)
    setContentDescription(android.R.id.background, listOf(titleText, actionText).joinToString(", "))
    setOnClickPendingIntent(android.R.id.background, action)
}

private fun monitorViews(
    context: Context,
    widgetId: Int,
    monitor: WidgetMonitor,
    snapshot: WidgetSnapshot.Monitors,
    palette: WidgetPalette,
    showReset: Boolean,
): RemoteViews {
    val text = SingleWidgetText(context, monitor, snapshot, showReset)
    val action = openMonitorWidget(context, widgetId, detail = true)
    val compact = monitorLayout(context, monitor, palette, text, action, wide = false)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return compact
    val wide = monitorLayout(context, monitor, palette, text, action, wide = true)
    return RemoteViews(mapOf(SizeF(110f, 110f) to compact, SizeF(195f, 110f) to wide))
}

private fun monitorLayout(
    context: Context,
    monitor: WidgetMonitor,
    palette: WidgetPalette,
    text: SingleWidgetText,
    action: PendingIntent,
    wide: Boolean,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor).apply {
    palette.background(this)
    palette.progress(this)
    setTextViewText(R.id.widget_title, monitor.displayName)
    setTextColor(R.id.widget_title, palette.text)
    setInt(R.id.widget_health, "setColorFilter", palette.health(text.healthId))

    line(R.id.widget_percent, text.used, palette.text)
    setTextViewTextSize(R.id.widget_percent, TypedValue.COMPLEX_UNIT_SP, if (wide) 21f else 16f)
    line(R.id.widget_remaining, text.remaining.takeIf { wide }, palette.muted)
    val used = monitor.usedPercent
    setViewVisibility(R.id.widget_progress, if (used != null) View.VISIBLE else View.GONE)
    if (used != null) setProgressBar(R.id.widget_progress, 1_000, (used * 10).roundToInt(), false)

    val remainingMillis = text.countdownMillis
    val ticking = remainingMillis != null && remainingMillis > 0
    val elapsed = SystemClock.elapsedRealtime()
    setViewVisibility(R.id.widget_countdown, if (ticking) View.VISIBLE else View.GONE)
    setTextColor(R.id.widget_countdown, palette.muted)
    setChronometerCountDown(R.id.widget_countdown, true)
    val base = elapsed + (remainingMillis ?: 0L).coerceIn(0L, Long.MAX_VALUE - elapsed)
    setChronometer(R.id.widget_countdown, base, context.getString(R.string.widget_reset_timer), ticking)

    val reset = if (wide) listOfNotNull(text.resetDue, text.resetShort).joinToString(" · ").ifEmpty { null }
        else text.resetDue
    val footer = if (wide) text.updated else text.staleCompact ?: text.resetShort
    line(R.id.widget_reset, reset, palette.muted)
    setViewVisibility(R.id.widget_reset_row, if (ticking || reset != null) View.VISIBLE else View.GONE)
    line(R.id.widget_updated, footer, if (text.staleCompact != null) palette.accent else palette.muted)
    setContentDescription(android.R.id.background, text.description)
    setOnClickPendingIntent(android.R.id.background, action)
}

private fun RemoteViews.line(id: Int, label: String?, color: Int) {
    setViewVisibility(id, if (label == null) View.GONE else View.VISIBLE)
    setTextViewText(id, label.orEmpty())
    setTextColor(id, color)
}

private class SingleWidgetText(
    context: Context,
    monitor: WidgetMonitor,
    snapshot: WidgetSnapshot.Monitors,
    showReset: Boolean,
) {
    private val locale = context.resources.configuration.locales[0]
    private val stale = snapshot.stale || monitor.fromCache
    private val updatedAt = monitor.lastUpdated ?: snapshot.fetchedAt

    val healthId = monitorHealthLabel(monitor.status, monitor.severity)
    val used = monitor.usedPercent?.let { context.getString(R.string.monitors_used_percent, monitorPercent(it, locale)) }
    val remaining = monitor.remainingPercent?.let {
        context.getString(R.string.widget_remaining_percent, monitorPercent(it, locale))
    }
    val countdownMillis = monitor.remainingMillis?.takeIf { showReset }
    val resetDue = context.getString(R.string.monitors_reset_due).takeIf { countdownMillis == 0L }
    private val resetTimestamp = monitor.resetAt?.takeIf { showReset }?.minus(snapshot.clockSkewMillis)
    val resetShort = resetTimestamp?.let { context.getString(R.string.widget_reset_at, resetTime(it)) }
    private val resetAt = resetTimestamp?.let {
        context.getString(R.string.widget_reset_at, monitorTime(it, locale))
    }
    val updated = context.getString(
        if (stale) R.string.widget_stale_at else R.string.monitors_updated, monitorTime(updatedAt, locale),
    )
    val staleCompact = if (stale) context.getString(R.string.widget_stale_at, shortTime(updatedAt)) else null
    val description = listOfNotNull(
        monitor.displayName,
        context.getString(R.string.monitors_health, context.getString(healthId)),
        used, remaining, resetDue, resetAt, updated,
    ).joinToString(", ")

    private fun resetTime(timestamp: Long): String =
        if (DateUtils.isToday(timestamp)) shortTime(timestamp) else monitorTime(timestamp, locale)

    private fun shortTime(timestamp: Long): String {
        val formatter = if (DateUtils.isToday(timestamp)) DateFormat.getTimeInstance(DateFormat.SHORT, locale)
            else DateFormat.getDateInstance(DateFormat.SHORT, locale)
        return formatter.format(Date(timestamp))
    }
}
