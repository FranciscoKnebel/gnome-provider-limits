package com.franciscoknebel.providerlimits.di

import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.staticCompositionLocalOf
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.data.pairing.PairingManager
import com.franciscoknebel.providerlimits.data.pairing.PreferencesPairingStore
import com.franciscoknebel.providerlimits.data.snapshot.PreferencesSnapshotCache
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotClock
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class AppContainer(context: Context) {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val pairing = PairingManager(
        store = PreferencesPairingStore(context),
        deviceName = Build.MODEL.filterNot { it.isISOControl() }.trim().take(80).ifBlank { "Android" },
        appVersion = BuildConfig.VERSION_NAME,
        scope = appScope,
    )
    val snapshots = SnapshotRepository(
        scope = appScope,
        servers = pairing.server,
        apiFor = { pairing.apiFor(it, onRevoked = {}) },
        revoke = pairing::revoke,
        cache = PreferencesSnapshotCache(context),
        appVersion = BuildConfig.VERSION_NAME,
        clock = object : SnapshotClock {
            override fun wallTime() = System.currentTimeMillis()
            override fun monotonicTime() = SystemClock.elapsedRealtime()
        },
    )
}

val LocalAppContainer = staticCompositionLocalOf<AppContainer> {
    error("Provider Limits application container is unavailable")
}
