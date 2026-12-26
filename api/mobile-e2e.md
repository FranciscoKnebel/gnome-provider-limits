# Mobile end-to-end validation

Isolated validation for [#127](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/127)
used `4171123`, the head of the list widget implementation, on December 7, 2026. The physical LAN run used the stack at `a8d8ae7` on December 8, 2026.

The [isolated Shell check](mobile-review.md#follow-up-validation) and the
[LG USB check](#lg-usb-request-logging-on-december-15) captured request
logs. The installed Shell journal samples contained no Mobile request
lines during Android Client use on the LAN. The maintainer
[deferred that capture](#remaining-validation) on December 23.

## Test environment

- Fedora desktop, GNOME Shell 51.1, with the packaged extension in an isolated
  headless Shell and D-Bus session. The two Monitors were disabled fixtures.
  No Provider was contacted.
- Two Linux network namespaces connected by a veth pair. The desktop and
  client used VLAN 127 and addresses `192.0.2.1` and `192.0.2.2`. A second
  VLAN had no route to the desktop. An nftables rule blocked TCP port 47823.
  A kernel WireGuard tunnel used `198.18.127.1` and `198.18.127.2`.
- Android SDK x86_64 emulators on Android 12 (API 31) and Android 16 (API 36)
  ran the debug APK. An Android 16 Pixel 7 profile with the Google Play system
  image ran Pixel Launcher. The Android host checks used contract-derived
  snapshots and a temporary AppWidgetHost.

## Matrix

| Case                        | Result                                                                                                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extension disabled          | Fresh profile had the server off and no listener. Disabling the extension with the server enabled stopped the listener.                                                                      |
| Loopback                    | Desktop curl returned 200. Curl from the client namespace could not connect.                                                                                                                 |
| Same-subnet LAN             | Curl and the Android 16 emulator paired and read the Shell over the tagged LAN. The app published a two-Monitor Widget Snapshot.                                                             |
| Different VLAN              | The client on VLAN 128 could not connect. Restoring VLAN 127 restored connectivity.                                                                                                          |
| Firewall blocks port        | Dropping TCP port 47823 in the isolated namespace blocked the client. Removing that rule restored access. The setup guide covers checking the bind address, route and firewall zone.         |
| WireGuard                   | Authenticated curl and the Android 16 app reached the Shell through the kernel tunnel. The handshake was observed, and the firewall blocked direct TCP to the LAN address.                   |
| Desktop asleep              | An Android 16 host retained stale rows when disconnected. The maintainer accepted [LG recovery after unlock](#lg-recovery-after-unlock-on-december-23). No system suspend was recorded.      |
| Shell restart               | An intentional Shell restart brought the listener back. The existing device credential still returned 200.                                                                                   |
| Device revoked              | The revoked credential returned 401 on all four protected GET routes. The Android 16 widget host replaced its rows with **Pair again** after receiving 401, and that action opened QR setup. |
| Expired QR                  | The installed Shell returned 410 for an expired handoff. The Android 16 emulator displayed the expiry notice after the full 120 seconds.                                                     |
| Replayed code               | Reusing a consumed code returned 400. The isolated device list stayed at one entry.                                                                                                          |
| Ninth device                | The GJS auth test returned 409 with a full store. The GJS preferences test verified the eight-device limit in the Mobile tab.                                                                |
| QR contains no device token | The rendered Mobile tab QR decoded to the URL, short-lived Pairing Code, server identity, and version.                                                                                       |
| Monitor disabled or removed | A disabled Monitor was serialized as disabled. Removing all Monitors emptied the Shell response.                                                                                             |
| Monitor hidden from Mobile  | The installed Shell omitted it from `/monitors` and `/usage`, and the detail endpoint returned 404. The Android 16 widget host omitted a hidden row.                                         |
| Widget for 24 hours         | The LG run recorded 13 distinct authentication timestamps. Local health probes failed in two periods. Widget cadence and battery attribution remain open.                                    |
| Android 12 and 16           | All 26 instrumentation tests passed on both emulators. Pixel Launcher on Android 16 displayed the 4×2 widget, retained the configured order, and opened the selected Monitor.                |

## API and logs

The installed Shell returned the following results through curl.

| GET                     | Paired | No credential | Revoked |
| ----------------------- | -----: | ------------: | ------: |
| `/api/v1/health`        |    200 |           200 |     200 |
| `/api/v1/info`          |    200 |           401 |     401 |
| `/api/v1/monitors`      |    200 |           401 |     401 |
| `/api/v1/monitors/{id}` |    200 |           401 |     401 |
| `/api/v1/usage`         |    200 |           401 |     401 |

Revalidating `/usage` with its `ETag` returned 304. A POST to
`/api/v1/refresh` returned 404. The GJS suite exercised the read-only routes
against a fixed snapshot. Separate Node tests count calls to stub Readers
while the extension supplies snapshots to the Mobile controller.

The isolated Shell's captured output contained none of the sampled Pairing
Codes or Mobile Device Tokens. The GJS log probe captures requests with
credentials and verifies the logs omit their headers and values. The snapshot
redaction tests cover Provider paths. The handset log sample is recorded below.

The 24-hour LG window contained 911 GNOME Shell user journal entries. A scan
found no Bearer header, pairing URI, 43-character credential pattern or
common Provider state path. There were no Mobile request log entries in
that sample, so it cannot verify redaction during pairing or request logging.

## Android pairing with the packaged Shell

An Android 16 emulator reached the isolated Shell over ADB reverse to its
loopback listener. An instrumentation probe decoded the rendered Mobile tab
QR image with ZXing and supplied its payload to the Android pairing flow.
The QR contained version, URL, Pairing Code, server ID and server name.

The app displayed the expired QR notice after the full 120-second lifetime.
It exchanged a fresh QR, fetched both Monitors from the real Shell and
published the Widget Snapshot through an AppWidgetHost. The Android device
appeared in the Mobile device list. Revoking it returned the app to QR setup.
The sampled emulator logcat contained no Pairing Code from the run.

A separate Android 16 run placed the emulator in the client network namespace.
The app paired, fetched the Shell snapshot and published a widget on both the
tagged LAN and the WireGuard tunnel. The probes decoded images built from the
Mobile tab's handoff and the production QR encoder. The WireGuard run blocked
direct TCP to the API port on the LAN interface. Both runs exercised application
traffic over the test networks and decoded QR images through instrumentation.

## Physical Android pairing, LAN, and widgets

The LG LM-K520 ran Android 12 (API 31) with the LG launcher. It connected
over Wi-Fi to the Fedora desktop on the same IPv4 subnet. The packaged
extension ran in the desktop's GNOME Shell 51.1 session with **Local
network** enabled and the default TCP port. USB was used for ADB inspection.

The installed app matched the SHA-256 of the signed, R8-optimized test APK
(version `0.1.0`, code `1000`). The phone's camera scanned a QR from the
Mobile tab, the paired device appeared on the desktop, and the device record
showed a successful authenticated request. The app displayed a Monitor
detail screen using the desktop snapshot.

The LG launcher hosted both widgets from the signed APK. The single-Monitor
widget showed usage and reset information. The list widget showed both selected
Monitors with accessible health descriptions and a snapshot timestamp. Tapping
the single-Monitor widget or a list row opened the corresponding Monitor detail.
**Update** advanced the handset's last-use timestamp in the desktop device store.

With the Mobile server briefly disabled, **Update** kept the two cached rows
and marked the list widget's timestamp stale. When the server was re-enabled,
**Update** restored a fresh timestamp with both rows. This run simulated a
desktop connection loss.

The 153-line logcat sample for the app process contained no Bearer token or
pairing URL pattern.

## LG widget cadence and battery

The same LG had both widgets installed. The 24-hour window started at USB
disconnect on December 10, 2026 at 18:00:58 and ended on December 11 at
18:00:58 (Brasilia time, UTC-03:00). The desktop ran the packaged extension
from `dc0071c`. The existing pairing worked after the GNOME session restart.

The collector read the LG's `last-seen-at` and probed `/api/v1/health` on
loopback about once a minute. It started 101 seconds after disconnect.
All 1,439 samples contained a timestamp. The final sample landed at the
deadline, 23 h 58 min 19 s after the first. Consecutive samples were 60 or
61 seconds apart. Only 508 probes (35.3%) returned the expected health
response. The other 931 fell into two groups.

| First and last failed probes (local time) | Failed probes |
| ----------------------------------------- | ------------: |
| Dec 10 19:06:40 to Dec 11 09:42:52        |           877 |
| Dec 11 12:09:54 to 13:02:55               |            54 |

After excluding the pre-disconnect value in the first seven samples, the
collector observed 13 distinct authentication timestamps, from December 10
at 18:09:04 to December 11 at 17:55:21. The 12 intervals ranged from 1 min
4 s to 18 h 36 min 26 s, with a median of 22 min 57 s. Eleven exceeded
15 minutes.

The longest gap included both runs of failed probes. Even during the 146
successful probes between them, the LG's timestamp did not advance.
Loopback health alone cannot establish reachability from the phone.

The Device Store records successful authentication at most once per minute.
Manual and background requests share that timestamp. Android battery history
recorded 18 app job starts within the window. Neither count identifies
successful widget redraws. The emulator tests verified a 15-minute schedule
and manual throttling. The LG run did not establish a steady 15-minute
cadence.

The phone showed 100% on external power at 17:49:28. Android battery
history started a new discharge record at disconnect, also at 100%.
It reached 94% after 23 h 51 min 23 s and stayed there through the 24-hour
mark. USB charging resumed after 24 h 14 min 19 s. ADB read 94% at
18:15:20, 14 min 22 s after the deadline, with USB charging active.

The six percentage points cover the whole phone. Android estimated
0.363 mAh for the app UID over the full discharge record, including the
extra 14 min 19 s. The screen was off for 99.8% of that time. The initial
UID sample predates the discharge record, so it cannot be subtracted from
the final estimate. We preserved battery statistics. Without a matched run
with both widgets removed, their incremental cost remains unknown.

## Checks

- `npm run check:all`, `npm run test:api-contract`, and `npm run pack` passed.
  The check included the GJS Mobile preferences, controller, auth and endpoints.
- `./gradlew lintDebug testDebugUnitTest assembleDebug assembleDebugAndroidTest`
  passed with 53 host unit tests.
- The 26 instrumented tests passed on Android 12 and Android 16, including
  the Android Keystore test. The first Android 12 run failed to find a
  Compose hierarchy for one detail test. The complete suite passed on retry.
- The Android 16 host accepted one manual snapshot update for two taps within
  30 seconds. The host and Shell exercises completed without a crash or ANR.
  The isolated Shell restart was intentional.

## Launcher scope

On December 14, 2026, the maintainer removed Samsung One UI from the v1
acceptance matrix for [#126](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/126).
No Samsung device was available. One UI compatibility is unknown.
The Pixel Launcher result above covers ordering and opening a Monitor.
See the [December 22 LG check](#lg-list-navigation-and-lan-logs-on-december-22)
for the maintainer's TalkBack approval on the physical device.

## LG retest on December 14

An optimized 0.1.3 test build from `905321e` replaced the separately
signed 0.1.2 validation package on Android 12. The app retained its
pairing and showed the Monitor list. The validation device record on
the desktop had a recent authenticated request. The original 0.1.0 app
and its launcher widgets remained separate.

With TalkBack active, directional keyboard input moved the focus outline
to the actions in the diagnostic preview and the Forget server dialog.
Both dialogs were canceled. No report was shared or pairing removed.
The accessibility settings were restored to their initial values.
This checks the visible focus of actions, not speech quality or launcher
gestures. The 156 inspected app log lines contained no pairing URI,
Bearer header or credential-shaped string. No Mobile request entries
were available in the desktop journal for this interval.

The subsequent optimized 0.1.4 validation build includes the widget
changes from `aeb9df8`. The installed test APK matched the archived
0.1.3 build before the update. The new APK had the same signer. The
app reopened the paired list. The original package version and widget
bindings were unchanged. At that point, the launcher still hosted only
the original widgets.

## LG launcher and recovery on December 15

The Android 12 LG launcher listed the original app as **Limites de
Provedores** and **Provider Limits Test** on another page of the widget
picker. Swipe horizontally to find the second entry. The installed test
APK matched the archived 0.1.4 build byte for byte and passed signature
and checksum checks. The original package was still at 0.1.0.

The test app supplied a 3 by 2 list with four Monitors and a 2 by 2
single Monitor widget on separate home screens. Both displayed reading
times. Tapping the single widget and the second row of the list opened
the matching Monitor details in the test package. The Android widget
service reported both bindings under the validation application ID.

With the phone still connected, the desktop Mobile listener was stopped
for 4.1 seconds during a manual list update. The health endpoint was
unreachable during the interruption and responded again after restoration.
Both desktop pairing records remained registered.

- Before the interruption, all four rows had timestamps and no stale
  warning. After the failed read, all four retained their names and times
  and displayed warnings. The list footer and accessibility descriptions
  signaled stale data.
- The single widget retained the first Monitor and its timestamp, with
  a visible warning and stale accessibility description.
- Without another tap, both widgets cleared their warnings within a minute.
  The desktop recorded a new authenticated request from the test app.
  This checks recovery from a stopped listener. The phone stayed online
  and the desktop did not suspend.
- The 33 test app log lines sampled during this exercise contained no
  pairing URI, Bearer header or credential-shaped string. There were no
  Mobile request lines in the desktop journal. The accessibility check
  inspected labels and did not evaluate TalkBack speech or gestures.

## LG network loss and TalkBack on December 15

The LG ran the optimized 0.1.4 test package. Wi-Fi and mobile data were
disabled temporarily. Android reported no active default network. The
initial list still showed the previous reading without a warning. After
tapping **Update** while offline, all four rows and the single widget
kept their Monitor names and reading times. Percentages remained visible.
Each showed a warning and exposed the stale reading and loss of
connectivity in its accessibility description. The list footer also marked the snapshot stale.

Wi-Fi and mobile data were re-enabled after 14.5 seconds. Once Android had a default
network again, both widgets cleared the warnings and offline descriptions
without another tap. The original Wi-Fi, mobile data and airplane mode
settings were verified. The test did not change the refresh schedule,
clear battery statistics or measure battery cost.

With TalkBack enabled, the visible focus outline matched each widget's
outer bounds. Keyboard activation left the expected view, and an injected
horizontal swipe changed the launcher page. The test stopped on each
window change. The initial accessibility settings were restored. These
checks do not establish focus order within the list, reliable activation
by touch or spoken output. The [subsequent LG check](#lg-list-navigation-and-lan-logs-on-december-22)
records the maintainer's assessment.

## LG USB request logging on December 15

A temporary GJS process ran the Remote API from `ba31ac2` on loopback
with in-memory GSettings and an empty Monitor fixture. The LG's Android
shell sent requests over a temporary ADB reverse connection. The health
check, pairing exchange and authenticated info, Monitor list and usage
reads all returned HTTP 200. The process journal contained nine entries,
including the five matching request records. The disposable Pairing Code,
Mobile Device Token, Bearer prefix, authorization header, pairing URI and
selected local path markers were absent. The connection was removed and
the fixture discarded.

The separate Android Client log sample during the network exercise
contained 23 lines and no credential markers. The installed Shell journal
had no Mobile request entries for that interval. The USB exercise used
Android's shell to send HTTP requests. The installed Android Client and
the live LAN listener were outside that exercise.

## LG list navigation and LAN logs on December 22

The LG LM-K520 ran Android 12 and the existing 0.1.4 validation build.
The phone and the Fedora 45 desktop shared an IPv4 subnet. GNOME Shell
51.2 ran the installed 0.5.0 extension with LAN access enabled. The
phone received HTTP 200 from the health endpoint. During a separate
**Update** and detail check, the desktop recorded a new authenticated
read. The Shell process stayed up.

With TalkBack off, ADB taps on each of the four list rows opened the
matching Monitor detail. Returning home restored the list each time.
Each row's accessibility description included its Monitor name, usage,
update time and reset information. The 12-hour descriptions matched
the 24-hour update times on screen after conversion.

In a separate manual TalkBack check, the maintainer confirmed that
focus reached all four rows and **Update**. TalkBack read the full
descriptions, and activating a row opened the correct Monitor detail.
The maintainer approved the launcher check on the LG validation build.

The two Android Client log samples contained 25 and 12 lines. Neither
sample contained a Bearer header, pairing URI, token-shaped value or
the selected Provider path markers. The Shell service journal had no
entries during either sample. These runs cannot establish what the
installed Shell logs for LAN requests.

Two isolated GJS processes ran the installed server modules and the
modules built from `f192a99`, respectively. Each used in-memory settings,
a disposable pairing and loopback. Each journal captured six Mobile
requests with debug logging enabled. Health, pairing, info, Monitors
and usage returned 200. An info request with credentials in the query
and no authorization header returned 401. The request lines contained
only the method, route, status and duration after the log prefix. The
in-memory log checks also verified that the Pairing Code, Mobile Device
Token and test cookie were absent.

## LG recovery after unlock on December 23

The maintainer accepted the LG list widget's automatic recovery for
this round. GNOME Shell recorded an unlock at 10:49 local time. The
kernel reported zero suspends since boot, so this observation covers
recovery after unlock. A physical sleep cycle was unverified.

The LG reached the health endpoint over Wi-Fi at 10:51. At 10:51:56,
all four rows still showed cached percentages and reading times between
00:18 and 00:22. Each row had a visible warning and an accessibility
description indicating stale data.

The desktop recorded an authenticated read at 10:52:45. By 10:52:53,
all four rows showed times between 10:49 and 10:52. Both the visible
warnings and the stale descriptions had cleared without tapping
**Update** or pairing again. The Shell process stayed up.

## Remaining validation

The maintainer deferred the matched battery comparison. If resumed,
follow the [widget trial procedure](widget-trial.md) with continuous
server availability and a matched run without widgets.
Track validated reads, widget submissions and visible updates separately.

The maintainer also deferred physical VPN testing and the LAN journal
capture for this round. The WireGuard result covers the isolated setup.
When resuming the journal check, capture Mobile request lines from the
installed Shell while the Android Client uses the LAN. The isolated
logs do not establish redaction on that path.

Keep [#127](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/127)
open for the deferred work and link the completed evidence from the epic.
