#!/bin/bash
# Prints the server a phone build talks to. Run it from mobile.
# Another deployment has its own bundle ID and must name its server. With this
# one by default, its app would send people's sign-ins to the wrong place.
set -euo pipefail
id=$(node -p 'require("./app.json").expo.ios.bundleIdentifier')
if [[ -z "${EXPO_PUBLIC_SERVER:-}" && "$id" != com.alexanderjthomas.today ]]; then
  echo "Set EXPO_PUBLIC_SERVER to your own server." >&2; exit 1
fi
echo "${EXPO_PUBLIC_SERVER:-https://today-nutrition.alexander-jt.workers.dev}"
