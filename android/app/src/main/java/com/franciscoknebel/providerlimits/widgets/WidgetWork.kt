package com.franciscoknebel.providerlimits.widgets

import android.content.Context
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import androidx.work.await
import com.franciscoknebel.providerlimits.ProviderLimitsApplication
import com.franciscoknebel.providerlimits.data.snapshot.WidgetRefreshResult
import java.io.IOException
import java.util.concurrent.TimeUnit

internal const val WIDGET_REFRESH_WORK = "provider-limits-widget-refresh"
internal const val WIDGET_PERIODIC_WORK = "provider-limits-widget-timer"
private const val PERIODIC_TICK = "periodic_tick"
private const val BACKOFF_SECONDS = 30L
private const val MAX_ATTEMPTS = 3
private val connected = Constraints.Builder().apply {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val localNetwork = NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build()
        setRequiredNetworkRequest(localNetwork, NetworkType.CONNECTED)
    } else {
        setRequiredNetworkType(NetworkType.CONNECTED)
    }
}.build()

internal class WidgetWork(private val manager: WorkManager) {
    fun schedulePeriodic() = manager.enqueueUniquePeriodicWork(
        WIDGET_PERIODIC_WORK,
        ExistingPeriodicWorkPolicy.UPDATE,
        PeriodicWorkRequestBuilder<WidgetSnapshotWorker>(WIDGET_INTERVAL_MINUTES, TimeUnit.MINUTES)
            .setInitialDelay(WIDGET_INTERVAL_MINUTES, TimeUnit.MINUTES)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
            .setInputData(workDataOf(PERIODIC_TICK to true))
            .build(),
    )

    fun requestRefresh() = manager.enqueueUniqueWork(
        WIDGET_REFRESH_WORK,
        ExistingWorkPolicy.KEEP,
        OneTimeWorkRequestBuilder<WidgetSnapshotWorker>()
            .setConstraints(connected)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
            .build(),
    )

    fun stop() {
        manager.cancelUniqueWork(WIDGET_REFRESH_WORK)
        manager.cancelUniqueWork(WIDGET_PERIODIC_WORK)
    }
}

class WidgetSnapshotWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as ProviderLimitsApplication).container
        val widgets = container.widgets
        try {
            if (!widgets.canRefresh()) {
                widgets.redraw()
                return Result.success()
            }
            if (inputData.getBoolean(PERIODIC_TICK, false)) {
                WidgetTrial.Tick.record()
                widgets.redraw()
                widgets.requestRefresh().await()
                return Result.success()
            }
            WidgetTrial.Attempt.record()
            val outcome = try {
                widgets.fetchSnapshot(container.snapshots::refreshForWidget)
            } catch (_: IOException) {
                widgets.redraw()
                WidgetRefreshResult.Retry
            }
            return when (outcome) {
                WidgetRefreshResult.Read -> Result.success().also { WidgetTrial.Read.record() }
                WidgetRefreshResult.Completed -> Result.success().also { WidgetTrial.NoRead.record() }
                WidgetRefreshResult.Retry -> retryIfAvailable().also { WidgetTrial.Retry.record() }
            }
        } catch (_: IOException) {
            widgets.redraw()
            return retryIfAvailable()
        }
    }

    private fun retryIfAvailable(): Result =
        if (runAttemptCount + 1 < MAX_ATTEMPTS) Result.retry() else Result.success()
}
