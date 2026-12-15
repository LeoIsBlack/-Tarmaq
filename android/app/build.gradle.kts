import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

fun loadProps(name: String): Properties = Properties().apply {
    val file = rootProject.file(name)
    if (file.exists()) file.inputStream().use { load(it) }
}

val versionProps = loadProps("version.properties")
// Ключ подписи создаёт scripts/build-android.mjs; без него собирается только отладочная версия
val keystoreProps = loadProps("keystore.properties")
val hasReleaseKey = keystoreProps.getProperty("storeFile") != null

android {
    namespace = "kz.tarmaq.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "kz.tarmaq.app"
        // Android 7: ниже не бывает WebView (Chromium 111+), на котором работает Tarmaq
        minSdk = 24
        targetSdk = 35
        versionCode = versionProps.getProperty("versionCode", "1").toInt()
        versionName = versionProps.getProperty("versionName", "1.0.0")
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // Без сжатия кода: мост для страницы (@JavascriptInterface) и сканер работают через отражение
            isMinifyEnabled = false
            if (hasReleaseKey) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.11.0")
    // Сканер камерой без сервисов Google: на многих ТСД их нет
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")

    testImplementation("junit:junit:4.13.2")
}
