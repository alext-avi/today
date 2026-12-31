#!/bin/bash
# GitHub's TestFlight build, in two steps so only the second one holds Apple's key.
set -euo pipefail
: "${TODAY_ARTIFACTS:?Run scripts/build.mjs first}"
: "${APPLE_TEAM_ID:?Set the Apple developer team ID}"
archive="$TODAY_ARTIFACTS/Today.xcarchive"

if [[ "$1" == archive ]]; then
  : "${TODAY_BUNDLE_VERSION:?Run scripts/build.mjs first}"
  [[ "${EXPO_PUBLIC_SERVER:?Set the public Worker origin}" =~ ^https://[a-z0-9.-]+$ ]] || {
    echo "The server must be an https address without a path."; exit 1; }
  export EXPO_NO_DOTENV=1
  CI=1 npx expo prebuild -p ios --no-install
  (cd ios && pod install)
  # Signing here would make a new development certificate on every run.
  xcodebuild -workspace ios/Today.xcworkspace -scheme Today -configuration Release \
    -destination 'generic/platform=iOS' -archivePath "$archive" \
    CURRENT_PROJECT_VERSION="$TODAY_BUNDLE_VERSION" CODE_SIGNING_ALLOWED=NO \
    archive > "$TODAY_ARTIFACTS/build.log" 2>&1 || { grep "error:" "$TODAY_ARTIFACTS/build.log" | tail -10; exit 1; }
  # The export reads each part's permissions from its signature, so give it one. Innermost first.
  app="$archive/Products/Applications/Today.app"
  sign() { codesign --force --sign - --generate-entitlement-der ${2:+--entitlements "$2"} "$1"; }
  for framework in "$app"/Frameworks/*; do sign "$framework"; done
  sign "$app/Watch/TodayWatch.app/PlugIns/TodayComplications.appex" targets/watchface/generated.entitlements
  sign "$app/Watch/TodayWatch.app" targets/watch/generated.entitlements
  sign "$app/PlugIns/TodayWidget.appex" targets/widget/generated.entitlements
  sign "$app" ios/Today/Today.entitlements
  node ../scripts/check-release.mjs "$app"
  exit
fi

: "${APP_STORE_KEY:?}" "${APP_STORE_KEY_ID:?}" "${APP_STORE_ISSUER_ID:?}"
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s\n' "$APP_STORE_KEY" > "$work/key.p8"
unset APP_STORE_KEY
plutil -convert xml1 -o "$work/export.plist" - <<JSON
{ "method": "app-store-connect", "destination": "export", "signingStyle": "automatic",
  "teamID": "$APPLE_TEAM_ID", "manageAppVersionAndBuildNumber": false,
  "testFlightInternalTestingOnly": true }
JSON
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$work/out" \
  -exportOptionsPlist "$work/export.plist" -allowProvisioningUpdates \
  -authenticationKeyPath "$work/key.p8" -authenticationKeyID "$APP_STORE_KEY_ID" \
  -authenticationKeyIssuerID "$APP_STORE_ISSUER_ID"
ditto -x -k "$work/out/Today.ipa" "$work/app"
node ../scripts/check-signing.mjs "$work/app/Payload/Today.app"
xcrun altool --upload-app -t ios -f "$work/out/Today.ipa" --apiKey "$APP_STORE_KEY_ID" \
  --apiIssuer "$APP_STORE_ISSUER_ID" --p8-file-path "$work/key.p8"
