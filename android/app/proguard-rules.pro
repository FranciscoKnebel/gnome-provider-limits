# WorkManager persists the worker's class name across app upgrades.
-keep,allowoptimization class com.franciscoknebel.providerlimits.widgets.WidgetSnapshotWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# kotlinx.serialization and OkHttp supply consumer rules with their libraries.
# RemoteViews providers and activities are entry points declared in the manifest.
