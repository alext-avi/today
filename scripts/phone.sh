#!/bin/bash
# Runs steps on a real iPhone, such as: printf 'open com.alexanderjthomas.today\nshot home\n' | scripts/phone.sh out
# The steps are in scripts/phone/Steps.swift. Pictures and the log go to a new folder that you name.
# TODAY_PHONE and APPLE_TEAM_ID are the ones for npm run build:phone. One job at a time uses the phone.
set -euo pipefail
[[ -n "${TODAY_PHONE:-}" || ! -f ~/.config/today/phone.env ]] || . ~/.config/today/phone.env
: "${1:?Name a folder for the pictures}" "${TODAY_PHONE:?Set the iPhone identifier}" "${APPLE_TEAM_ID:?Set the Apple developer team ID}"
here=$(cd "$(dirname "$0")" && pwd)
lock=$HOME/ticket-runner/phone.lock
if [[ -z "${PHONE_LOCKED:-}" && -d "$(dirname "$lock")" ]]; then PHONE_LOCKED=1 exec lockf -k -t 900 "$lock" "$0" "$@"; fi
mkdir "$1"
out=$(cd "$1" && pwd)
work=${TMPDIR:-/tmp}/today-phone-steps
run() { xcodebuild "$@" -destination "id=$TODAY_PHONE" > "$out/log.txt" 2>&1; }
steps=$(cat)
status=0
run build-for-testing -project "$here/phone/Phone.xcodeproj" -scheme Phone -derivedDataPath "$work" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" || status=$?
if ((!status)); then
  plan=$(ls "$work"/Build/Products/*.xctestrun)
  # With this entry, Xcode tries an install that only Apple's own phones allow.
  plutil -remove TestConfigurations.0.TestTargets.0.DSTROOTPath "$plan"
  TEST_RUNNER_STEPS=$steps run test-without-building -xctestrun "$plan" -resultBundlePath "$out/run.xcresult" || status=$?
fi
grep -E 'error:|Steps.swift:[0-9]+' "$out/log.txt" | sort -u | head -5 || true
xcrun xcresulttool export attachments --path "$out/run.xcresult" --output-path "$out" > /dev/null || true
# Give the pictures the names from the steps.
node -e '
const fs=require("fs"),p=require("path"),d=process.argv[1],m=p.join(d,"manifest.json");
if(fs.existsSync(m))for(const t of JSON.parse(fs.readFileSync(m)))for(const a of t.attachments){const n=a.suggestedHumanReadableName.replace(/_\d+_[0-9A-F-]{36}(\.\w+)$/,"$1");fs.renameSync(p.join(d,a.exportedFileName),p.join(d,n));if(n.endsWith(".png"))console.log(p.join(d,n))}' "$out"
exit $status
