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
server. Android 12 and newer use the device's dynamic colors.

## Build and test

Install JDK 21 and Android SDK Platform 36, Build Tools 36.0.0 and Platform
Tools. Accept the SDK licenses. Set `JAVA_HOME` to the JDK and `ANDROID_HOME` to
the SDK directory. Run the Gradle Wrapper from this directory:

```sh
./gradlew lintDebug testDebugUnitTest assembleDebug
```

To install a debug build on a connected device or emulator:

```sh
"$ANDROID_HOME/platform-tools/adb" install -r app/build/outputs/apk/debug/app-debug.apk
```

Run the Android Keystore test on a connected device or emulator with
`./gradlew connectedDebugAndroidTest`.

The Android GitHub Actions workflow runs the same checks after Android or API
fixture changes and uploads the debug APK.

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

## Versioning

The initial version is `0.1.0` with version code `1`. Both values are in
[app/build.gradle.kts](app/build.gradle.kts). Increment `versionCode` for every
published APK or bundle, and update `versionName` for the release. Local SDK
paths and signing files belong outside version control.
