package com.franciscoknebel.providerlimits.ui.settings

import android.os.Build
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.remote.MonitorStatus
import com.franciscoknebel.providerlimits.data.remote.MonitorSummary
import com.franciscoknebel.providerlimits.data.remote.MonitorVisibility
import com.franciscoknebel.providerlimits.data.remote.Provider
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import com.franciscoknebel.providerlimits.ui.pairing.PairedServerSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class SettingsControlsTest {
    @get:Rule val compose = createComposeRule()

    private val strings get() = InstrumentationRegistry.getInstrumentation().targetContext.resources

    @Test
    fun pollingIntervalAcceptsOnlyValuesWithinTheRange() {
        var changed = 30
        compose.setContent {
            ProviderLimitsTheme(darkTheme = false) {
                var seconds by remember { mutableStateOf(30) }
                PollingSetting(seconds) { updated ->
                    changed = updated
                    seconds = updated
                }
            }
        }
        val input = compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsActions.SetText))
        val height = input.fetchSemanticsNode().touchBoundsInRoot.height
        assertTrue(height >= with(compose.density) { 48.dp.toPx() })
        input.performTextReplacement("301")
        text(R.string.settings_apply).assertIsNotEnabled()
        input.performTextReplacement("1500")
        text(R.string.settings_apply).assertIsNotEnabled()
        input.performTextReplacement("-30")
        text(R.string.settings_apply).assertIsNotEnabled()
        input.performTextReplacement("120")
        text(R.string.settings_apply).performClick()
        compose.runOnIdle { assertEquals(120, changed) }
    }

    @Test
    fun themeAndWidgetSelectionWorkWithLargeTextAndRightToLeftLayout() {
        val monitor = MonitorSummary(
            "fixture", Provider.Codex, "Work Monitor", "work", true,
            MonitorVisibility.Both, MonitorStatus.Ok, null, null, false, null, null,
        )
        compose.setContent {
            val density = LocalDensity.current
            var theme by remember { mutableStateOf(ThemeMode.Light) }
            var selected by remember { mutableStateOf(false) }
            CompositionLocalProvider(
                LocalDensity provides Density(density.density, 2f),
                LocalLayoutDirection provides LayoutDirection.Rtl,
            ) {
                ProviderLimitsTheme(darkTheme = theme == ThemeMode.Dark) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(8.dp)) {
                        ThemeSetting(theme) { theme = it }
                        WidgetDefaultsSetting(listOf(monitor), if (selected) setOf(monitor.id) else emptySet()) { _, checked ->
                            selected = checked
                        }
                    }
                }
            }
        }

        text(R.string.theme_dark).assertHeightIsAtLeast(48.dp).performClick().assertIsSelected()
        compose.onNodeWithText(monitor.displayName).assertHeightIsAtLeast(48.dp).performClick().assertIsOn()
    }

    @Test
    fun diagnosticExportRequiresConfirmationAndPreviewsTheLimitedReport() {
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                ProviderLimitsTheme(darkTheme = true) { DiagnosticExport(paired = true, apiVersion = 1) }
            }
        }
        val preview = listOf(
            "${strings.getString(R.string.settings_app_version)}: ${BuildConfig.VERSION_NAME}",
            "${strings.getString(R.string.settings_android_api)}: ${Build.VERSION.SDK_INT}",
            "${strings.getString(R.string.settings_api_version)}: 1",
            strings.getString(R.string.settings_paired),
        ).joinToString("\n")
        compose.onNodeWithText(preview).assertDoesNotExist()
        text(R.string.settings_export).performClick()
        compose.onNodeWithText(preview).assertReadable()
        text(R.string.settings_share).assertIsDisplayed()
        text(R.string.pairing_cancel).performClick()
        compose.onNodeWithText(preview).assertDoesNotExist()
    }

    @Test
    fun forgetServerExplainsRemovalBeforeConfirmation() {
        var forgotten = 0
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                ProviderLimitsTheme(darkTheme = true) {
                    PairedServerSettings(onRepair = {}, onForget = { forgotten++ })
                }
            }
        }
        text(R.string.pairing_forget).performClick()
        text(R.string.pairing_forget_message).assertReadable()
        text(R.string.pairing_cancel).assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(0, forgotten) }

        text(R.string.pairing_forget).performClick()
        val label = hasText(strings.getString(R.string.pairing_forget))
        compose.onNode(label and hasAnyAncestor(isDialog()) and hasClickAction()).assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(1, forgotten) }
    }

    private fun SemanticsNodeInteraction.assertReadable() {
        val results = mutableListOf<TextLayoutResult>()
        performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val layout = results.single()
        assertFalse(
            "Text bounds ${layout.size}, paragraph ${layout.multiParagraph.width} x ${layout.multiParagraph.height}",
            layout.hasVisualOverflow,
        )
        performScrollTo().assertIsDisplayed()
    }

    private fun text(id: Int) = compose.onNodeWithText(strings.getString(id))
}
