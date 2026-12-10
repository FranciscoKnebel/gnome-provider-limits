package com.franciscoknebel.providerlimits.widgets

import android.net.NetworkCapabilities
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.Configuration
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetWorkTest {
    @Test
    fun widgetTriggersKeepOnePeriodicTimerAndOneSharedRefresh() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context,
            Configuration.Builder().setExecutor(SynchronousExecutor()).build(),
        )
        val manager = WorkManager.getInstance(context)
        val work = WidgetWork(manager)
        try {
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
        } finally {
            manager.cancelAllWork().result.get(5, TimeUnit.SECONDS)
            WorkManagerTestInitHelper.closeWorkDatabase()
        }
    }
}
