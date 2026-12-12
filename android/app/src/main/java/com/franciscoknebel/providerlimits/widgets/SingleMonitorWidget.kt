package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import android.text.format.DateUtils
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.StringRes
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.ui.message
import com.franciscoknebel.providerlimits.ui.monitorHealthLabel
import com.franciscoknebel.providerlimits.ui.monitorPercent
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import kotlin.math.roundToInt

internal class SingleMonitorWidget : SnapshotWidgetProvider() {
    override suspend fun render(context: Context, widgetId: Int, model: WidgetRenderState) {
        publishSingleMonitorWidget(context, widgetId, model)
    }
}

internal fun publishSingleMonitorWidget(context: Context, widgetId: Int, model: WidgetRenderState) {
    AppWidgetManager.getInstance(context).updateAppWidget(widgetId, singleMonitorViews(context, widgetId, model))
    if (!model.updating && (model.snapshot as? WidgetSnapshot.Monitors)?.rows?.size == 1) {
        WidgetTrial.Single.record()
    }
}

internal fun singleMonitorViews(context: Context, widgetId: Int, model: WidgetRenderState): RemoteViews {
    val palette = WidgetPalette(context, model.configuration?.theme ?: ThemeMode.System)
    return when (val snapshot = model.snapshot) {
        WidgetSnapshot.Setup -> widgetPlaceholder(
            context, palette, R.string.widget_monitor, R.string.widget_configure, configureMonitorWidget(context, widgetId),
        )
        WidgetSnapshot.Revoked -> widgetPlaceholder(
            context, palette, R.string.widget_revoked, R.string.widget_pair_again, repairMonitorWidget(context, widgetId),
        )
        is WidgetSnapshot.Unavailable -> widgetPlaceholder(
            context, palette, model.statusLabel(snapshot.problem) ?: R.string.widget_waiting, R.string.widget_open_app,
            openMonitorWidget(context, widgetId),
        )
        is WidgetSnapshot.Monitors -> {
            val monitor = snapshot.rows.singleOrNull()
            if (monitor == null) widgetPlaceholder(
                context, palette, R.string.snapshot_monitor_unavailable, R.string.widget_configure,
                configureMonitorWidget(context, widgetId),
            ) else monitorViews(context, widgetId, monitor, snapshot, palette, model.configuration?.showResetTime != false, model.offline)
        }
    }
}

@StringRes
internal fun WidgetRenderState.statusLabel(problem: SnapshotProblem?): Int? = when {
    offline -> R.string.widget_offline
    updating -> R.string.widget_updating
    else -> problem?.message()
}

internal fun widgetPlaceholder(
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
    offline: Boolean,
): RemoteViews {
    val text = SingleWidgetText(context, monitor, snapshot, showReset, offline)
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

    widgetLine(R.id.widget_percent, text.used, palette.text)
    setTextViewTextSize(R.id.widget_percent, TypedValue.COMPLEX_UNIT_SP, if (wide) 21f else 16f)
    widgetLine(R.id.widget_remaining, text.remaining.takeIf { wide }, palette.muted)
    val used = monitor.usedPercent
    setViewVisibility(R.id.widget_progress, if (used != null) View.VISIBLE else View.GONE)
    if (used != null) setProgressBar(R.id.widget_progress, 1_000, (used * 10).roundToInt(), false)

    widgetLine(R.id.widget_reset, text.resetDue ?: text.resetShort, palette.muted)
    widgetLine(R.id.widget_updated, text.compactUpdated, if (text.stale) palette.accent else palette.muted)
    setContentDescription(android.R.id.background, text.description)
    setOnClickPendingIntent(android.R.id.background, action)
}

internal fun RemoteViews.widgetLine(id: Int, label: String?, color: Int) {
    setViewVisibility(id, if (label == null) View.GONE else View.VISIBLE)
    setTextViewText(id, label.orEmpty())
    setTextColor(id, color)
}

private class SingleWidgetText(
    context: Context,
    monitor: WidgetMonitor,
    snapshot: WidgetSnapshot.Monitors,
    showReset: Boolean,
    offline: Boolean,
) {
    private val locale = context.resources.configuration.locales[0]
    val stale = snapshot.stale || monitor.fromCache || offline
    private val updatedAt = monitor.lastUpdated?.minus(snapshot.clockSkewMillis)

    val healthId = monitorHealthLabel(monitor.status, monitor.severity)
    val used = monitor.usedPercent?.let { context.getString(R.string.monitors_used_percent, monitorPercent(it, locale)) }
    val remaining = monitor.remainingPercent?.let {
        context.getString(R.string.widget_remaining_percent, monitorPercent(it, locale))
    }
    val resetDue = context.getString(R.string.monitors_reset_due).takeIf { showReset && monitor.remainingMillis == 0L }
    private val resetTimestamp = monitor.resetAt?.takeIf { showReset && resetDue == null }?.minus(snapshot.clockSkewMillis)
    val resetShort = resetTimestamp?.let { context.getString(R.string.widget_reset_at, resetTime(it)) }
    private val resetAt = resetTimestamp?.let {
        context.getString(R.string.widget_reset_at, monitorTime(it, locale))
    }
    private val updatedLabel = if (stale) R.string.widget_stale_at else R.string.monitors_updated
    private val updated = updatedAt?.let { context.getString(updatedLabel, monitorTime(it, locale)) }
        ?: missingReading(context, snapshot.fetchedAt, stale, spoken = true)
    val compactUpdated = updatedAt?.let { readingTime(context, it, stale) }
        ?: missingReading(context, snapshot.fetchedAt, stale)
    val description = listOfNotNull(
        monitor.displayName,
        context.getString(R.string.monitors_health, context.getString(healthId)),
        used, remaining, resetDue, resetAt, updated,
        if (offline) context.getString(R.string.widget_offline) else null,
    ).joinToString(", ")

    private fun resetTime(timestamp: Long): String =
        if (DateUtils.isToday(timestamp)) DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(Date(timestamp))
        else monitorTime(timestamp, locale)
}

internal fun readingTime(context: Context, timestamp: Long, stale: Boolean): String {
    val locale = context.resources.configuration.locales[0]
    val date = android.text.format.DateFormat.getBestDateTimePattern(locale, "Md")
    val pattern = if (DateUtils.isToday(timestamp)) "HH:mm" else "HH:mm $date"
    val time = SimpleDateFormat(pattern, locale).format(Date(timestamp))
    return if (stale) context.getString(R.string.widget_cached_time, time) else time
}

internal fun missingReading(context: Context, fetchedAt: Long, stale: Boolean, spoken: Boolean = false): String {
    val absent = context.getString(R.string.widget_no_reading)
    if (!stale) return absent
    val locale = context.resources.configuration.locales[0]
    if (!spoken) {
        val clock = SimpleDateFormat("HH:mm", locale).format(Date(fetchedAt))
        return context.getString(R.string.widget_stale_snapshot, clock)
    }
    val snapshot = context.getString(R.string.monitors_snapshot_time, monitorTime(fetchedAt, locale))
    return context.getString(R.string.widget_stale_at, "$absent, $snapshot")
}
