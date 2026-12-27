#!/bin/bash
# The caller passes only the product from a successful xcodebuild.
set -euo pipefail
app="$1"
node "$(dirname "$0")/check-intents.mjs" "$app"
: "${TODAY_ARTIFACTS:?Missing build directory}"
: "${TODAY_BUNDLE_VERSION:?Missing version}"
for bundle in "$app" "$app"/PlugIns/*.appex "$app"/Watch/*.app "$app"/Watch/*.app/PlugIns/*.appex; do
  actual=$(/usr/libexec/PlistBuddy -c Print:CFBundleVersion "$bundle/Info.plist")
  if [[ "$actual" != "$TODAY_BUNDLE_VERSION" ]]; then
    echo "Unexpected build version $actual for $(basename "$bundle"). Regenerate the Expo workspace."
    exit 1
  fi
done
ditto -c -k --keepParent "$app" "$TODAY_ARTIFACTS/Today.app.zip"
products=$(dirname "$app")
watchProducts="${products/-iphoneos/-watchos}"
watchProducts="${watchProducts/-iphonesimulator/-watchsimulator}"
for symbols in "$products"/Today*.dSYM "$watchProducts"/Today*.dSYM; do
  [[ -d "$symbols" ]] || continue
  ditto -c -k --keepParent "$symbols" "$TODAY_ARTIFACTS/$(basename "$symbols").zip"
done
