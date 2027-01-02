# Android diary preview

Runs the shared nackly dashboard inside Expo Go for SDK 55, on a dedicated Android Virtual Device with the in-memory demo server. Restarting that server resets the three sample meals and its time zone, New York. To use the emulator's zone again after a restart, clear Expo Go's data. Android always uses the loopback demo, even if a production URL is present in the environment. Never use real food or credentials here.

## Set up once

Install Node 22.18 or newer, then run `npm ci` and `npm ci --prefix mobile`. Install the Android SDK's platform tools, emulator and an Android 15 (API 35) system image for your Mac: `arm64-v8a` for Apple silicon, `x86_64` for Intel. The scripts use the SDK at `$ANDROID_HOME` or `~/Library/Android/sdk`.

Create a Pixel 8 emulator named `Today_Preview` with 4 GB of memory. With 2 GB, Android can stop responding. Start it on port 5580:

```sh
emulator -avd Today_Preview -port 5580
```

When Android has started, install Expo Go 55.0.7 from a second terminal:

```sh
adb -s emulator-5580 install Expo-Go-55.0.7.apk
```

## Run

Run `npm run android:preview --prefix mobile`. The script starts the emulator if needed and checks its name. It forwards only that emulator's ports 4190 and 8097 to the demo server and Metro, and never touches a connected phone. Leave it running. Choose **Open demo diary** on first use, and dismiss Expo Go's developer tip if shown. Stop with Control-C, which also closes an emulator that the script started.

## Test

With the demo diary open and freshly seeded, run `npm run test:android --prefix mobile`. It needs Maestro and JDK 21. It checks the seeded totals, logs Test oats, edits its calories, deletes it and checks that the original totals are back. Then it checks that Settings and Goals show no Apple-only controls, and that the system Back button goes up a page. Screenshots and logs follow the existing build catalog.

By hand, check dark mode and larger text, and open Meal slots, Regulars, Pantry and Appearance.

## Before connecting real accounts

- Keep the demo configuration separate from release builds. Design an authenticated Android session exchange for existing users. The current Apple web page authorizes MCP access only. A browser sign-in would need an app-specific return flow, with session credentials kept out of URLs. New account creation currently requires an iPhone and an invite.
- Verify Android secure storage, sign-out, account switching, backup exclusion, keyboard and photo access on a physical device. Review permissions and sign a standalone build.
- Treat Health Connect, home screen widgets, notifications, voice actions and Wear OS as separate work. The existing native modules and extensions only support Apple devices.
