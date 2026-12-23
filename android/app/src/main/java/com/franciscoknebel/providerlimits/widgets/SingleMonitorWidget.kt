package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import android.util.SizeF
import android.util.TypedValue
import android.widget.RemoteViews
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode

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

private fun monitorViews(
    context: Context,
    widgetId: Int,
    monitor: WidgetMonitor,
    snapshot: WidgetSnapshot.Monitors,
    palette: WidgetPalette,
    showReset: Boolean,
    offline: Boolean,
): RemoteViews {
    val text = WidgetReading(context, monitor, snapshot, showReset, offline)
    val action = openMonitorWidget(context, widgetId, detail = true)
    val compact = monitorLayout(context, palette, text, action, wide = false)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return compact
    val wide = monitorLayout(context, palette, text, action, wide = true)
    return RemoteViews(mapOf(SizeF(110f, 110f) to compact, SizeF(195f, 110f) to wide))
}

private fun monitorLayout(
    context: Context,
    palette: WidgetPalette,
    text: WidgetReading,
    action: PendingIntent,
    wide: Boolean,
): RemoteViews = RemoteViews(context.packageName, R.layout.widget_monitor).apply {
    palette.background(this)
    bindReading(text, palette)
    setTextViewTextSize(R.id.widget_percent, TypedValue.COMPLEX_UNIT_SP, if (wide) 21f else 16f)
    widgetLine(R.id.widget_remaining, text.secondaryPercentage.takeIf { wide }, palette.muted)
    widgetLine(R.id.widget_updated, text.compactUpdated, if (text.stale) palette.accent else palette.muted)
    setContentDescription(android.R.id.background, text.description)
    setOnClickPendingIntent(android.R.id.background, action)
}
