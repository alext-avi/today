#!/bin/bash
# GitHub's TestFlight build, on two machines. The first runs packages from npm and
# CocoaPods and never holds Apple's key. The second holds it and runs none of them.
# Usage: testflight.sh build|upload <file that carries the app between them>
set -euo pipefail
passed="${2:?Name the file that carries the app}"
# Check every setting before the trap. In macOS's bash a missing one would pass after it.
if [[ "$1" == build ]]; then
  : "${TODAY_BUNDLE_VERSION:?Run scripts/build.mjs first}" "${TODAY_ARTIFACTS:?}"
else
  : "${APPLE_TEAM_ID:?}" "${APP_STORE_KEY:?}" "${APP_STORE_KEY_ID:?}" "${APP_STORE_ISSUER_ID:?}"
fi
# The build and the signed app get folders of their own, away from the key.
work=$(mktemp -d) private=$(mktemp -d) signed=$(mktemp -d)
trap 'rm -rf "$work" "$private" "$signed"' EXIT
archive="$work/Today.xcarchive"
app="$archive/Products/Applications/Today.app"

if [[ "$1" == build ]]; then
  EXPO_PUBLIC_SERVER=$(bash ../scripts/phone-server.sh)
  export EXPO_PUBLIC_SERVER
  [[ "$EXPO_PUBLIC_SERVER" =~ ^https://[a-z0-9.-]+$ ]] || {
    echo "The server must be an https address without a path."; exit 1; }
  echo "Server: $EXPO_PUBLIC_SERVER"
  export EXPO_NO_DOTENV=1
  # A rerun is another build, so Settings shows its number too.
  export EXPO_PUBLIC_TODAY_BUILD="$TODAY_BUNDLE_VERSION.${GITHUB_RUN_ATTEMPT:-1}"
  CI=1 npx expo prebuild -p ios --no-install
  (cd ios && pod install)
  # Signing here would make a new development certificate on every run.
  # Apple refuses a build number it has seen, so each attempt gets its own.
  xcodebuild -workspace ios/Today.xcworkspace -scheme Today -configuration Release \
    -destination 'generic/platform=iOS' -archivePath "$archive" \
    CURRENT_PROJECT_VERSION="$EXPO_PUBLIC_TODAY_BUILD" CODE_SIGNING_ALLOWED=NO \
    archive > "$TODAY_ARTIFACTS/build.log" 2>&1 || { grep "error:" "$TODAY_ARTIFACTS/build.log" | tail -10; exit 1; }
  # The export reads each part's permissions from its signature, so give it one. Innermost first.
  sign() { codesign --force --sign - --generate-entitlement-der ${2:+--entitlements "$2"} "$1"; }
  for framework in "$app"/Frameworks/*; do sign "$framework"; done
  sign "$app/Watch/TodayWatch.app/PlugIns/TodayComplications.appex" targets/watchface/generated.entitlements
  sign "$app/Watch/TodayWatch.app" targets/watch/generated.entitlements
  sign "$app/PlugIns/TodayWidget.appex" targets/widget/generated.entitlements
  sign "$app" ios/Today/Today.entitlements
  node ../scripts/check-release.mjs "$app"
  tar -czf "$passed" -C "$work" Today.xcarchive
  exit
fi

tar -xpzf "$passed" -C "$work"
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
ditto -x -k "$private/out/Today.ipa" "$signed"
node scripts/check-release.mjs "$signed/Payload/Today.app"
node scripts/check-signing.mjs "$app" "$signed/Payload/Today.app"
xcrun altool --upload-app -t ios -f "$private/out/Today.ipa" --api-key "$APP_STORE_KEY_ID" \
  --api-issuer "$APP_STORE_ISSUER_ID" --p8-file-path "$private/key.p8"
