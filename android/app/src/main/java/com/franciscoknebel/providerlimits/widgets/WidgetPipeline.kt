package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import androidx.work.WorkManager
import androidx.work.await
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingState
import com.franciscoknebel.providerlimits.data.pairing.PairingStore
import com.franciscoknebel.providerlimits.data.settings.retryPreferenceReads
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotCache
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotIdentity
import com.franciscoknebel.providerlimits.data.snapshot.SnapshotProblem
import com.franciscoknebel.providerlimits.data.snapshot.WidgetRefreshResult
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal const val REDRAW_WIDGETS = "com.franciscoknebel.providerlimits.REDRAW_WIDGETS"

internal class WidgetPipeline(
    private val context: Context,
    private val pairing: PairingStore,
    private val cache: SnapshotCache,
    private val appVersion: String,
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val widgetIds: (ComponentName) -> IntArray = AppWidgetManager.getInstance(context)::getAppWidgetIds,
    val configurations: WidgetConfigurationStore = WidgetConfigurationStore(context),
) {
    private val listProvider = ComponentName(context, MonitorListWidget::class.java)
    private val manager = AppWidgetManager.getInstance(context)
    private val work by lazy { WidgetWork(WorkManager.getInstance(context)) }
    private val rendering = Mutex()
    private val activeFetches = AtomicInteger()
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)

    suspend fun saveConfiguration(id: Int, configuration: WidgetConfiguration): Boolean = rendering.withLock {
        val server = pairing.server.first() ?: return@withLock false
        if (!configuration.matches(server)) return@withLock false
        configurations.save(id, configuration)
        true
    }

    suspend fun forgetPairing(): Boolean = rendering.withLock {
        // Keep Forget available for retry until both dependent stores are clean.
        configurations.clear()
        cache.clear()
        pairing.clear()
    }

    suspend fun canRefresh(): Boolean = installedWidgets().isNotEmpty() && pairing.server.first() != null

    fun requestRefresh() = work.requestRefresh()

    suspend fun requestManualRefresh(id: Int) {
        if (id !in widgetIds(listProvider)) return
        val server = pairing.server.first() ?: return
        if (configurations.read(id)?.matches(server) != true) return
        val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)
        if (!configurations.claimManualRefresh(boot, SystemClock.elapsedRealtime())) return
        redraw()
        requestRefresh().await()
    }

    suspend fun fetchSnapshot(fetch: suspend () -> WidgetRefreshResult): WidgetRefreshResult {
        activeFetches.incrementAndGet()
        try {
            renderWidgets(widgetIds(listProvider).toSet()) { id, model ->
                publishMonitorListWidget(context, id, model)
            }
            return fetch()
        } finally {
            activeFetches.decrementAndGet()
            redraw()
        }
    }

    suspend fun synchronize(refresh: Boolean = true) {
        val ready = try {
            canRefresh()
        } catch (_: IOException) {
            return
        }
        updateWork(ready, refresh)
    }

    private fun updateWork(ready: Boolean, refresh: Boolean) {
        if (ready) {
            work.schedulePeriodic()
            if (refresh) requestRefresh()
        } else {
            work.stop()
        }
    }

    suspend fun observePairing() {
        var previous: PairingState? = null
        pairing.pairingState.retryPreferenceReads().distinctUntilChanged().collect { current ->
            val ready = current.server != null && installedWidgets().isNotEmpty()
            if (previous?.server != null && ready) work.stop()
            if (previous != null) redraw()
            updateWork(ready, refresh = previous != null)
            previous = current
        }
    }

    suspend fun renderWidgets(ids: Set<Int>, publish: suspend (Int, WidgetRenderState) -> Unit) {
        if (ids.isEmpty()) return
        rendering.withLock {
            val state = try {
                pairing.pairingState.first()
            } catch (_: IOException) {
                null
            }
            val stored = try {
                state?.server?.let { cache.readState(SnapshotIdentity(it, appVersion)) }
            } catch (_: IOException) {
                null
            }
            val now = nowMillis()
            for (id in ids) {
                val model = try {
                    val configuration = configurations.read(id)
                    val snapshot = when {
                        configuration == null -> WidgetSnapshot.Setup
                        state == null -> WidgetSnapshot.Unavailable(SnapshotProblem.CredentialsUnavailable)
                        else -> widgetSnapshot(configuration, state, stored, now)
                    }
                    WidgetRenderState(snapshot, configuration, activeFetches.get() > 0, connectivity.activeNetwork == null)
                } catch (_: IOException) {
                    WidgetRenderState(WidgetSnapshot.Unavailable(SnapshotProblem.CredentialsUnavailable), null)
                }
                publish(id, model)
            }
        }
    }

    suspend fun appOpened() {
        redraw()
        synchronize(refresh = false)
    }

    fun redraw() {
        for ((provider, ids) in installedWidgets()) {
            context.sendBroadcast(
                Intent(REDRAW_WIDGETS).setComponent(provider)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids),
            )
        }
    }

    private fun installedWidgets() = manager
        .getInstalledProvidersForPackage(context.packageName, Process.myUserHandle())
        .mapNotNull { info ->
            val ids = widgetIds(info.provider)
            if (ids.isEmpty()) null else info.provider to ids
        }
}

internal data class WidgetRenderState(
    val snapshot: WidgetSnapshot,
    val configuration: WidgetConfiguration?,
    val updating: Boolean = false,
    val offline: Boolean = false,
)
