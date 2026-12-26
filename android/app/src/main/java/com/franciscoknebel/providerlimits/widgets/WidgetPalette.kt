package com.franciscoknebel.providerlimits.widgets

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.os.Build
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.ui.appColorScheme
import com.franciscoknebel.providerlimits.ui.healthColor

internal class WidgetPalette(context: Context, theme: ThemeMode) {
    private val dark = when (theme) {
        ThemeMode.System -> context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    private val colors = appColorScheme(context, dark)

    val text get() = colors.onSurface.toArgb()
    val muted get() = colors.onSurfaceVariant.toArgb()
    val accent get() = colors.primary.toArgb()

    fun background(views: RemoteViews) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColorStateList(
                android.R.id.background, "setBackgroundTintList", ColorStateList.valueOf(colors.surfaceContainer.toArgb()),
            )
        } else {
            val resource = if (dark) R.drawable.widget_surface_dark else R.drawable.widget_surface
            views.setInt(android.R.id.background, "setBackgroundResource", resource)
        }
    }

    fun progress(views: RemoteViews) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColorStateList(R.id.widget_progress, "setProgressTintList", ColorStateList.valueOf(accent))
            views.setColorStateList(R.id.widget_progress, "setProgressBackgroundTintList", ColorStateList.valueOf(
                colors.surfaceVariant.toArgb(),
            ))
        }
    }

    fun health(label: Int): Int = colors.healthColor(label).toArgb()
}
