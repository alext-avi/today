#!/bin/bash
# Prints the server a phone build talks to. Run it from mobile.
# Another deployment has its own bundle ID and must name its server. With this
# one by default, its app would send people's sign-ins to the wrong place.
set -euo pipefail
own=com.alexanderjthomas.today
id=$(node -p 'require("./app.json").expo.ios.bundleIdentifier')
# An Xcode project from an earlier build keeps the ID it was made with.
project=ios/Today.xcodeproj/project.pbxproj
if [[ -e "$project" ]] && ! grep -Eq "PRODUCT_BUNDLE_IDENTIFIER = \"?$own\"?;" "$project"; then id=other; fi
if [[ -z "${EXPO_PUBLIC_SERVER:-}" && "$id" != "$own" ]]; then
  echo "Set EXPO_PUBLIC_SERVER to your own server." >&2; exit 1
fi
echo "${EXPO_PUBLIC_SERVER:-https://today-nutrition.alexander-jt.workers.dev}"
