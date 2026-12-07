package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.franciscoknebel.providerlimits.MainActivity
import com.franciscoknebel.providerlimits.data.pairing.PairedServer

private const val OPEN_WIDGET_MONITOR = "com.franciscoknebel.providerlimits.OPEN_WIDGET_MONITOR"
private const val REPAIR_WIDGET = "com.franciscoknebel.providerlimits.REPAIR_WIDGET"

internal data class WidgetLaunch(val id: Int, val repair: Boolean = false)

internal fun widgetLaunch(intent: Intent?): WidgetLaunch? {
    if (intent == null) return null
    val repair = intent.action == REPAIR_WIDGET
    if (!repair && intent.action != OPEN_WIDGET_MONITOR) return null
    return intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        .takeIf { it > 0 }?.let { WidgetLaunch(it, repair) }
}

internal fun isSingleMonitorWidget(context: Context, id: Int): Boolean =
    id > 0 && AppWidgetManager.getInstance(context).getAppWidgetInfo(id)?.provider ==
        ComponentName(context, SingleMonitorWidget::class.java)

internal fun WidgetConfiguration?.configuredMonitorFor(server: PairedServer): String? =
    this?.takeIf { it.serverId == server.serverId && it.deviceId == server.deviceId }
        ?.monitorIds?.singleOrNull()?.takeIf { it.isNotBlank() }

internal fun configureMonitorWidget(context: Context, id: Int): PendingIntent = PendingIntent.getActivity(
    context,
    id,
    Intent(context, SingleWidgetSettingsActivity::class.java)
        .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
)

internal fun openMonitorWidget(context: Context, id: Int, detail: Boolean = false): PendingIntent =
    PendingIntent.getActivity(context, id, openProviderLimits(context).apply {
        if (detail) {
            action = OPEN_WIDGET_MONITOR
            putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        }
    }, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

internal fun repairMonitorWidget(context: Context, id: Int): PendingIntent = PendingIntent.getActivity(
    context,
    id,
    openProviderLimits(context).setAction(REPAIR_WIDGET).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
)

internal fun openProviderLimits(context: Context): Intent =
    Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
