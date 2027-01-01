#!/bin/bash
# ARM64 emulator build. Never install or select a connected device here.
set -euo pipefail
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [[ -d /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ]]; then
  export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
fi
export CI=1 NODE_ENV=development EXPO_NO_DOTENV=1
./node_modules/.bin/expo prebuild -p android --no-install
cd android
./gradlew -I ../../scripts/android.gradle :app:assembleDebug -PreactNativeArchitectures=arm64-v8a -PreactNativeDevServerPort=8097 --max-workers=3 --no-daemon
apk=app/build/outputs/apk/debug/app-debug.apk
cp "$apk" "$TODAY_ARTIFACTS/today-debug.apk"
