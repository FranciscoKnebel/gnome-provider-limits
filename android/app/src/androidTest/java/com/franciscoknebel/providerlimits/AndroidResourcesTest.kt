package com.franciscoknebel.providerlimits

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.AdaptiveIconDrawable
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.data.snapshot.MAX_POLL_SECONDS
import com.franciscoknebel.providerlimits.data.snapshot.MIN_POLL_SECONDS
import com.franciscoknebel.providerlimits.widgets.MonitorListWidget
import com.franciscoknebel.providerlimits.widgets.SingleMonitorWidget
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidResourcesTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun launcherIconIncludesTheClockAndSupportsThemedIcons() {
        val icon = context.packageManager.getApplicationIcon(context.packageName) as AdaptiveIconDrawable
        val pixels = Bitmap.createBitmap(108, 108, Bitmap.Config.ARGB_8888)
        icon.setBounds(0, 0, 108, 108)
        icon.draw(Canvas(pixels))
        assertTrue(pixels.getPixel(54, 54) != pixels.getPixel(42, 54))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) assertNotNull(icon.monochrome)
    }

    @Test
    fun widgetHostsReceiveTheMetadataForTheirAndroidVersion() {
        val providers = AppWidgetManager.getInstance(context).installedProviders
        val widgets = mapOf(SingleMonitorWidget::class.java to 2, MonitorListWidget::class.java to 4)
        for ((widget, width) in widgets) {
            val info = providers.single { it.provider == ComponentName(context, widget) }
            assertNotNull(info.configure)
            assertEquals(0, info.updatePeriodMillis)
            assertTrue(info.initialLayout != 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                assertTrue(info.widgetFeatures and AppWidgetProviderInfo.WIDGET_FEATURE_RECONFIGURABLE != 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                assertEquals(width, info.targetCellWidth)
                assertEquals(2, info.targetCellHeight)
                assertTrue(info.previewLayout != 0)
                assertNotNull(info.loadDescription(context))
            }
        }
    }

    @Test
    fun pollingInputLabelsTheUnitAndShowsBothBoundsInEveryLanguage() {
        for (tag in listOf("en", "de", "es", "fr", "pt-BR")) {
            val config = Configuration(context.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) }
            val localized = context.createConfigurationContext(config)
            assertTrue(localized.getString(R.string.settings_poll_seconds).isNotBlank())
            val bounds = localized.getString(R.string.settings_poll_bounds, MIN_POLL_SECONDS, MAX_POLL_SECONDS)
            assertTrue(bounds.indexOf("15") >= 0 && bounds.indexOf("300") > bounds.indexOf("15"))
        }
    }
}
