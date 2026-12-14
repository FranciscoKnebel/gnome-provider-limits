package com.franciscoknebel.providerlimits.widgets

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import android.net.NetworkCapabilities
import android.os.Build
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.Configuration
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import com.franciscoknebel.providerlimits.data.pairing.PairedServer
import com.franciscoknebel.providerlimits.data.pairing.PairingState
import com.franciscoknebel.providerlimits.data.pairing.PairingStore
import com.franciscoknebel.providerlimits.data.pairing.PreferencesPairingStore
import com.franciscoknebel.providerlimits.data.snapshot.PreferencesSnapshotCache
import com.franciscoknebel.providerlimits.data.snapshot.WidgetRefreshResult
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WidgetWorkTest {
    @get:Rule val directory = TemporaryFolder()

    private val sent = mutableListOf<Intent>()
    private val context = object : ContextWrapper(InstrumentationRegistry.getInstrumentation().targetContext) {
        override fun sendBroadcast(intent: Intent) {
            sent.add(intent)
        }
    }

    @Test
    fun eachFetchSendsOneCompletionBroadcastPerInstalledProvider() = runBlocking {
        val installed = mapOf(
            ComponentName(context, SingleMonitorWidget::class.java) to intArrayOf(-10, -11),
            ComponentName(context, MonitorListWidget::class.java) to intArrayOf(-12),
        )
        val pipeline = WidgetPipeline(
            context, PreferencesPairingStore(context), PreferencesSnapshotCache(context), "test",
            widgetIds = installed::getValue,
        )
        fun assertRedrawn() {
            assertEquals(installed.size, sent.size)
            assertEquals(installed.keys, sent.map { it.component }.toSet())
            for (intent in sent) {
                assertEquals(REDRAW_WIDGETS, intent.action)
                val ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS)
                assertEquals(installed[intent.component]?.toList(), ids?.toList())
            }
            sent.clear()
        }
        for (outcome in WidgetRefreshResult.entries) {
            assertEquals(outcome, pipeline.fetchSnapshot {
                assertEquals(0, sent.size)
                outcome
            })
            assertRedrawn()
        }
        val failure = runCatching { pipeline.fetchSnapshot { throw IOException() } }.exceptionOrNull()
        assertEquals(IOException::class.java, failure?.javaClass)
        assertRedrawn()
    }

    @Test
    fun restoringAPairingDuringTheManualCooldownOnlyRestoresPeriodicWork() = withWorkManager { manager ->
        val job = SupervisorJob()
        val preferences = PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + job)) {
            File(directory.root, "widgets.preferences_pb")
        }
        val server = PairedServer("server", "http://127.0.0.1:47821", "device", "Desktop")
        val list = ComponentName(context, MonitorListWidget::class.java)
        val id = 101
        fun pipeline(vararg states: PairingState): WidgetPipeline {
            val store = object : PairingStore by PreferencesPairingStore(context) {
                override val pairingState = flowOf(*states)
                override val server = flowOf(states.last().server)
            }
            return WidgetPipeline(
                context, store, PreferencesSnapshotCache(context), "test",
                widgetIds = { if (it == list) intArrayOf(id) else intArrayOf() },
                configurations = WidgetConfigurationStore(preferences),
            )
        }
        fun workIds(name: String) = manager.getWorkInfosForUniqueWork(name).get(5, TimeUnit.SECONDS)
            .filterNot { it.state.isFinished }.map { it.id }

        try {
            val paired = PairingState(server)
            val first = pipeline(paired)
            first.configurations.save(id, WidgetConfiguration(server.serverId, server.deviceId, listOf("a", "b")))
            first.observePairing()
            val periodic = workIds(WIDGET_PERIODIC_WORK).single()
            assertTrue(workIds(WIDGET_REFRESH_WORK).isEmpty())
            first.requestManualRefresh(id)
            assertEquals(1, workIds(WIDGET_REFRESH_WORK).size)
            manager.cancelUniqueWork(WIDGET_REFRESH_WORK).result.get(5, TimeUnit.SECONDS)

            val restored = pipeline(paired)
            sent.clear()
            restored.observePairing()
            restored.requestManualRefresh(id)
            assertTrue(sent.isEmpty())
            assertEquals(listOf(periodic), workIds(WIDGET_PERIODIC_WORK))
            assertTrue(workIds(WIDGET_REFRESH_WORK).isEmpty())

            pipeline(PairingState(null), paired).observePairing()
            assertEquals(1, workIds(WIDGET_REFRESH_WORK).size)
        } finally {
            job.cancelAndJoin()
        }
    }

    @Test
    fun widgetTriggersKeepOnePeriodicTimerAndOneSharedRefresh() = withWorkManager { manager ->
        val work = WidgetWork(manager)
        val previous = PeriodicWorkRequestBuilder<WidgetSnapshotWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        manager.enqueueUniquePeriodicWork(WIDGET_PERIODIC_WORK, ExistingPeriodicWorkPolicy.KEEP, previous)
            .result.get(5, TimeUnit.SECONDS)
        repeat(4) {
            work.schedulePeriodic().result.get(5, TimeUnit.SECONDS)
            work.requestRefresh().result.get(5, TimeUnit.SECONDS)
        }

        val periodic = manager.getWorkInfosForUniqueWork(WIDGET_PERIODIC_WORK).get(5, TimeUnit.SECONDS).single()
        val refresh = manager.getWorkInfosForUniqueWork(WIDGET_REFRESH_WORK).get(5, TimeUnit.SECONDS).single()
        assertEquals(previous.id, periodic.id)
        assertEquals(TimeUnit.MINUTES.toMillis(15), periodic.periodicityInfo?.repeatIntervalMillis)
        assertEquals(NetworkType.NOT_REQUIRED, periodic.constraints.requiredNetworkType)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val request = checkNotNull(refresh.constraints.requiredNetworkRequest)
            assertFalse(request.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET))
            assertFalse(request.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))
            assertFalse(request.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN))
        } else {
            assertEquals(NetworkType.CONNECTED, refresh.constraints.requiredNetworkType)
        }
        assertNull(refresh.periodicityInfo)
        assertEquals(0, refresh.runAttemptCount)
    }

    private fun withWorkManager(test: suspend (WorkManager) -> Unit) = runBlocking {
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        val manager = WorkManager.getInstance(context)
        try {
            test(manager)
        } finally {
            manager.cancelAllWork().result.get(5, TimeUnit.SECONDS)
            WorkManagerTestInitHelper.closeWorkDatabase()
        }
    }
}
