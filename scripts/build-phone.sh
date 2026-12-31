#!/bin/bash
set -euo pipefail
EXPO_PUBLIC_SERVER=$(bash ../scripts/phone-server.sh)
export EXPO_PUBLIC_SERVER
echo "Server: $EXPO_PUBLIC_SERVER"
: "${APPLE_TEAM_ID:?Set the Apple developer team ID}"
: "${TODAY_BUNDLE_VERSION:?Use npm run build:phone}"
export EXPO_NO_DOTENV=1
target=(-destination 'generic/platform=iOS')
# A named phone is registered with the team if needed, and gets the build.
if [[ -n "${TODAY_PHONE:-}" ]]; then
  target=(-destination "id=$TODAY_PHONE" -allowProvisioningUpdates -allowProvisioningDeviceRegistration)
fi
if [[ ! -e ios/Today.xcodeproj/project.pbxproj ]]; then CI=1 npx expo prebuild -p ios --no-install; fi
(cd ios && pod install)
# Keep each archive independent of simultaneous builds in other worktrees.
derived=$(mktemp -d "${TMPDIR:-/tmp}/today-xcode.XXXXXXXX")
trap 'rm -rf "$derived"' EXIT
xcodebuild -workspace ios/Today.xcworkspace -scheme Today -configuration Release \
  "${target[@]}" -derivedDataPath "$derived" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CURRENT_PROJECT_VERSION="$TODAY_BUNDLE_VERSION" build > "$TODAY_ARTIFACTS/build.log" 2>&1 || { grep "error:" "$TODAY_ARTIFACTS/build.log" | tail -10; exit 1; }
bash ../scripts/archive-ios.sh "$derived/Build/Products/Release-iphoneos/Today.app"
if [[ -n "${TODAY_PHONE:-}" ]]; then
  xcrun devicectl device install app --device "$TODAY_PHONE" "$derived/Build/Products/Release-iphoneos/Today.app" || {
    echo "Not installed. The signed app is in $TODAY_ARTIFACTS/Today.app.zip. Unzip it and add it in Xcode under Window → Devices and Simulators."
    exit 1
  }
fi
