# Android diary preview

This branch runs the shared Today dashboard inside Expo Go for SDK 55. It uses a dedicated Android Virtual Device and the in-memory demo server. Restarting that server resets the three sample meals. The Android endpoint is pinned to loopback even if a production URL is present in the environment. Never use real food or credentials here.

## Run on this Mac

With Node 22.18 or newer, install dependencies with `npm ci` and `npm ci --prefix mobile`. The launcher expects an ARM64 Android emulator named `Today_Preview` with Expo Go for SDK 55 installed. It uses the SDK at `$ANDROID_HOME` or `~/Library/Android/sdk`.

Run `npm run android:preview --prefix mobile`. The script starts the emulator on port 5580 if needed and checks its name. It forwards only that emulator’s ports 4190 and 8097 to the local demo server and Metro. Leave the process running. Choose **Open demo diary** on first use. Stop with Control-C.

## Smoke test

- Check the seeded diary and the calorie and protein totals.
- Quick add a synthetic meal. Check the keyboard and system Back button. Save, edit and remove the meal, then verify the original totals.
- Open Goals, Meal slots, Regulars, Pantry and Appearance. Check system dark mode and larger text. Confirm that Apple Health, Siri and phone setup are absent.

## Before connecting real accounts

- Keep the demo configuration separate from release builds. Design an authenticated Android session exchange for existing users. The current Apple web page authorizes MCP access only. A browser sign-in would need an app-specific return flow, with session credentials kept out of URLs. New account creation currently requires an iPhone and an invite.
- Verify Android secure storage, sign-out, account switching, backup exclusion, keyboard and photo access on a physical device. Review permissions and sign a standalone build.
- Treat Health Connect, home screen widgets, notification scheduling and delivery, voice actions and Wear OS as separate work. The existing native modules and extensions only support Apple devices. The Worker, MCP schemas and diary tables do not need to change for a local UI preview.

## Verified Mac setup

The local Pixel 8 profile uses the Android 15 ARM64 standard image and Expo Go 55.0.7. Dismiss Expo Go’s developer tip if shown. For the automated test, start the seeded preview, open the demo diary and run `npm run test:android --prefix mobile` from the worktree root with Maestro and JDK 21 installed. Screenshots and logs follow the existing build catalog.

The test checks the seeded totals, logs Test oats, edits its calories, removes it and verifies the original count and calorie balance.

## Android debug APK

This is a development build with its own package, separate from Expo Go. It still needs Metro and the local demo server. Stop any running preview first. The build uses an ARM64 emulator, JDK 21 and Android SDK 36. The Gradle override applies only to this command.

1. Run `npm run build:android --prefix mobile` to generate the native project and archive the APK.
2. Run `npm run android:apk --prefix mobile` to install on Today_Preview, forward the local ports and open the app. Keep the terminal open.
3. Open the demo diary. In another terminal run `npm run test:android:apk --prefix mobile`.
4. Run `npm run test:android:release --prefix mobile` to verify a production JavaScript export excludes the local client. Android release builds show an unavailable message until Google sign-in is integrated.

The debug package has its own local storage. Neither preview uses real accounts. Never distribute the debug APK.
