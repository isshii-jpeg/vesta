plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.matchup.player"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.matchup.player"
        // RK3566 サイネージは Android 11 (API 30)。最低を 26 にしておけば余裕
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    // AOSP ベースのサイネージ機は PackageInstaller が v2/v3 単独で
    // 「解析エラー」を出すことがあるため、debug でも v1 (JAR) 署名を残す
    signingConfigs {
        getByName("debug") {
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
    implementation(libs.androidx.core.ktx)
}
