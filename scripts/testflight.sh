#!/bin/bash
# GitHub's TestFlight build, on two machines. The first runs packages from npm and
# CocoaPods and never holds Apple's key. The second holds it and runs none of them.
set -euo pipefail
: "${ARCHIVE_PASSWORD:?Set the password that protects the build between the two jobs}"
sealed="${SEALED:?Set the path of the encrypted build}"
# Check every setting before the trap. In macOS's bash a missing one would pass after it.
if [[ "$1" == build ]]; then
  : "${TODAY_BUNDLE_VERSION:?Run scripts/build.mjs first}" "${TODAY_ARTIFACTS:?}"
  : "${EXPO_PUBLIC_SERVER:?Set the public Worker origin}"
else
  : "${APPLE_TEAM_ID:?}" "${APP_STORE_KEY:?}" "${APP_STORE_KEY_ID:?}" "${APP_STORE_ISSUER_ID:?}"
fi
# The build gets a folder of its own, so nothing in it can point at the key.
work=$(mktemp -d) private=$(mktemp -d)
trap 'rm -rf "$work" "$private"' EXIT
archive="$work/Today.xcarchive"
app="$archive/Products/Applications/Today.app"
seal() { openssl enc "$@" -aes-256-cbc -pbkdf2 -iter 600000 -pass env:ARCHIVE_PASSWORD; }

if [[ "$1" == build ]]; then
  [[ "$EXPO_PUBLIC_SERVER" =~ ^https://[a-z0-9.-]+$ ]] || {
    echo "The server must be an https address without a path."; exit 1; }
  export EXPO_NO_DOTENV=1
  CI=1 npx expo prebuild -p ios --no-install
  (cd ios && pod install)
  # Signing here would make a new development certificate on every run.
  # Apple refuses a build number it has seen, so each attempt gets its own.
  xcodebuild -workspace ios/Today.xcworkspace -scheme Today -configuration Release \
    -destination 'generic/platform=iOS' -archivePath "$archive" \
    CURRENT_PROJECT_VERSION="$TODAY_BUNDLE_VERSION.${GITHUB_RUN_ATTEMPT:-1}" CODE_SIGNING_ALLOWED=NO \
    archive > "$TODAY_ARTIFACTS/build.log" 2>&1 || { grep "error:" "$TODAY_ARTIFACTS/build.log" | tail -10; exit 1; }
  # The export reads each part's permissions from its signature, so give it one. Innermost first.
  sign() { codesign --force --sign - --generate-entitlement-der ${2:+--entitlements "$2"} "$1"; }
  for framework in "$app"/Frameworks/*; do sign "$framework"; done
  sign "$app/Watch/TodayWatch.app/PlugIns/TodayComplications.appex" targets/watchface/generated.entitlements
  sign "$app/Watch/TodayWatch.app" targets/watch/generated.entitlements
  sign "$app/PlugIns/TodayWidget.appex" targets/widget/generated.entitlements
  sign "$app" ios/Today/Today.entitlements
  node ../scripts/check-release.mjs "$app"
  tar -czf - -C "$work" Today.xcarchive | seal -out "$sealed"
  exit
fi

seal -d -in "$sealed" | tar -xpzf - -C "$work"
printf '%s\n' "$APP_STORE_KEY" > "$private/key.p8"
unset APP_STORE_KEY
plutil -convert xml1 -o "$private/export.plist" - <<JSON
{ "method": "app-store-connect", "destination": "export", "signingStyle": "automatic",
  "teamID": "$APPLE_TEAM_ID", "manageAppVersionAndBuildNumber": false,
  "testFlightInternalTestingOnly": true }
JSON
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$private/out" \
  -exportOptionsPlist "$private/export.plist" -allowProvisioningUpdates \
  -authenticationKeyPath "$private/key.p8" -authenticationKeyID "$APP_STORE_KEY_ID" \
  -authenticationKeyIssuerID "$APP_STORE_ISSUER_ID"
ditto -x -k "$private/out/Today.ipa" "$private/app"
node scripts/check-release.mjs "$private/app/Payload/Today.app"
node scripts/check-signing.mjs "$app" "$private/app/Payload/Today.app"
xcrun altool --upload-app -t ios -f "$private/out/Today.ipa" --api-key "$APP_STORE_KEY_ID" \
  --api-issuer "$APP_STORE_ISSUER_ID" --p8-file-path "$private/key.p8"
