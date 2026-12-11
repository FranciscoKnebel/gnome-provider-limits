package com.franciscoknebel.providerlimits.widgets

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WidgetConfigurationStoreTest {
    @get:Rule val directory = TemporaryFolder()

    @Test
    fun manualRefreshIsSharedAndThrottledAcrossReopening() = runBlocking {
        useStore { store ->
            val claims = List(4) { async { store.claimManualRefresh(3, 10_000) } }.awaitAll()
            assertEquals(1, claims.count { it })
        }
        useStore {
            assertFalse(it.claimManualRefresh(3, 39_999))
            assertTrue(it.claimManualRefresh(3, 40_000))
            assertTrue(it.claimManualRefresh(4, 10_000))
        }
    }

    @Test
    fun forgetClearsBothWidgetKindsAndAllowsReconfiguration() = runBlocking {
        val single = WidgetConfiguration("server", "device", listOf("first"))
        useStore {
            it.save(12, single)
            it.save(13, single.copy(monitorIds = listOf("first", "second")))
            it.clear()
        }
        useStore {
            assertNull(it.read(12))
            assertNull(it.read(13))
            val paired = single.copy(deviceId = "replacement")
            it.save(12, paired)
            assertEquals(paired, it.read(12))
        }
    }

    @Test
    fun individualConfigurationsKeepTheirOrderAcrossReopeningAndDeletion() = runBlocking {
        val first = WidgetConfiguration(
            serverId = "server",
            deviceId = "device",
            monitorIds = listOf("second", "first"),
            fieldSelection = mapOf("first" to listOf("primary")),
            theme = ThemeMode.Dark,
        )
        val second = first.copy(monitorIds = listOf("third"), theme = ThemeMode.Light)
        useStore {
            assertNull(it.read(12))
            it.save(12, first)
            it.save(13, second)
        }
        useStore {
            assertEquals(first, it.read(12))
            assertEquals(second, it.read(13))
            it.remove(intArrayOf(12))
            assertNull(it.read(12))
            assertEquals(second, it.read(13))
        }
    }

    private suspend fun useStore(block: suspend (WidgetConfigurationStore) -> Unit) {
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val file = File(directory.root, "widget_configuration.preferences_pb")
        val store = WidgetConfigurationStore(PreferenceDataStoreFactory.create(scope = scope) { file })
        try {
            block(store)
        } finally {
            checkNotNull(scope.coroutineContext[Job]).cancelAndJoin()
        }
    }
}
