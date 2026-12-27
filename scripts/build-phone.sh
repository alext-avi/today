#!/bin/bash
set -euo pipefail
: "${EXPO_PUBLIC_SERVER:?Set the public Worker origin}"
: "${APPLE_TEAM_ID:?Set the Apple developer team ID}"
: "${TODAY_BUNDLE_VERSION:?Use npm run build:phone}"
export EXPO_NO_DOTENV=1
if [[ ! -e ios/Today.xcworkspace ]]; then CI=1 npx expo prebuild -p ios --no-install; fi
(cd ios && pod install)
xcodebuild -workspace ios/Today.xcworkspace -scheme Today -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$HOME/Library/Developer/Xcode/DerivedData/Today-Phone" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CURRENT_PROJECT_VERSION="$TODAY_BUNDLE_VERSION" build > "$TODAY_ARTIFACTS/build.log" 2>&1 || { grep "error:" "$TODAY_ARTIFACTS/build.log" | tail -10; exit 1; }
bash ../scripts/archive-ios.sh "$HOME/Library/Developer/Xcode/DerivedData/Today-Phone/Build/Products/Release-iphoneos/Today.app"
