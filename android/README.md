# Provider Limits for Android

The Android Client is a single Kotlin and Jetpack Compose application module
with package and application ID `com.franciscoknebel.providerlimits`. The minimum
SDK is 26. The compile and target SDK are 36.

To [pair a phone](../api/remote-monitoring.md#enable-the-server-and-check-the-address),
use a trusted LAN or restrict access to a VPN. Open **Mobile** in the extension
preferences. Turn off **Show on mobile** for any Monitor you want to keep
private. All Monitors are shared by default with every paired device.

Turn on **Enable Mobile server** and set **Network scope** to **Local
network**. Under **Pairing address**, select the desktop IPv4 address
the phone can reach. Choose **Generate pairing QR**. Tap **Scan QR code** in
the app, allow camera access and confirm the desktop address.

After pairing, the app opens the Monitor list. The phone fetches the desktop's
existing snapshot while the app is visible. Pull down to fetch the latest snapshot. A fetch reads the
Remote API and does not start a Provider Refresh.

Settings can switch between System, Light and Dark, re-pair, or forget the
server. Forgetting clears the local pairing, cached snapshot and widget
associations. Existing widgets return to setup. Revoke the device separately
in the desktop Mobile tab. Android 12 and newer use dynamic colors.

## Home screen widgets

The single and list widgets use XML RemoteViews. They share one WorkManager
schedule and read the same Widget Snapshot. The list uses a scrolling
collection on Android 12 and later. Older hosts page through the rows that fit at a
time with **Next**. Paging updates the local view without a network request.
Each row carries its own update time and cache state. The reset label uses
an absolute time and changes to **Reset due** on the next render after the
boundary. The detail screen provides the live countdown. This avoids adding
a timer or changing the background schedule. See the
[widget guide](../api/remote-monitoring.md#add-a-home-screen-widget).

Restoring an existing pairing on process startup restores periodic work.
Only an explicit trigger or a change in pairing requests an immediate read.
The shared 30-second manual cooldown survives process restarts.

For opt-in, device-side scheduling and submission evidence, see the
[widget trial procedure](../api/widget-trial.md). It adds no timer or worker.

## Build and test

Install JDK 21 and Android SDK Platform 36, Build Tools 36.0.0 and Platform
Tools. Accept the SDK licenses. Set `JAVA_HOME` to the JDK and `ANDROID_HOME` to
the SDK directory. Run the Gradle Wrapper from this directory:

```sh
./gradlew lintDebug testDebugUnitTest assembleDebug assembleDebugAndroidTest
```

Use a disposable emulator for debug builds. Keep any existing signed
installation on the phone. With only the test emulator running, use:

```sh
"$ANDROID_HOME/platform-tools/adb" -e install -r app/build/outputs/apk/debug/app-debug.apk
```

Run `./gradlew connectedDebugAndroidTest` with only the intended test
emulator connected. This suite installs the debug app and test APKs.

After Android or API fixture changes, GitHub Actions runs lint and unit tests,
builds the debug and optimized APKs, compiles the instrumentation tests and
uploads the debug APK. It signs temporary copies of the optimized build with
two disposable keys and exercises the release checks without production
credentials. To repeat this test locally, use Python 3.11 or newer.

```sh
ANDROID_RELEASE_TAG=android-v0.1.0 ./gradlew assembleRelease
TEST_RELEASE_APK=app/build/outputs/apk/release/app-release-unsigned.apk python3 -B tools/test_check_apk.py -v
```

Leave the signing environment unset for this rehearsal. The version is an
input to Gradle. This command does not create a Git tag or publish an APK.

The Remote API tests use the shared JSON examples under
[api/examples](../api/examples) directly as test resources. MockWebServer
exercises the six operations without contacting a desktop or Provider.

`SnapshotRepository` makes all Remote API calls. After confirmation,
`PairingManager` asks the repository to exchange the Pairing Code at the
scanned origin. The exchange has no access to a saved Mobile Device Token.
The manager checks the returned server ID before replacing the pairing.
Each authenticated read obtains the token for that paired server. A
missing or malformed token stops the request locally.

The client disables HTTP redirects, HTTP proxies and automatic connection
retries. It closes idle connections so a socket closed by the desktop
between polls cannot break the next read. This adds connection setup to
sequential reads and leaves the polling interval unchanged.

The app stores the token as an AES-GCM blob in DataStore, with the key held in
Android Keystore. The pairing record is excluded from cloud backup and device
transfer. A 401 clears the matching pairing and returns to Setup.

The most recent usage snapshot is saved locally for offline viewing, up to
512 KiB including metadata. It is marked stale until revalidated. Larger
responses can appear in the app, but both widgets show a size warning
instead of a previous reading. Turn off **Show on mobile** for some
Monitors and refresh to save a smaller snapshot.

The cache is tied to the paired device and the app version. Changing the
pairing or forgetting the server removes the saved snapshot. When opening a Monitor, the detail screen can show
the saved list summary until the detail arrives. Each reading uses the clock
offset from its own response. If the desktop omits the update time, a cached
reading shows when the phone received it. A failed detail refresh, including
HTTP 409, keeps that reading marked as cached even if the list has refreshed.

### Test the Next button through the Android widget service

On Android 8 through 11, the widget service merges a page change into
the existing RemoteViews. Applying the change directly to a test view
can miss a failure in that step. The optional host test clicks **Next**
and waits for the system to deliver each page, including the wrap back
to the first page.

Use one disposable emulator on API 26 through 30 with no saved pairing
or widgets. Build the debug and instrumentation APKs as described above.
The following commands temporarily grant the test installation permission
to bind a widget. The app does not request this permission in its manifest.

```sh
(
  set -e
  adb="$ANDROID_HOME/platform-tools/adb"
  app=com.franciscoknebel.providerlimits
  "$adb" -e install -r -t app/build/outputs/apk/debug/app-debug.apk
  "$adb" -e install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
  trap '"$adb" -e shell appwidget revokebind --package "$app" --user 0' EXIT
  "$adb" -e shell appwidget grantbind --package "$app" --user 0
  "$adb" -e shell am instrument -w -e widgetHost true \
    -e class "$app.widgets.MonitorListWidgetTest#legacyNextAdvancesThroughTheWidgetService" \
    "$app.test/androidx.test.runner.AndroidJUnitRunner"
)
```

Expect `OK (1 test)`. The regular suite still checks row order and launch
destinations without binding a widget.

## Release and install

The first distribution channel is APK sideload through GitHub Releases.
After end-to-end validation, tag a commit on `main` as
`android-vMAJOR.MINOR.PATCH`. The tag provides the version shown in Settings
and the version code `MAJOR * 1000000 + MINOR * 1000 + PATCH`.
Use minor and patch values below 1000. The workflow runs debug checks,
builds the optimized and signed APK, then verifies the package, signature,
version and checksum before publication.

Keep a backup of the signing keystore so users can install updates over the
existing release. Configure these repository Actions secrets:

- `ANDROID_KEYSTORE_BASE64` contains the base64-encoded keystore file.
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`
  unlock the keystore and key.

For a local signed build, set `ANDROID_KEYSTORE_PATH` to the keystore file,
set the three signing variables above, and set `ANDROID_RELEASE_TAG` to the
intended tag. Run `./gradlew assembleRelease` from this directory. Store
signing files and credentials outside version control.

### Verify a download or upgrade

Download the APK and its matching `.apk.sha256` file from the trusted
release to the same directory. From `android/`, use Python 3.11 or newer
and the SDK and JDK above. Substitute the downloaded version and path.

```sh
apk=/path/to/provider-limits-android-0.1.0.apk
python3 -B tools/check_apk.py "$apk" --tag android-v0.1.0
```

This checks the exact filename and SHA-256, the APK signature, application ID,
non-debuggable build, version name and version code. The checksum guards
against transfer errors. It cannot authenticate the source of both files.

For an **existing installation**, connect one authorized USB device and run
the extra comparison before touching the installed app.

```sh
python3 -B tools/check_apk.py "$apk" --tag android-v0.1.0 --usb
```

The USB check reads the Android API level and copies only the installed
base APK to a private temporary directory. It compares the signing
certificate and rejects downgrades or an unsupported API level. It requires
a single signer and a standalone APK. Split packages and key rotation need
separate review. The tool never installs an app, reads app data, changes
widgets or resets statistics. Android makes the final installation decision.

If any check fails, keep the existing installation and obtain a compatible
build. Uninstalling erases pairing, cached readings and widget associations.
After successful checks, use the Android installer to apply the update.
