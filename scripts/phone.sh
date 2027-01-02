#!/bin/bash
# Runs steps on a real iPhone, one a line, such as: printf 'open com.alexanderjthomas.today\nshot home\n' | scripts/phone.sh <name>
# scripts/phone/Steps.swift has every step. Starting Xcode takes over a minute, so give it several cases at once. Pictures and the log go to mobile/artifacts/phone/<name>, which git ignores.
# TODAY_PHONE and APPLE_TEAM_ID are the ones for npm run build:phone. AGENTS.md says how to get them.
set -euo pipefail
umask 077
: "${1:?Name this run}" "${TODAY_PHONE:?Set the iPhone identifier}" "${APPLE_TEAM_ID:?Set the Apple developer team ID}"
[[ "$1" != */* ]] || { echo "Use a name without slashes"; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
steps=$(cat)
[[ "$steps" == *[![:space:]]* ]] || { echo "No steps to run"; exit 1; }
mkdir -p "$here/../mobile/artifacts/phone"
out=$(cd "$here/../mobile/artifacts/phone" && pwd)/$1
mkdir "$out"
work=${TMPDIR:-/tmp}/today-phone-steps
run() { xcodebuild "$@" -destination "id=$TODAY_PHONE" > "$out/log.txt" 2>&1; }
# Its name changes with Xcode.
rm -f "$work"/Build/Products/*.xctestrun
status=0
run build-for-testing -project "$here/phone/Phone.xcodeproj" -scheme Phone -derivedDataPath "$work" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" || status=$?
if ((!status)); then
  plan=$(ls "$work"/Build/Products/*.xctestrun)
  # With this entry, Xcode tries an install that only Apple's own phones allow.
  plutil -remove TestConfigurations.0.TestTargets.0.DSTROOTPath "$plan"
  # Without the last option, Xcode spends minutes after a failed step on a report that nothing reads.
  TEST_RUNNER_STEPS=$steps TEST_RUNNER_STEPS_LIMIT=${STEPS_LIMIT:-} run test-without-building -xctestrun "$plan" -resultBundlePath "$out/run.xcresult" \
    -collect-test-diagnostics never || status=$?
fi
# Only Xcode's own errors: the log also holds what was on the screen.
grep -E '^(/.*: |xcodebuild: )?error: ' "$out/log.txt" | sort -u | head -5 | sed "s/$TODAY_PHONE/<phone>/g; s/$APPLE_TEAM_ID/<team>/g" || true
[[ -d "$out/run.xcresult" ]] || exit $status
xcrun xcresulttool export attachments --path "$out/run.xcresult" --output-path "$out" > /dev/null
# Give the pictures the names from the steps.
node -e '
const fs = require("fs"), path = require("path"), out = process.argv[1];
for (const test of JSON.parse(fs.readFileSync(path.join(out, "manifest.json"))))
  for (const { exportedFileName, suggestedHumanReadableName } of test.attachments) {
    const name = suggestedHumanReadableName.replace(/_\d+_[0-9A-F-]{36}(\.\w+)$/, "$1");
    fs.renameSync(path.join(out, exportedFileName), path.join(out, name));
    if (name.endsWith(".png")) console.log(path.join(out, name));
  }' "$out"
exit $status
