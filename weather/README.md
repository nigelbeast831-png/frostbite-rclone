# Fairweather

Android weather app (Android 8+). The interface is in `app/src/main/assets`; `MainActivity.java` hosts it and handles location, insets and the back button.

The home screen widget is `WeatherWidget` (views and taps), `WidgetArt` (drawing) and `WidgetJob` (hourly refresh). `./gradlew testDebugUnitTest` renders it to `app/build/widget`.

Build with Android Studio, or `./gradlew assembleDebug` with the Android SDK installed. The APK lands in `app/build/outputs/apk/debug/`.

Data: [Open-Meteo](https://open-meteo.com/), free for non-commercial use, no API key.
