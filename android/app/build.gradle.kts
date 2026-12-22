plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Each CI build gets a higher version code, so a new APK installs over the old one (data kept).
val runNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "app.pithos.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.pithos.android"
        minSdk = 28
        targetSdk = 35
        versionCode = runNumber
        versionName = "1.0.$runNumber"
    }

    // A fixed key, so every update can be installed over the previous one without losing data.
    signingConfigs {
        create("release") {
            storeFile = file("../signing/pithos.jks")
            storePassword = "pithos-android"
            keyAlias = "pithos"
            keyPassword = "pithos-android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.health.connect:connect-client:1.1.0-alpha10")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
