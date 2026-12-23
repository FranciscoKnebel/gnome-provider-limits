# Measuring widget updates on Android

Use this procedure for the repeat run in [#127](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/127).
The [original LG trial](mobile-e2e.md#lg-widget-cadence-and-battery) predates
these diagnostics. Device authentication timestamps include manual requests.

## Prepare the two runs

Use a build that includes these diagnostics. Follow the
[read-only USB comparison](../android/README.md#verify-a-download-or-upgrade)
to check its signing certificate and version code before installation. Keep
the current installation if the certificates differ. Uninstalling would
remove pairing and widget data.

Use one authorized USB test device. Record the device, OS, launcher,
build revision, power mode, signal quality and initial charge. Keep the
desktop awake and continuously probe the listener from an independent
client. Record availability gaps separately. Match the starting charge,
network and idle conditions in both runs. Leave the app in the background
and avoid manual refreshes. The first run needs both configured widgets.
Use a separate, consented control with no widgets. Preserve the user's
home screen and battery statistics.

## Capture a window

The Android Client emits fixed event names only when debug logging for
`PLWidgetTrial` is enabled. The following commands use USB ADB. Record the
previous tag value, including an empty value, for restoration. Confirm the
begin marker appears before disconnecting.

```bash
previous=$(adb -d shell getprop log.tag.PLWidgetTrial | tr -d '\r')
case "$previous" in
  *[!a-zA-Z0-9]*) echo "Unexpected logging level. Stop before changing it." >&2; exit 1 ;;
esac
adb -d shell setprop log.tag.PLWidgetTrial DEBUG
adb -d shell log -p i -t PLWidgetTrial begin
adb -d logcat -d -v epoch -s PLWidgetTrial:D
```

Disconnect USB and record the actual disconnect time in Unix seconds on
the phone clock. Record the charge before reconnecting after 24 hours.
Close the window and restore logging even if the run was interrupted.

```bash
adb -d shell log -p i -t PLWidgetTrial end
adb -d shell "setprop log.tag.PLWidgetTrial '$previous'"
adb -d logcat -d -v epoch -s PLWidgetTrial:D | node scripts/widget-trial.mjs "$disconnect_epoch"
```

Set `disconnect_epoch` to the recorded disconnect time before running the
analysis from the repository root. For the no-widget run, append `control`
after `"$disconnect_epoch"`. Control mode warns about any widget activity.
The default mode checks for submissions from both widget kinds.
Read the battery history without a
reset to confirm both endpoints and any charging. The analyzer reads only
the requested tag and reports offsets relative to disconnect. Keep raw
logs private. No device identifier, address, credential, Monitor name or
usage value is part of a trial event.

## Interpret the report

| Event        | Meaning                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| tick         | Periodic work ran and requested a refresh. WorkManager can combine requests.                                             |
| attempt      | The shared refresh worker started an attempt, including manual work or a retry.                                          |
| read         | The worker accepted a fresh snapshot or revalidated a previous one with HTTP 304.                                        |
| no_read      | Work completed without a validated snapshot, for example after revocation.                                               |
| retry        | A retryable outcome occurred. The attempt limit still applies.                                                           |
| single, list | Android accepted a nonempty RemoteViews submission outside the updating state. Cached data and local redraws also count. |

The report uses the half-open 24-hour window and gives the median and
largest gap between consecutive events of each kind. Counts are independent.
A submission cannot establish when a launcher drew a frame. Check the
launcher separately. A tick and a read need not correspond one to one.
One tick cannot establish periodic cadence, even if other requests produced
several successful reads. No periodic ticks are expected in the control.
The analyzer rejects malformed trial records instead of treating them as
silence. Check the epoch log format and the app version if this happens.
Keep the raw log private. Treat a missing marker,
clock change, reboot, dropped logs or unmatched outcomes as incomplete
evidence. Android may rotate its log buffer before a day elapses. Never
clear logs or reset battery statistics to make a trial pass.

Report percentage-point loss for the whole phone in each run, along with
duration, availability and any charging interval. Compare only matched runs.
A single difference is an estimate subject to other phone activity,
temperature, logging overhead and charge display rounding. It cannot isolate
the widgets' energy use. Record the app UID estimate separately if available.
