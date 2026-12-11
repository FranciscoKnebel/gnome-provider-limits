# Provider Limits for Android

The Android Client is a single Kotlin and Jetpack Compose application module
with package and application ID `com.franciscoknebel.providerlimits`. The minimum
SDK is 26. The compile and target SDK are 36.

To pair, open **Mobile** in the extension preferences, enable the server and
generate a QR. Tap **Scan QR code** in the app, allow camera access, and confirm
the desktop address. Use a trusted LAN or a VPN. After pairing, the app opens
the Monitor list. The phone fetches the desktop's existing snapshot while the
app is visible. Pull down to fetch the latest snapshot. A fetch reads the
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

For opt-in, device-side scheduling and submission evidence, see the
[widget trial procedure](../api/widget-trial.md). It adds no timer or worker.

## Build and test

Install JDK 21 and Android SDK Platform 36, Build Tools 36.0.0 and Platform
Tools. Accept the SDK licenses. Set `JAVA_HOME` to the JDK and `ANDROID_HOME` to
the SDK directory. Run the Gradle Wrapper from this directory:

```sh
./gradlew lintDebug testDebugUnitTest assembleDebug assembleDebugAndroidTest
```

To install a debug build on a connected device or emulator:

```sh
"$ANDROID_HOME/platform-tools/adb" install -r app/build/outputs/apk/debug/app-debug.apk
```

Run the Android Keystore test on a connected device or emulator with
`./gradlew connectedDebugAndroidTest`.

After Android or API fixture changes, GitHub Actions runs lint and unit tests,
builds the debug and optimized APKs, compiles the instrumentation tests and
uploads the debug APK. Run the instrumentation suite on a device or emulator.

The Remote API tests use the shared JSON examples under
[api/examples](../api/examples) directly as test resources. MockWebServer
exercises the six operations without contacting a desktop or Provider.
The client sends requests to the origin selected during pairing. It disables
HTTP redirects, HTTP proxies and automatic connection retries. A device
token is read per authenticated request through the token source interface.
The app stores the token as an AES-GCM blob in DataStore, with the key held in
Android Keystore. The pairing record is excluded from cloud backup and device
transfer. A 401 clears the matching pairing and returns to Setup.

The most recent usage snapshot is saved locally for offline viewing, up to
512 KiB. It is marked stale until revalidated. The cache is tied to the paired
device and the app version and is removed when the pairing changes or the
server is forgotten. The Monitor list shows a saved summary while the detail
request is in progress.

## Release and install

The first distribution channel is APK sideload through GitHub Releases.
After end-to-end validation, tag a commit on `main` as
`android-vMAJOR.MINOR.PATCH`. The tag provides the version shown in Settings
and the version code `MAJOR * 1000000 + MINOR * 1000 + PATCH`.
Use minor and patch values below 1000. The workflow runs debug checks,
builds the optimized and signed APK, verifies the signature, and publishes
the APK with its SHA-256 checksum.

Keep a backup of the signing keystore so users can install updates over the
existing release. Configure these repository Actions secrets:

- `ANDROID_KEYSTORE_BASE64` contains the base64-encoded keystore file.
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`
  unlock the keystore and key.

For a local signed build, set `ANDROID_KEYSTORE_PATH` to the keystore file,
set the three signing variables above, and set `ANDROID_RELEASE_TAG` to the
intended tag. Run `./gradlew assembleRelease` from this directory. Store
signing files and credentials outside version control.

Download the APK and its matching `.sha256` file to the same directory and
run `sha256sum --check provider-limits-android-0.1.0.apk.sha256`, substituting
the version you downloaded. Install the APK on the device or run
`adb install -r provider-limits-android-0.1.0.apk`. Uninstall a debug build
first if it uses a different key. Uninstalling clears the pairing.
