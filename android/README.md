# Provider Limits for Android

The Android Client is a single Kotlin and Jetpack Compose application module
with package and application ID `com.franciscoknebel.providerlimits`. The minimum
SDK is 26. The compile and target SDK are 36.

The initial app opens on Setup and includes placeholder Monitor list and detail
screens. Settings can switch between System, Light and Dark. Android 12 and
newer use the device's dynamic colors. Pairing and widgets arrive in subsequent
changes.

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

The Android GitHub Actions workflow runs the same checks after Android or API
fixture changes and uploads the debug APK.

The Remote API tests use the shared JSON examples under
[api/examples](../api/examples) directly as test resources. MockWebServer
exercises the six operations without contacting a desktop or Provider.
The client sends requests to the origin selected during pairing. It disables
HTTP redirects, HTTP proxies and automatic connection retries. A device
token is read per authenticated request through the token source interface.
The secure store and pairing UI are added in the next stack layer.

## Versioning

The initial version is `0.1.0` with version code `1`. Both values are in
[app/build.gradle.kts](app/build.gradle.kts). Increment `versionCode` for every
published APK or bundle, and update `versionName` for the release. Local SDK
paths and signing files belong outside version control.
