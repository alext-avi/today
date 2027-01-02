# The regression suite

Checks the app on the test iPhone with made-up meals, and removes them afterwards. Android uses the same command and report.

```
npm run regression                                   # the suites for what changed since origin/main
npm run regression -- --suite smoke,widgets          # these suites
npm run regression -- --case widget-follows          # one case
npm run regression -- --platform ios --installed     # the app that is on the phone, without building
npm run regression -- --list                         # what would run
```

It builds and installs the app first, and waits up to 20 minutes for the phone's turn. Count on 10 to 15 minutes for the build, 1 minute for Xcode and about 1 minute for each case. The build and the cases have time limits that end before the phone's turn does.

`--installed` needs an app that has `diary-current`, which the cases wait for. In an older one, almost all of them fail.

| Suite         | Checks                                                                  |
| ------------- | ----------------------------------------------------------------------- |
| smoke         | One meal from start to finish, and the widget following it              |
| diary         | Two foods, slots, favorites, a regular with two foods                   |
| targets       | Calorie and nutrient goals, and pins                                    |
| widgets       | One and two Home Screen widgets after a new meal, with the time it took |
| health        | A meal in Apple Health, and its removal                                 |
| siri          | Reading totals, and logging with a yes and a no                         |
| lifecycle     | Background, cold start, and a meal saved once after going offline       |
| accessibility | Names, touch sizes, large text, light and dark                          |

`areas` in `scripts/regression.mjs` says which changes choose which suites. Changes to only the Worker, tests or documents need none. The phone uses the live server, so a change to `worker/` isn't on it: the integration test covers that.

What a case needs beforehand, or else it's skipped unless this says otherwise:

- **Widgets:** nackly widgets on the first Home Screen page. `widgets-together` needs two that show calories.
- **A regular with two foods:** ask a chat app that is connected to the test account to save a regular named "Test regular", with "Test regular rice" (100 kcal) and "Test regular beans" (50 kcal). Keep that name for this: the clean-up removes today's meals that start with it.
- **Slots and goals:** a slot named Lunch, a protein goal and no fiber goal.
- **Offline:** the phone on a cable, or else it's unavailable. Airplane Mode over Wi-Fi also cuts off the Mac. Wi-Fi must turn off together with Airplane Mode. iOS keeps it on if someone turned it on during Airplane Mode before, and then this case fails instead of being skipped. To undo that, turn on Airplane Mode, turn off Wi-Fi in Settings, turn off Airplane Mode again, and check that Wi-Fi is back on.

Siri must be turned on for nackly. Otherwise its cases fail.

## Results

`report.md` goes into the pull request's test plan. It and `report.json` are in `mobile/artifacts/phone/regression-<time>/`. Neither holds anything that was on the screen. Pictures, recordings of failures and the log do, in the folders beside it that end in `-steps` and `-cleanup`, so look before you share one.

| Result      | Means                                                                                                                                            | Do                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| passed      | Every step worked                                                                                                                                |                                                                                                     |
| failed      | The app did something else than the step says                                                                                                    | Fix it and run again. It holds the pull request back                                                |
| skipped     | The phone lacks what the case needs, such as a widget                                                                                            | List it under "Not tested"                                                                          |
| unavailable | No phone or emulator, no cable for the offline case, the app didn't build, the phone may be waiting for its passcode, or it isn't on Android yet | List it under "Not tested". If it says that the last run's clean-up failed, look at the phone first |
| interrupted | The test stopped halfway, such as when the phone disconnected                                                                                    | Run it again                                                                                        |

The command exits with 0 when everything passed or was skipped, 1 for a failure or something left behind, 2 for a wrong option and 3 when something didn't run. Until Android can run, `--platform all` gives at least 3. Use `--platform ios` for the phone's own answer.

## Adding a case

Add it to `scripts/phone/cases.mjs`. `scripts/phone/Steps.swift` explains every step.

- Name foods `{test} something`. Every run has its own `{test}`, and the clean-up finds its meals by it.
- Start the app again with `restart`. Until `diary-current` is there, the app may show the copy it saved earlier.
- Read the numbers that are there and expect the difference, as in `see {calories+120} / {goal}`. The test account can have other meals.
- Put `changes` before the first change, and under `finally` whatever puts everything back. It also runs after a failure. If even that is cut off or fails, the next run does it first, so it must not expect the totals from before. Nothing else runs until it works. If it never can, put things back by hand and delete `~/Library/Application Support/today-regression.json`.
- Use `need` for what the phone may lack. Use `see` for what the app must do.
- See it fail once: break the app or the expected number.

## Android

The Android app and its emulator are on #127, which isn't merged, so every case is reported as unavailable. Once it is, run its flow from `android` in `scripts/regression.mjs`, and start its demo server fresh each time, because the flow expects the sample meals. Installing the Android SDK means accepting Google's license, which only the owner does.

## Not covered

- What the server holds, other than through the app and the widget, and changes made in a chat app.
- A retry after the server got the meal but the answer was lost. `npm run test:ui` covers that.
- Calories with activity added, other than that the app and the widget agree.
- The goals widget's own choices, overdue reminders, and old or unknown totals in widgets.
- The end of a day.

## By hand

These need a person. List the ones that matter to a change under "Not tested".

- Sign in with Apple, unlocking the phone, and permission prompts for Health, notifications and Siri.
- Widgets on the Lock Screen, and how any widget is arranged on the Home Screen.
- The Watch app and its complications.
- VoiceOver speaking, and how a screen feels.
- Background updates that iOS starts when it likes.
