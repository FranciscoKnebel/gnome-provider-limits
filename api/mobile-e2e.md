# Mobile end-to-end validation

Validation for [#127](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/127) used
`4171123`, the head of the list widget implementation, on December 7, 2026.
The physical device cases are still open.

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
  snapshots and a temporary AppWidgetHost. No physical phone was available.

## Matrix

| Case                        | Result                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extension disabled          | Fresh profile had the server off and no listener. Disabling the extension with the server enabled stopped the listener.                                                                                    |
| Loopback                    | Desktop curl returned 200. Curl from the client namespace could not connect.                                                                                                                               |
| Same-subnet LAN             | Curl and the Android 16 emulator paired and read the Shell over the tagged LAN. The app published a two-Monitor Widget Snapshot.                                                                           |
| Different VLAN              | The client on VLAN 128 could not connect. Restoring VLAN 127 restored connectivity.                                                                                                                        |
| Firewall blocks port        | Dropping TCP port 47823 in the isolated namespace blocked the client. Removing that rule restored access. The setup guide covers checking the bind address, route and firewall zone.                       |
| WireGuard                   | Authenticated curl and the Android 16 app reached the Shell through the kernel tunnel. The handshake was observed, and the firewall blocked direct TCP to the LAN address.                                 |
| Desktop asleep              | Loss of desktop connectivity in an Android 16 host run retained the widget rows and a stale timestamp. Physical suspend and wake remain open.                                                              |
| Shell restart               | An intentional Shell restart brought the listener back. The existing device credential still returned 200.                                                                                                 |
| Device revoked              | The revoked credential returned 401 on all four protected GET routes. The Android 16 widget host replaced its rows with **Pair again** after receiving 401, and that action opened QR setup.               |
| Expired QR                  | The installed Shell returned 410 for an expired handoff. The Android 16 emulator displayed the expiry notice after the full 120 seconds.                                                                   |
| Replayed code               | Reusing a consumed code returned 400. The isolated device list stayed at one entry.                                                                                                                        |
| Ninth device                | The GJS auth test returned 409 with a full store. The GJS preferences test verified the eight-device limit in the Mobile tab.                                                                              |
| QR contains no device token | The rendered Mobile tab QR decoded to the URL, short-lived Pairing Code, server identity, and version.                                                                                                     |
| Monitor disabled or removed | A disabled Monitor was serialized as disabled. Removing all Monitors emptied the Shell response.                                                                                                           |
| Monitor hidden from Mobile  | The installed Shell omitted it from `/monitors` and `/usage`, and the detail endpoint returned 404. The Android 16 widget host omitted a hidden row.                                                       |
| Widget for 24 hours         | Pending. The emulated device verified manual throttling and the 15-minute periodic schedule in tests. Physical Android cadence and battery cost over 24 hours remain open.                                 |
| Android 12 and 16           | All 26 instrumentation tests passed on both emulators. Pixel Launcher on Android 16 displayed the 4×2 widget, retained the configured order, and opened the selected Monitor. Samsung One UI remains open. |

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
against a snapshot with a Provider Refresh counter and verified that the
counter did not advance.

The isolated Shell's captured output contained none of the sampled Pairing
Codes or Mobile Device Tokens. The GJS log probe captures requests with
credentials and verifies the logs omit their headers and values. The snapshot
redaction tests cover Provider paths. Checking desktop `journalctl` and
physical Android logcat during a hardware run remains open.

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

## Remaining device run

Use a physical phone to scan the QR from the Mobile tab over a trusted LAN
and over a VPN. Record the phone model, Android version, launcher, routing and
firewall setup. Suspend and wake the desktop while observing the app and
widget. Use the same paired phone for a 24-hour widget run, recording Android
battery statistics, battery percentage, and widget update times. A matching
run with the widget removed gives a baseline for that phone. Add the results
to #127 and link the completed evidence from the epic.
