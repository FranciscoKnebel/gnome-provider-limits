package com.franciscoknebel.providerlimits.data.settings

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.emptyPreferences
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AppSettingsStoreTest {
    @get:Rule val directory = TemporaryFolder()

    @Test
    fun settingsCanLoadAfterATransientReadFailure() = runTest {
        var attempts = 0
        val preferences = object : DataStore<Preferences> {
            override val data = flow {
                if (attempts++ == 0) throw IOException("read unavailable")
                emit(emptyPreferences())
            }

            override suspend fun updateData(transform: suspend (Preferences) -> Preferences): Preferences =
                error("This test only reads preferences")
        }

        assertEquals(AppSettings(), AppSettingsStore(preferences).settings.first())
        assertEquals(2, attempts)
    }

    @Test
    fun preferencesHaveDefaultsAndAreRetainedWhenTheStoreReopens() = runBlocking {
        useStore { store ->
            assertEquals(AppSettings(ThemeMode.System, 30, false), store.settings.first())
            store.setTheme(ThemeMode.Dark)
            store.setShowDisabled(true)
            store.setPollSeconds(75)
            assertEquals(AppSettings(ThemeMode.Dark, 75, true), store.settings.first())
        }
        useStore { store ->
            assertEquals(AppSettings(ThemeMode.Dark, 75, true), store.settings.first())
            store.setPollSeconds(1)
            assertEquals(15, store.settings.first().pollSeconds)
            store.setPollSeconds(1_000)
            assertEquals(300, store.settings.first().pollSeconds)
        }
    }

    private suspend fun useStore(block: suspend (AppSettingsStore) -> Unit) {
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        val file = File(directory.root, "app_settings.preferences_pb")
        try {
            block(AppSettingsStore(PreferenceDataStoreFactory.create(scope = scope) { file }))
        } finally {
            checkNotNull(scope.coroutineContext[Job]).cancelAndJoin()
        }
    }
}
