package com.franciscoknebel.providerlimits.ui.pairing

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.test.platform.app.InstrumentationRegistry
import com.franciscoknebel.providerlimits.R
import com.franciscoknebel.providerlimits.data.pairing.PairingProblem
import com.franciscoknebel.providerlimits.ui.ProviderLimitsTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class PairingScreenTest {
    @get:Rule val compose = createComposeRule()
    private val strings get() = InstrumentationRegistry.getInstrumentation().targetContext.resources

    @Test
    fun confirmationWaitsForTheNetworkCheckAndKeepsTheWarningReachableAtLargeScale() {
        val warning = mutableStateOf<Boolean?>(null)
        val address = "http://192.0.2.8:47821"
        var confirmed = 0
        var dismissed = 0
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                ProviderLimitsTheme(darkTheme = true) {
                    PairingConfirmation("Example desktop", address, warning.value, { dismissed++ }, { confirmed++ })
                }
            }
        }
        text(R.string.pair_device).assertIsNotEnabled()
        compose.runOnIdle { warning.value = true }
        compose.onNodeWithText("Example desktop").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText(address).performScrollTo().assertIsDisplayed()
        text(R.string.pairing_network_warning).performScrollTo().assertIsDisplayed()
        text(R.string.pairing_cancel).assertIsDisplayed().performClick()
        compose.runOnIdle {
            assertEquals(1, dismissed)
            assertEquals(0, confirmed)
            warning.value = false
        }
        text(R.string.pairing_network_warning).assertDoesNotExist()
        text(R.string.pair_device).assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(1, confirmed) }
    }

    @Test
    fun pairingFailuresHaveDistinctExplanations() {
        val problem = mutableStateOf<PairingProblem?>(null)
        compose.setContent { ProviderLimitsTheme(darkTheme = false) { PairingNotice(problem.value) } }
        val labels = mapOf(
            PairingProblem.InvalidQr to R.string.pairing_invalid,
            PairingProblem.ExpiredQr to R.string.pairing_expired,
            PairingProblem.DeviceLimit to R.string.pairing_device_limit,
            PairingProblem.IncompatibleVersion to R.string.pairing_incompatible,
            PairingProblem.Unreachable to R.string.pairing_unreachable,
            PairingProblem.Revoked to R.string.pairing_revoked,
        )
        assertEquals(labels.size, labels.values.map { strings.getString(it) }.distinct().size)
        for ((error, label) in labels) {
            compose.runOnIdle { problem.value = error }
            text(label).assertIsDisplayed()
        }
    }

    private fun text(id: Int) = compose.onNodeWithText(strings.getString(id))
}
