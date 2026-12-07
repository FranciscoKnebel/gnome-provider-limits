package com.franciscoknebel.providerlimits.di

import android.content.Context
import android.os.Build
import androidx.compose.runtime.staticCompositionLocalOf
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.data.pairing.PairingManager
import com.franciscoknebel.providerlimits.data.pairing.PreferencesPairingStore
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
}

val LocalAppContainer = staticCompositionLocalOf<AppContainer> {
    error("Provider Limits application container is unavailable")
}
