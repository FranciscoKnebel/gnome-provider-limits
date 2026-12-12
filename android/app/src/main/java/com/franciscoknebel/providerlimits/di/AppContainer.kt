package com.franciscoknebel.providerlimits.di

import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.staticCompositionLocalOf
import com.franciscoknebel.providerlimits.BuildConfig
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingManager
import com.franciscoknebel.providerlimits.data.pairing.PreferencesPairingStore
import com.franciscoknebel.providerlimits.data.remote.HttpProviderLimitsApi
import com.franciscoknebel.providerlimits.data.remote.RemoteOrigin
import com.franciscoknebel.providerlimits.data.settings.AppSettings
import com.franciscoknebel.providerlimits.data.settings.AppSettingsStore
import com.franciscoknebel.providerlimits.data.settings.ThemeMode
import com.franciscoknebel.providerlimits.data.settings.retryPreferenceReads
import com.franciscoknebel.providerlimits.data.snapshot.PreferencesSnapshotCache
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotClock
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotRepository
import com.franciscoknebel.providerlimits.widgets.WidgetPipeline
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class AppContainer(context: Context) {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val settingsStore = AppSettingsStore(context)
    private val pairingStore = PreferencesPairingStore(context)
    private val settingsWriteFailed = MutableStateFlow(false)
    val settingsError = settingsWriteFailed.asStateFlow()
    val settings = settingsStore.settings.stateIn(appScope, SharingStarted.Eagerly, AppSettings())
    val widgetDefaults = pairingStore.widgetDefaults.retryPreferenceReads()
        .stateIn(appScope, SharingStarted.Eagerly, emptySet())

    val deviceName = Build.MODEL.filterNot { it.isISOControl() }.trim().take(80).ifBlank { "Android" }
    val pairing = PairingManager(
        store = pairingStore,
        deviceName = deviceName,
        scope = appScope,
        exchange = { SnapshotRepository.exchangePairingCode(it, deviceName, BuildConfig.VERSION_NAME) },
        forgetPairing = { widgets.forgetPairing() },
    )
    private val snapshotCache = PreferencesSnapshotCache(context)
    internal val widgets = WidgetPipeline(context.applicationContext, pairingStore, snapshotCache, BuildConfig.VERSION_NAME)

    val snapshots = SnapshotRepository(
        scope = appScope,
        servers = pairing.server,
        apiFor = { server ->
            RemoteOrigin.parse(server.baseUrl)?.let { origin ->
                HttpProviderLimitsApi(origin) { pairingStore.readToken(server) }
            }
        },
        revoke = pairing::revoke,
        cache = snapshotCache,
        onUsageChanged = widgets::redraw,
        appVersion = BuildConfig.VERSION_NAME,
        clock = object : SnapshotClock {
            override fun wallTime() = System.currentTimeMillis()
            override fun monotonicTime() = SystemClock.elapsedRealtime()
        },
    )

    init {
        appScope.launch {
            settings.map { it.pollSeconds }.distinctUntilChanged().collect(snapshots::setPollInterval)
        }
        appScope.launch {
            pairing.restoreNotice()
            var previous: PairedServer? = null
            pairingStore.pairingState.distinctUntilChanged().retryPreferenceReads().collect { state ->
                widgets.pairingChanged(previous, state.server)
                previous = state.server
            }
        }
    }

    fun requestWidgetsOnOpen() {
        appScope.launch { widgets.appOpened() }
    }

    fun setTheme(theme: ThemeMode) = editSettings { settingsStore.setTheme(theme) }

    fun setPollSeconds(seconds: Int) = editSettings { settingsStore.setPollSeconds(seconds) }

    fun setShowDisabled(show: Boolean) = editSettings { settingsStore.setShowDisabled(show) }

    fun setWidgetDefault(server: PairedServer, monitorId: String, selected: Boolean) =
        editSettings { pairingStore.setWidgetDefault(server, monitorId, selected) }

    fun forgetServer() {
        appScope.launch { pairing.forget() }
    }

    private fun editSettings(edit: suspend () -> Unit) {
        appScope.launch {
            try {
                edit()
                settingsWriteFailed.value = false
            } catch (_: IOException) {
                settingsWriteFailed.value = true
            }
        }
    }
}

val LocalAppContainer = staticCompositionLocalOf<AppContainer> {
    error("Provider Limits application container is unavailable")
}
