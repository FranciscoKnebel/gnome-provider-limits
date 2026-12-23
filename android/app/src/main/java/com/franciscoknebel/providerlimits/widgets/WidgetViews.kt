package com.franciscoknebel.providerlimits.widgets

import android.app.PendingIntent
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.StringRes
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.ui.message
import kotlin.math.roundToInt

@StringRes
internal fun WidgetRenderState.statusLabel(problem: SnapshotProblem?, compact: Boolean = false): Int? = when {
    offline -> R.string.widget_offline
    updating -> if (compact) R.string.widget_status_updating else R.string.widget_updating
    compact -> problem?.compactMessage()
    else -> problem?.message()
}

@StringRes
private fun SnapshotProblem.compactMessage(): Int = when (this) {
    SnapshotProblem.Unreachable, SnapshotProblem.TimedOut -> R.string.widget_status_unreachable
    SnapshotProblem.IncompatibleVersion -> R.string.widget_status_incompatible
    SnapshotProblem.CredentialsUnavailable -> R.string.widget_status_storage
    SnapshotProblem.RateLimited -> R.string.widget_status_rate_limited
    SnapshotProblem.AlreadyRefreshing -> R.string.widget_status_busy
    SnapshotProblem.SnapshotTooLarge -> R.string.widget_status_too_large
    SnapshotProblem.NotFound -> R.string.widget_status_not_found
    SnapshotProblem.InvalidResponse -> R.string.widget_status_invalid
    SnapshotProblem.ServerError -> R.string.widget_status_server_error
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

internal fun RemoteViews.widgetLine(id: Int, label: String?, color: Int) {
    setViewVisibility(id, if (label == null) View.GONE else View.VISIBLE)
    setTextViewText(id, label.orEmpty())
    setTextColor(id, color)
}

internal fun RemoteViews.bindReading(reading: WidgetReading, palette: WidgetPalette) {
    widgetLine(R.id.widget_title, reading.title, palette.text)
    widgetLine(R.id.widget_percent, reading.percentage, palette.text)
    widgetLine(R.id.widget_reset, reading.reset, palette.muted)
    setInt(R.id.widget_health, "setColorFilter", palette.health(reading.healthId))
    palette.progress(this)
    val progress = reading.progress
    setViewVisibility(R.id.widget_progress, if (progress == null) View.GONE else View.VISIBLE)
    if (progress != null) setProgressBar(R.id.widget_progress, 1_000, (progress * 10).roundToInt(), false)
}
