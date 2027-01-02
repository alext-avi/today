# The regression suite

Checks the app on the test iPhone with made-up meals, and removes them afterwards. Android uses the same command and report.

```
npm run regression                                   # the suites for what changed since origin/main
npm run regression -- --suite smoke,widgets          # these suites
npm run regression -- --case widget-follows          # one case
npm run regression -- --platform ios --installed     # the app that is on the phone, without building
npm run regression -- --list                         # what would run
```

It builds and installs the app first, and waits up to 20 minutes for the phone's turn. Everything has a time limit.

| Suite | Checks | Chosen by a change to |
| --- | --- | --- |
| smoke | One meal from start to finish, and the widget following it | Anything in the app |
| diary | Two foods, slots, favorites, regulars with several foods | `App.tsx`, `diary.ts`, food and portion code |
| targets | Calorie and nutrient goals, and pins | `App.tsx`, goal and metric code |
| widgets | The Home Screen widget after a new meal and a removal, with its time | `targets/widget`, `nutrients.ts`, native module |
| health | A meal in Apple Health, and its removal | `health.ts`, native module |
| siri | Reading totals, and logging with a yes and a no | `targets/watch/_shared`, native module |
| lifecycle | Background, cold start, and a meal saved once after going offline | `App.tsx`, `diary.ts` |
| accessibility | Names, touch sizes, large text, light and dark | `App.tsx`, `ui/` |

Changes to only the Worker, tests or documents need none. The phone uses the live server, so a change to `worker/` isn't on it: the integration test covers that.

## Results

`report.md` goes into the pull request's test plan. It and `report.json` are in `mobile/artifacts/phone/regression-<time>/`. Neither holds anything that was on the screen. Pictures and the log do, in the folder beside it that ends in `-steps`, so look before you share one.

| Result | Means | Do |
| --- | --- | --- |
| passed | Every step worked | |
| failed | The app did something else than the step says | Fix it and run again. It holds the pull request back |
| skipped | The phone lacks what the case needs, such as a widget | List it under "Not tested" |
| unavailable | No phone or emulator, no cable for the offline case, or the app isn't on Android yet | List it under "Not tested" |
| interrupted | The test stopped halfway, such as when the phone disconnected | Run it again |

The command exits with 0 when everything passed or was skipped, 1 for a failure or something left behind, 2 for a wrong option and 3 when something didn't run.

## Adding a case

Add it to `scripts/phone/cases.mjs`. `scripts/phone/Steps.swift` explains every step.

- Name foods `{test} something`. Every run has its own `{test}`, and the clean-up finds its meals by it.
- Read the numbers that are there and expect the difference, as in `see {calories+120} / {goal}`. The test account can have other meals.
- Put `changes` before the first change, and under `finally` whatever puts everything back. It also runs after a failure. If even that is cut off, the next run does it first.
- Use `need` for what the phone may lack. Use `see` for what the app must do.
- See it fail once: break the app or the expected number.

## Android

`npm run test:android` arrives with the Android preview (#127). Until then, Android is reported as unavailable. Afterwards it runs when the `Today_Preview` emulator is open, and its flow counts for the cases marked `android` in `cases.mjs`. Installing the Android SDK means accepting Google's license, which only the owner does.

## By hand

These need a person. List the ones that matter to a change under "Not tested".

- Sign in with Apple, unlocking the phone, and permission prompts for Health, notifications and Siri.
- Widgets on the Lock Screen, and how any widget is arranged on the Home Screen.
- The Watch app and its complications.
- VoiceOver speaking, and how a screen feels.
- Midnight, and background updates that iOS starts when it likes.
