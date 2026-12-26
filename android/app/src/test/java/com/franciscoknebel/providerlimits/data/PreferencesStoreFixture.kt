package com.franciscoknebel.providerlimits.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin

internal suspend fun <T> withPreferencesStore(
    file: File,
    create: (DataStore<Preferences>) -> T,
    block: suspend (T) -> Unit,
) {
    val job = SupervisorJob()
    try {
        val scope = CoroutineScope(Dispatchers.IO + job)
        block(create(PreferenceDataStoreFactory.create(scope = scope) { file }))
    } finally {
        job.cancelAndJoin()
    }
}
