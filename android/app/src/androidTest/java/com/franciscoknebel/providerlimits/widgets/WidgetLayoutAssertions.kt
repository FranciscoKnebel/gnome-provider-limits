package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetHostView
import android.content.Context
import android.content.res.Configuration
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import android.widget.RemoteViews
import android.widget.TextView
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorSeverity
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.ui.monitorTime
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

internal fun widgetMonitor(id: String, displayName: String) = WidgetMonitor(
    id = id,
    displayName = displayName,
    status = MonitorStatus.Ok,
    severity = MonitorSeverity.Ok,
    fromCache = false,
    lastUpdated = 1_764_960_000_000L,
    usedPercent = 42.5,
    remainingPercent = 57.5,
    resetAt = 1_764_960_030_000L,
    remainingMillis = 30_000L,
)

internal fun minimumWidget(
    context: Context,
    locale: Locale,
    widthDp: Int,
    render: (Context) -> RemoteViews,
): ViewGroup {
    val large = context.createConfigurationContext(Configuration(context.resources.configuration).apply {
        setLocale(locale)
        fontScale = 2f
    })
    val view = render(large).apply(large, AppWidgetHostView(large)) as ViewGroup
    assertEquals(2f, view.resources.configuration.fontScale)
    assertEquals(locale.language, view.resources.configuration.locales[0].language)
    layoutAtMinimumSize(view, widthDp)
    return view
}

internal fun layoutAtMinimumSize(view: View, widthDp: Int = 195) {
    val density = view.resources.displayMetrics.density
    val width = (widthDp * density).toInt()
    val height = (110 * density).toInt()
    view.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
    view.layout(0, 0, width, height)
}

internal val widgetLocales = listOf(
    Locale.US, Locale.GERMANY, Locale.FRANCE, Locale.forLanguageTag("es"), Locale.forLanguageTag("pt-BR"),
)

internal fun assertTextFits(label: TextView) {
    assertEquals(View.VISIBLE, label.visibility)
    val layout = label.layout
    assertTrue("Clipped height for ${label.text}", layout.height <= label.height)
    assertTrue("Truncated text for ${label.text}", layout.lineCount > 0 &&
        (0 until layout.lineCount).all { layout.getEllipsisCount(it) == 0 } &&
        layout.getLineEnd(layout.lineCount - 1) == label.text.length)
}

internal fun ViewGroup.textBounds(id: Int, action: Boolean = false): Rect {
    val label = findViewById<TextView>(id)
    assertTextFits(label)
    if (action) {
        val target = (48 * resources.displayMetrics.density).toInt()
        assertTrue(label.hasOnClickListeners())
        assertTrue(label.width >= target && label.height >= target)
    }
    return Rect(0, 0, label.width, label.height).also {
        offsetDescendantRectToMyCoords(label, it)
        assertTrue("Outside widget: ${label.text}", Rect(0, 0, width, height).contains(it))
    }
}

internal fun localEvening(daysFromToday: Int): Long = Calendar.getInstance().apply {
    add(Calendar.DAY_OF_YEAR, daysFromToday)
    set(Calendar.HOUR_OF_DAY, 19)
    set(Calendar.MINUTE, 37)
}.timeInMillis

internal fun assertClockAndDate(label: TextView, time: Long, locale: Locale) {
    assertTextFits(label)
    assertTrue(label.text.contains("19:37"))
    val date = android.text.format.DateFormat.getBestDateTimePattern(locale, "Md")
    assertTrue(label.text.contains(SimpleDateFormat(date, locale).format(Date(time))))
}

internal fun assertWeeklyReset(target: View, reset: Long, locale: Locale) {
    assertClockAndDate(target.findViewById(R.id.widget_reset), reset, locale)
    val spoken = target.resources.getString(R.string.widget_reset_at, monitorTime(reset, locale))
    assertTrue(target.contentDescription.contains(spoken))
}
