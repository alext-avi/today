#!/bin/bash
# Only run against an open, freshly seeded emulator.
set -euo pipefail
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [[ -d /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ]]; then
  export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
  export PATH="$JAVA_HOME/bin:$PATH"
fi
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
device=emulator-5580
[[ "$(adb -s "$device" emu avd name | head -1 | tr -d '\r')" == Today_Preview ]] || {
  echo "Start Today_Preview and open the demo diary first."
  exit 1
}
client=host.exp.exponent
if [[ "${1:-}" == --apk ]]; then client=com.alexanderjthomas.today.preview; fi
if ! adb -s "$device" shell dumpsys window | grep 'mCurrentFocus=' | grep -F "$client/" >/dev/null; then
  echo "Open the Today demo in $client first."
  exit 1
fi
flow="$PWD/.maestro/android-preview.yaml"
out="$TODAY_ARTIFACTS/native/android"
mkdir -p "$out"
cd "$out"
maestro --device "$device" test -e CLIENT="$client" --test-output-dir "$out" "$flow" 2>&1 | tee maestro.log
