#!/bin/bash
# Local Android preview on a dedicated Android Virtual Device. No phone targets.
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
avd=Today_Preview
serial=emulator-5580
device() { adb -s "$serial" "$@"; }
matches() { [[ "$(device emu avd name 2>/dev/null | head -1 | tr -d '\r')" == "$avd" ]]; }
adb start-server
if ! device get-state >/dev/null 2>&1; then
  emulator -list-avds | grep -Fxq "$avd" || { echo "Missing $avd"; exit 1; }
  emulator -avd "$avd" -port 5580 -no-boot-anim -no-audio -no-metrics -no-snapshot-save >"${TMPDIR:-/tmp}/today-android-emulator.log" 2>&1 &
fi
for ((i=0;i<120;i++)); do
  if [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; then break; fi
  sleep 2
done
if (( i == 120 )); then echo "Timed out booting $avd"; exit 1; fi
matches || { echo "Expected $avd on $serial"; exit 1; }
if [[ "${1:-}" == --apk ]]; then
  apk=mobile/android/app/build/outputs/apk/debug/app-debug.apk
  [[ -f "$apk" ]] || { echo "Run npm run build:android --prefix mobile first."; exit 1; }
  device install -r "$apk"
elif ! device shell pm path host.exp.exponent | grep -q package:; then
  echo "Install Expo Go for SDK 55 on $avd first."
  exit 1
fi
cleanup() {
  kill "$demo" ${metro:+"$metro"} 2>/dev/null || true
  if matches; then
    device reverse --remove tcp:4190 || true
    device reverse --remove tcp:8097 || true
  fi
}
node --experimental-strip-types scripts/preview.mjs --android &
demo=$!
trap cleanup EXIT
cd mobile
NODE_OPTIONS="--dns-result-order=ipv4first" CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 ./node_modules/.bin/expo start --localhost --go --port 8097 &
metro=$!
for ((i=0;i<60;i++)); do
  kill -0 "$demo" && kill -0 "$metro" || exit 1
  if curl -fsS http://127.0.0.1:8097/status 2>/dev/null | grep -q running; then break; fi
  if (( i == 59 )); then echo "Metro failed to start"; exit 1; fi
  sleep 1
done
kill -0 "$demo" && kill -0 "$metro" || exit 1
device reverse tcp:4190 tcp:4190
device reverse tcp:8097 tcp:8097
if [[ "${1:-}" == --apk ]]; then
  device shell am start -W -n com.alexanderjthomas.today.preview/.MainActivity
else
  device shell am start -W -a android.intent.action.VIEW -d exp://127.0.0.1:8097 -p host.exp.exponent
fi
wait "$metro"
