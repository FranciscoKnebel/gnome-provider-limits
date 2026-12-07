package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.franciscoknebel.providerlimits.ProviderLimitsApplication
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Use platform widget updates to redraw cache freshness while the device is offline. */
internal abstract class SnapshotWidgetProvider : AppWidgetProvider() {
    final override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != REDRAW_WIDGETS) {
            super.onReceive(context, intent)
            return
        }
        val ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS) ?: return
        handle(context) { widgets -> renderAll(context, ids, widgets) }
    }

    final override fun onUpdate(context: Context, manager: AppWidgetManager, widgetIds: IntArray) {
        handle(context) { widgets ->
            renderAll(context, widgetIds, widgets)
            widgets.synchronize()
        }
    }

    final override fun onDeleted(context: Context, widgetIds: IntArray) {
        handle(context) { widgets ->
            widgets.configurations.remove(widgetIds)
            widgets.synchronize()
        }
    }

    protected abstract suspend fun render(context: Context, widgetId: Int, snapshot: WidgetSnapshot)

    private suspend fun renderAll(context: Context, ids: IntArray, widgets: WidgetPipeline) {
        val manager = AppWidgetManager.getInstance(context)
        val owned = manager.getAppWidgetIds(ComponentName(context, javaClass)).toSet()
        widgets.renderWidgets(owned.intersect(ids.toSet())) { id, model ->
            render(context, id, model)
        }
    }

    private fun handle(context: Context, action: suspend (WidgetPipeline) -> Unit) {
        val pending = goAsync()
        val app = context.applicationContext as ProviderLimitsApplication
        CoroutineScope(Dispatchers.Default).launch {
            try {
                action(app.container.widgets)
            } catch (_: IOException) {
                // A later widget update can retry a failed DataStore access.
            } finally {
                pending.finish()
            }
        }
    }
}
