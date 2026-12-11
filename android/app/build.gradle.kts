plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val releaseVersion = providers.environmentVariable("ANDROID_RELEASE_TAG").orNull?.let { tag ->
    val pattern = Regex("""android-v(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})""")
    val parts = requireNotNull(pattern.matchEntire(tag)) { "Use android-vMAJOR.MINOR.PATCH for Android release tags." }
    val (major, minor, patch) = parts.destructured.toList().map(String::toInt)
    val code = major * 1_000_000L + minor * 1_000 + patch
    require(code in 1..2_100_000_000) { "Android release version is outside the supported versionCode range." }
    tag.removePrefix("android-v") to code.toInt()
}
val keystorePath = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull

fun signingValue(key: String): String =
    requireNotNull(providers.environmentVariable(key).orNull?.takeIf(String::isNotBlank)) {
        "Missing signing environment variable $key."
    }

android {
    namespace = "com.franciscoknebel.providerlimits"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.franciscoknebel.providerlimits"
        minSdk = 26
        targetSdk = 36
        versionCode = releaseVersion?.second ?: 1
        versionName = releaseVersion?.first ?: "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    if (keystorePath != null) {
        signingConfigs.create("androidRelease") {
            storeFile = file(keystorePath)
            storePassword = signingValue("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = signingValue("ANDROID_KEY_ALIAS")
            keyPassword = signingValue("ANDROID_KEY_PASSWORD")
        }
    }

    buildTypes.named("release") {
        isMinifyEnabled = true
        isShrinkResources = true
        proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        signingConfig = signingConfigs.findByName("androidRelease")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    sourceSets["test"].resources.srcDir("../../api/examples")
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.work.runtime)
    implementation(libs.zxing.embedded)
    implementation(libs.zxing.core)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockwebserver)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.work.testing)
}
