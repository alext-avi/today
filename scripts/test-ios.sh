#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
if command -v brew >/dev/null && [[ -d "$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home" ]]; then
  export JAVA_HOME="$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
maestro --version
runtime=$(xcrun simctl list runtimes -j | node -e 'const list=JSON.parse(require("fs").readFileSync(0)).runtimes.filter(r=>r.isAvailable&&r.identifier.includes("SimRuntime.iOS-"));console.log(list.at(-1)?.identifier||"")')
if [[ -z "$runtime" ]]; then echo "Install iOS with xcodebuild -downloadPlatform iOS first."; exit 1; fi
mkdir -p mobile/test-results/native
out="$root/mobile/test-results/native"
if [[ ! -e mobile/ios/Today.xcworkspace ]]; then (cd mobile && CI=1 npx expo prebuild -p ios --no-install); fi
(cd mobile/ios && pod install > "$out/pods.log" 2>&1) || { tail -20 "$out/pods.log"; exit 1; }
export EXPO_PUBLIC_SERVER="http://127.0.0.1:4187"
derived="$HOME/Library/Developer/Xcode/DerivedData/Today-UITests"
xcodebuild -workspace mobile/ios/Today.xcworkspace -scheme Today -configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath "$derived" ARCHS="$(uname -m)" ONLY_ACTIVE_ARCH=YES CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES build > "$out/build.log" 2>&1 || { grep -E 'error:|BUILD FAILED' "$out/build.log" | tail -25; exit 1; }
app="$derived/Build/Products/Release-iphonesimulator/Today.app"
test -d "$app/PlugIns/TodayWidget.appex"
# This flow owns a fresh simulator, never a physical phone or an existing simulator.
device=$(xcrun simctl create "Today UI $$" com.apple.CoreSimulator.SimDeviceType.iPhone-16 "$runtime")
cleanup() {
  if [[ -n "${server:-}" ]]; then kill "$server" 2>/dev/null || true; fi
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
node --experimental-strip-types scripts/preview.mjs --empty > "$out/server.log" 2>&1 &
server=$!
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
kill -0 "$server"
xcrun simctl install "$device" "$app"
cd "$out"
maestro --device "$device" test --test-output-dir "$out" "$root/mobile/.maestro/diary.yaml"
