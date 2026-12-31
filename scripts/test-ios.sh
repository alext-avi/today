#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
if command -v brew >/dev/null && [[ -d "$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home" ]]; then
  export JAVA_HOME="$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
# --preview: demo data. --local: your own Worker on localhost:8787, with test people.
mode=${1:-}
if [[ -n "$mode" && "$mode" != --preview && "$mode" != --local ]]; then echo "Use --preview, --local or no option."; exit 1; fi
if [[ -z "$mode" ]]; then maestro --version; fi
runtime=$(xcrun simctl list runtimes -j | node -e 'const list=JSON.parse(require("fs").readFileSync(0)).runtimes.filter(r=>r.isAvailable&&r.identifier.includes("SimRuntime.iOS-"));console.log(list.at(-1)?.identifier||"")')
if [[ -z "$runtime" ]]; then echo "Install iOS with xcodebuild -downloadPlatform iOS first."; exit 1; fi
out="${TODAY_ARTIFACTS:?Run npm run test:ios or npm run simulator}/native"
mkdir -p "$out"
if [[ "$mode" == --local ]] && ! curl -fsS http://localhost:8787/health >/dev/null; then echo "Start the local Worker with npm run dev first."; exit 1; fi
if [[ ! -e mobile/ios/Today.xcodeproj/project.pbxproj ]]; then (cd mobile && CI=1 npx expo prebuild -p ios --no-install); fi
(cd mobile/ios && pod install > "$out/pods.log" 2>&1) || { tail -20 "$out/pods.log"; exit 1; }
export EXPO_PUBLIC_SERVER="http://127.0.0.1:4187"
name="Today Preview"
start=(node --experimental-strip-types scripts/preview.mjs --simulator)
hint="Choose Open demo diary on first launch."
if [[ "$mode" == --preview ]]; then
  export EXPO_PUBLIC_SERVER="http://127.0.0.1:4189"
elif [[ "$mode" == --local ]]; then
  export EXPO_PUBLIC_SERVER="http://localhost:8787"
  name="Today Local"
  start=(npm run test-login)
  hint="Choose Sign in as Test One."
fi
# Keep each archive independent of simultaneous builds in other worktrees.
derived=$(mktemp -d "${TMPDIR:-/tmp}/today-xcode.XXXXXXXX")
trap 'rm -rf "$derived"' EXIT
xcodebuild -workspace mobile/ios/Today.xcworkspace -scheme Today -configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath "$derived" ARCHS="$(uname -m)" ONLY_ACTIVE_ARCH=YES CURRENT_PROJECT_VERSION="${TODAY_BUNDLE_VERSION:-1}" CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES build > "$out/build.log" 2>&1 || { grep -E 'error:|BUILD FAILED' "$out/build.log" | tail -25; exit 1; }
app="$derived/Build/Products/Release-iphonesimulator/Today.app"
bash scripts/archive-ios.sh "$app"
test -d "$app/PlugIns/TodayWidget.appex"
test -d "$app/Watch/TodayWatch.app/PlugIns/TodayComplications.appex"
test -f "$app/Metadata.appintents/extract.actionsdata"
if [[ -n "$mode" ]]; then
  device=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices[process.argv[1]]; console.log(d?.find(v=>v.name===process.argv[2])?.udid||"")' "$runtime" "$name")
  if [[ -z "$device" ]]; then device=$(xcrun simctl create "$name" com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro "$runtime"); fi
  "${start[@]}" &
  server=$!
  trap 'rm -rf "$derived"; kill "$server" 2>/dev/null || true' EXIT
  xcrun simctl bootstatus "$device" -b
  kill -0 "$server"
  xcrun simctl install "$device" "$app"
  # Only touch a watch explicitly paired with the preview phone.
  watch=$(xcrun simctl list pairs -j | node -e 'const pairs=Object.values(JSON.parse(require("fs").readFileSync(0)).pairs);console.log(pairs.find(p=>p.phone?.udid===process.argv[1] && !p.state?.includes("inactive"))?.watch?.udid || "")' "$device")
  if [[ -n "$watch" ]]; then
    xcrun simctl bootstatus "$watch" -b
    xcrun simctl install "$watch" "$app/Watch/TodayWatch.app"
    xcrun simctl launch --terminate-running-process "$watch" com.alexanderjthomas.today.watchkitapp
  fi
  xcrun simctl launch --terminate-running-process "$device" com.alexanderjthomas.today
  open -a Simulator --args -CurrentDeviceUDID "$device"
  echo "$name is running. $hint Press Ctrl+C to stop its server."
  wait "$server"
  exit 0
fi
# This flow owns a fresh simulator, never a physical phone or an existing simulator.
device=$(xcrun simctl create "Today UI $$" com.apple.CoreSimulator.SimDeviceType.iPhone-16 "$runtime")
cleanup() {
  rm -rf "$derived"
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
# A new simulator stays busy long after it has started. On a slower Mac it then
# loses taps and typed letters. Wait until its processes, which all belong to its
# own launchd_sim, use less than 40% of one core for 20 seconds. Settled is near 0.
launchd=$(pgrep -f "^launchd_sim .*$device") || { echo "The new simulator isn't running."; exit 1; }
quiet=0
for ((begun = SECONDS; quiet < 4; )); do
  if ((SECONDS - begun > 900)); then echo "The new simulator is still busy after 15 minutes. Close other programs and try again."; exit 1; fi
  sleep 5
  kill -0 "$launchd" || { echo "The new simulator stopped."; exit 1; }
  used=$(ps -axo ppid=,%cpu= | awk -v p="$launchd" '$1 == p { n += $2 } END { print int(n) }')
  if ((used < 40)); then quiet=$((quiet + 1)); else quiet=0; fi
done
echo "The simulator settled in $((SECONDS - begun)) seconds."
cd "$out"
maestro --device "$device" test --test-output-dir "$out" "$root/mobile/.maestro/diary.yaml"
# Exercise the same Swift payloads on the simulator without requiring a microphone.
xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios16.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -parse-as-library \
  "$root/mobile/targets/widget/_shared/Pace.swift" \
  "$root/mobile/targets/watch/_shared/VoiceMeals.swift" "$root/test/VoiceSmoke.swift" -o "$out/VoiceSmoke"
xcrun simctl spawn "$device" "$out/VoiceSmoke"
# What the phone counts as activity, with made-up workouts.
xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios16.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -parse-as-library \
  "$root/mobile/modules/today/ios/DayActivity.swift" "$root/test/ActivitySmoke.swift" -o "$out/ActivitySmoke"
xcrun simctl spawn "$device" "$out/ActivitySmoke"
# The widget and Watch choose their message from this shared summary.
xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -parse-as-library \
  "$root/mobile/targets/widget/_shared/Pace.swift" "$root/test/SummarySmoke.swift" -o "$out/SummarySmoke"
xcrun simctl spawn "$device" "$out/SummarySmoke"
