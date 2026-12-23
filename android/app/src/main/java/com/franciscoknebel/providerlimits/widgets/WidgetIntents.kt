package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.franciscoknebel.providerlimits.MainActivity
import com.franciscoknebel.providerlimits.data.pairing.PairedServer

private const val OPEN_WIDGET_MONITOR = "com.franciscoknebel.providerlimits.OPEN_WIDGET_MONITOR"
private const val OPEN_WIDGET_ROW = "com.franciscoknebel.providerlimits.OPEN_WIDGET_ROW"
private const val REPAIR_WIDGET = "com.franciscoknebel.providerlimits.REPAIR_WIDGET"
internal const val NEXT_WIDGET_PAGE = "com.franciscoknebel.providerlimits.NEXT_WIDGET_PAGE"
internal const val WIDGET_PAGE = "com.franciscoknebel.providerlimits.WIDGET_PAGE"
internal const val WIDGET_PAGE_COUNT = "com.franciscoknebel.providerlimits.WIDGET_PAGE_COUNT"
internal const val REFRESH_LIST_WIDGET = "com.franciscoknebel.providerlimits.REFRESH_LIST_WIDGET"
private const val MONITOR_ID = "com.franciscoknebel.providerlimits.WIDGET_MONITOR_ID"

internal enum class WidgetKind(val selectionSize: IntRange) {
    Single(1..1),
    List(2..6),
}

internal data class WidgetLaunch(val id: Int, val repair: Boolean = false, val monitorId: String? = null)

internal fun widgetLaunch(intent: Intent?): WidgetLaunch? {
    if (intent == null) return null
    val repair = intent.action == REPAIR_WIDGET
    val monitor = when (intent.action) {
        OPEN_WIDGET_ROW -> intent.getStringExtra(MONITOR_ID)?.takeIf { it.isNotBlank() } ?: return null
        OPEN_WIDGET_MONITOR, REPAIR_WIDGET -> null
        else -> return null
    }
    return intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        .takeIf { it > 0 }?.let { WidgetLaunch(it, repair, monitor) }
}

internal fun widgetKind(context: Context, id: Int): WidgetKind? {
    if (id <= 0) return null
    return when (AppWidgetManager.getInstance(context).getAppWidgetInfo(id)?.provider) {
        ComponentName(context, SingleMonitorWidget::class.java) -> WidgetKind.Single
        ComponentName(context, MonitorListWidget::class.java) -> WidgetKind.List
        else -> null
    }
}

internal fun WidgetConfiguration.matches(server: PairedServer): Boolean =
    serverId == server.serverId && deviceId == server.deviceId

internal fun WidgetConfiguration?.configuredMonitorFor(
    server: PairedServer,
    kind: WidgetKind = WidgetKind.Single,
    monitorId: String? = null,
): String? {
    val ids = this?.takeIf { it.matches(server) }?.monitorIds ?: return null
    return when (kind) {
        WidgetKind.Single -> ids.singleOrNull()?.takeIf { monitorId == null && it.isNotBlank() }
        WidgetKind.List -> monitorId?.takeIf { it.isNotBlank() && it in ids }
    }
}

internal fun configureMonitorWidget(context: Context, id: Int): PendingIntent = PendingIntent.getActivity(
    context,
    id,
    Intent(context, WidgetSettingsActivity::class.java)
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

internal fun listRowIntent(monitorId: String): Intent = Intent().putExtra(MONITOR_ID, monitorId)

internal fun nextWidgetPage(context: Context, id: Int, page: Int, count: Int): PendingIntent =
    PendingIntent.getBroadcast(
        context, id, Intent(context, MonitorListWidget::class.java).setAction(NEXT_WIDGET_PAGE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .putExtra(WIDGET_PAGE, page)
            .putExtra(WIDGET_PAGE_COUNT, count),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

internal fun openListRow(context: Context, id: Int, monitorId: String? = null): PendingIntent {
    val intent = openProviderLimits(context).setAction(OPEN_WIDGET_ROW).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
    val flags = if (monitorId == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE
        else PendingIntent.FLAG_IMMUTABLE
    if (monitorId != null) {
        intent.setData(Uri.Builder().scheme("provider-limits-widget").appendPath(monitorId).build())
        intent.putExtra(MONITOR_ID, monitorId)
    }
    return PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or flags)
}

internal fun refreshListWidget(context: Context, id: Int): PendingIntent = PendingIntent.getBroadcast(
    context,
    id,
    Intent(context, MonitorListWidget::class.java).setAction(REFRESH_LIST_WIDGET)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
    PendingIntent.FLAG_IMMUTABLE,
)

internal fun openProviderLimits(context: Context): Intent =
    Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
