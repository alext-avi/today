# nackly

An iPhone calorie and nutrient diary for people who prefer logging in conversation. One screen shows today's meals, calories and optional nutrient goals. If you choose, activity from Apple Health adds to the day's calories. Home Screen widgets show how far along each goal is.

The app and remote MCP server share one Cloudflare D1 database. One deployment serves many people, and each person sees only their own diary. Accounts are created on iPhone with Sign in with Apple and an invite code. A conversation can log food, correct a portion, save a favorite or check a hypothetical meal. Estimates are approximate. Choose your own targets. No target is inferred from your health data.

### If you used it as Today

nackly used to be called Today. Update the app as usual. Your diary, sign-in, permissions, widgets, Watch faces, shortcuts and chat connections carry on, and nobody has to sign in again.

- **Siri:** say “in nackly”. The app also lists Today as its other name, so “log a meal in Today” is still meant to work. Your own shortcuts keep the names you gave them.
- **Claude and ChatGPT:** a connection keeps the name you gave it. Rename it there if you like. The address and the tool names are the same.

Some names live outside this repository and change only by hand:

- **App Store Connect:** the app's name, which TestFlight shows. Leave the bundle ID alone.
- **Apple Developer:** the description of the Services ID, which people may see when they sign in on the web. Leave its identifier, domain and return address alone.

## Run locally

Use Node 22.18+ and npm. Install dependencies with `npm ci`. Run `node scripts/local-vars.mjs` once to create `.dev.vars` with random local secrets. Keep that file private. Run `npx wrangler d1 migrations apply DB --local` and `npm run dev`. Use http://localhost:8787 as the origin.

Run `npm run check && npm test` for the Worker tests. With the local server running use `node --env-file=.dev.vars test/integration.mjs` for a local sign-in, OAuth and MCP test. It runs a stand-in for Apple on port 8790, creates two synthetic people, checks that neither can reach the other's diary, and deletes both. The Worker honors `APPLE_TEST_ORIGIN` only when its own ORIGIN is http://localhost:8787. Run `npm run simulator` in `mobile` to try the app with demo data. To keep your local diary untouched, pass the same `--persist-to` directory to both the migrations command and `wrangler dev`.

### Sign in without an Apple Account

For testing on your computer only. With `npm run dev` running, choose one:

- **App:** in `mobile`, run `npm run simulator:local`. It builds the app for your local Worker, opens it in its own Today Local simulator and starts the test sign-in. Choose Sign in as Test One or Test Two.
- **MCP client in a browser:** run `npm run test-login`, connect the client to `http://localhost:8787/mcp`, choose Continue with Apple and pick a test person. Sign that person in once with the app or the command below first, because the page only signs in existing accounts.
- **Scripts:** run `npm run test-login`, then `curl -d '{"person":"test-one"}' http://127.0.0.1:8790/test/session`. It returns a session token for `/v1/*`.

Test people use the real sign-in, invite and session code. `test-login` only plays Apple's part. It uses port 8790, as the integration test does, so stop one before you start the other.

It can't be turned on in production. A Worker accepts the stand-in only when its own `ORIGIN` is `http://localhost:8787`, and it refuses requests for any other host. The deploy job requires an https origin and stops if `APPLE_TEST_ORIGIN` is set. An app built for any other server leaves the test sign-in out, which `npm run test:release` in `mobile` checks. To check a finished app, run `npm run test:release -- /path/to/Today.app`.

## Host your own Worker

1. Sign in with `npx wrangler login`. Copy wrangler.jsonc to wrangler.local.json. Choose a unique Worker name and set ORIGIN to its HTTPS URL without a trailing slash. Each person's time zone comes from their iPhone. All of their clients use it for day boundaries, including daylight saving time.
2. Create a dedicated D1 database and KV namespace using Wrangler. Set the database name and IDs in your local config. Keep DB and OAUTH_KV as the binding names.
3. Keep the existing Worker and its credentials active during setup. For an upgrade, test the new Worker on a separate host with its own D1 and KV bindings first. Configure the test and production callback URLs at Apple. Verify an invitation, real iPhone sign-in, MCP approval and sign-out on that host before cutting over. Existing owner-key clients will stop working and the new accounts start empty.
4. Set up Sign in with Apple in your Apple developer account:
   - Enable the Sign in with Apple capability on the app's App ID.
   - Create a Services ID linked to that App ID. Add your Worker's domain, and `https://YOUR-HOST/apple/callback` as the return URL. The MCP approval page uses it.
   - Create a Sign in with Apple private key and download it once.
5. Store each secret with `npx wrangler secret put NAME -c wrangler.local.json`. For a key file, redirect it instead of pasting, because the prompt keeps only the first line: `npx wrangler secret put APPLE_PRIVATE_KEY -c wrangler.local.json < AuthKey_XXXX.p8`. Never put them in `vars`, the app or Git.

   | Secret                          | Value                                                                                       |
   | ------------------------------- | ------------------------------------------------------------------------------------------- |
   | `HASH_KEY`                      | Random, for example `openssl rand -hex 32`. Hashes sessions, keys and invite codes.         |
   | `ENCRYPTION_KEY`                | A different random value. Encrypts Apple refresh tokens. Keep a copy in a password manager. |
   | `OPERATOR_KEY`                  | A third random value. Issues invites and reads diagnostics. It can't open a diary.          |
   | `APPLE_TEAM_ID`, `APPLE_KEY_ID` | From your Apple developer account.                                                          |
   | `APPLE_SERVICES_ID`             | The Services ID from step 4.                                                                |
   | `APPLE_PRIVATE_KEY`             | The downloaded key file, redirected as above.                                               |

   If you change the app's bundle identifier, also set `APPLE_BUNDLE_ID`.

6. Deploy through the production workflow only after configuring the secrets and verifying Sign in with Apple. The workflow checks names and anonymous access. It cannot verify a real Apple exchange. Check that /health says `"ready": true` (`false` means a secret above is missing or under 32 characters) and that anonymous /v1/today and /mcp requests return 401.
7. Create a private `.env.operator` with `OPERATOR_KEY` and `TODAY_URL` in KEY=value form, and `chmod 600` it. Run `npm run invite` for a code, then sign in on your iPhone with it.

After confirming sign-in and MCP access on production and closing the rollback window, delete its `OWNER_KEY`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` secrets, `OWNER_GITHUB_ID` and `ZONE` from vars, your GitHub OAuth app and any `.env.owner` file. Nothing reads them. Connections approved by that version stop working, so connect each client again. If you deploy by hand, copy `ratelimits` and `CHAT_ENABLED` from wrangler.jsonc into `wrangler.local.json`. Without them there are no request limits. Move an old `.dev.vars` away and run `node scripts/local-vars.mjs` again.

### Invites

New accounts need a code. Signing in again doesn't.

| Command                                       | Result                                                      |
| --------------------------------------------- | ----------------------------------------------------------- |
| `npm run invite`                              | One code, one use, valid for 14 days. It is shown once.     |
| `npm run invite -- create --uses 5 --days 30` | A code five people can use.                                 |
| `npm run invite -- list`                      | Ids, uses left and expiry. Codes are stored only as hashes. |
| `npm run invite -- revoke ID`                 | Ends a code. Existing accounts stay.                        |

Ten tries an hour are allowed per Apple Account.

### Free plan limits

Sign-in pages and OAuth registration are open to the internet, so each network gets an hourly budget. A flood from many networks can still use up the free plan's 1,000 daily KV writes. Connected AI clients then stop refreshing until the next day. The iPhone app and secret keys keep working. Hosted clients that register from one shared address also share one budget. If one says there were too many tries, wait an hour or use a secret key. The paid Workers plan removes that daily limit.

### Changing the server keys

Copy the current `HASH_KEY` to `HASH_KEY_PREVIOUS` and set a new `HASH_KEY`. Each session and key moves to the new one the next time it's used. Keep the previous hash key until `npm run diagnostics` reports zero active credentials and invites on the earlier key. Reissue or revoke unused keys and invites before retiring it. Non-expiring MCP keys can stay on the old key indefinitely. So can a widget or Siri key that nobody uses, while nackly is in use on that iPhone. Signing out and in again replaces those. Anything unused by then must sign in again. Unredeemed invite codes stop working when the previous key is removed. `ENCRYPTION_KEY` and `ENCRYPTION_KEY_PREVIOUS` work the same way, but the hourly cleanup moves the Apple tokens, up to 200 an hour. Keep the previous key until `npm run diagnostics` reports 0 Apple tokens on an earlier encryption key. If it goes too soon, deleting an account can't revoke the app's access at Apple.

## Connect a client

For Claude Code use `claude mcp add --transport http nackly https://YOUR-HOST/mcp` then authenticate through /mcp. For ChatGPT, add the same remote MCP URL as a custom plugin with OAuth in a workspace that supports it. Check the client and return address, then choose Continue with Apple and use the same Apple Account as in the app. Create your account on iPhone first.

A connection lasts 30 days from sign-in, however often it is used. Then connect the client again.

A read-only connection omits all write tools. Reconnect with write access if you want to edit goals or log meals.

After a server update, a client can keep using the tool list it saved earlier. If it lacks `set_target`, `log_items`, `save_items` or a `slotId` field, refresh it:

- **ChatGPT:** open [Plugins](https://chatgpt.com/plugins), select nackly → Settings → Manage app → Refresh tools. It’s called Today if you added it before the new name. Wait for “Tools refreshed”, then start a new conversation. Signing in again does not refresh the list. If your workspace manages the plugin, an admin may need to refresh it. OpenAI describes this under [Refresh metadata](https://developers.openai.com/apps-sdk/deploy/testing/).
- **Claude Code:** reconnect through /mcp or start a new session.

To check a connection, ask the chat to call `get_today` and compare `mcpCatalog.tools` with the tools it can actually call. A write connection should include `log_items` and `set_target`. A read-only connection should show only `get_today` and `suggest_pantry`. The list describes what the server offers. It grants no access.

Matching names can still hide outdated inputs. For example, a cached `log_meal` might lack `slotId`. The version in `get_today` describes the server, so it cannot tell you which inputs the chat cached. If an input is missing, refresh the tools and start a new chat.

Each connection gets a catalog version for its access level. The deployment summary records both versions after publishing. Check that the publish step ran, since a superseded job can pass without publishing. A failure after publishing can leave no summary, and a manual rollback can make an earlier version live. In either case check `get_today` for the live version and refresh manually. After changing tool names, schemas, descriptions, annotations or server instructions, run `npm run mcp:catalog` and commit `worker/mcp-catalog.json`. CI checks both versions against MCP discovery. The version helps detect changes to a tool even when its name stays the same.

Personal ChatGPT plugins may require a manual refresh. A local automation can compare the versions from successful production deployments and use Refresh tools when either changes. It requires a signed-in browser. Existing conversations may retain the previous list.

Older tool lists keep working. A meal they log without `slotId` gets a slot by the same rules as any other, described under Meal slots. A list that still requires `slotId` can send null instead, which leaves the meal unassigned, so refresh it.

For a client that can't use OAuth, open Settings → Connections on iPhone and make a secret key. It can be read-only and can expire. For Claude Code, use `claude mcp add --transport http nackly https://YOUR-HOST/mcp --header "Authorization: Bearer YOUR-KEY"`. Each key is shown once unless you save it in the iPhone's Keychain. Keep keys out of conversations. The same screen lists every signed-in phone, connected app and key. Revoking one takes effect on its next request.

Try “I had two eggs and sourdough. Log it as an estimate.” Then “Actually it was three eggs.” Use “How would a burrito fit?” for planning. Use get_today, log_meal, log_items, update_meal, remove_meal and set_goals for the diary. If you count activity, get_today shows the base goal, what activity added and the day's total. Ask for more or less with set_activity. Chat apps never see your workouts.

### Regular meals and pantry

Quick add, a logged food, a single-food regular and a pantry item all open in the same editor. Change the amount with − and +, or type it, and the calories and nutrients follow. Counted foods, cups and ounces move by half, grams and milliliters by 5, and a typed amount is kept exactly. Edit nutrition shows the values and the amount they are for, such as 165 kcal for 100 g. Choose the unit when you add a food: serving, item, egg, slice, cup, g, oz or mL. Choosing another unit clears the nutrition, which was given for the first one. Once the food is saved, its unit stays, and nackly never converts between units. Text such as “2 eggs” or “170 g” from a chat app or Siri is read as an amount. For anything else, such as “1 bowl”, choose Set an amount to say how much it is. Changing a logged food never changes the regular it came from, or the other way around.

Regulars are named portions, including existing favorites. Quick Add saves a new favorite and the diary entry in one transaction. Use a new name or edit an existing portion in Regulars. Use save_meal to create or replace one, log_saved after eating it and remove_saved to forget it. Editing the list preserves previous diary entries. Try “Remember my usual breakfast as two eggs and toast” then “I had my usual breakfast.”

A regular can hold up to 20 foods and a usual slot. Try “Log cereal, a banana and almond milk for breakfast,” then “Save this as my usual breakfast” and, another day, “Log my usual breakfast.” Each food becomes its own diary entry, so you can correct the milk without touching the cereal. save_items creates or replaces the whole list and logs nothing. Omitting slotId keeps the usual slot and null clears it. log_items and log_saved save every food or none, and retrying with the same id adds nothing. Both return the saved entries in `logged`. A slot you name wins over the regular's usual slot, and null means no slot. If the usual slot has been deleted, a chat app's log goes by the time eaten and the app's stays unassigned.

In the app, choose Regulars → Review foods to pick a slot and log them. Change the foods from a conversation. The app and Siri can't, so save_meal refuses to replace several foods with one. Siri can rename or remove such a regular, and reads the total and usual slot before logging. An app from before this feature shows the regular as one combined portion, and logs it that way from the form.

Pantry tracks portions you keep on hand. Use save_pantry to add or replace an item and set its available flag, or remove_pantry to forget it. Each list supports 100 items. Logging a meal does not change stock. Try “I have yogurt and blueberries. Save a serving of each in my pantry” then “I’m hungry. What fits under 300 calories with at least 15 g of protein?”

The read-only suggest_pantry tool ranks single portions and pairs by the fraction of remaining minimums covered per calorie. It excludes known excesses and flags unknown maximums in `risks`. Optional filters include `minimums`, `maximums`, `maxCalories` and legacy `minProtein`. It returns up to five ideas. Once all minimums are met it favors single portions. Without goals it uses only explicit limits. In the app, choose I’m hungry and review a portion before logging. The widget and HealthKit export exclude unlogged ideas.

### Home Screen widget headers

nackly and nackly goals show a short line beside the n and cursor when there’s room and something worth saying. Wins come first: a goal you’ve met or, without one, a minimum that is at least half done and far ahead of pace. Otherwise it can be a minimum far behind pace after noon, a maximum at 85% or more, or a reminder for the most recently overdue empty meal slot. Before your first entry it asks what you ate. On an ordinary day so far it says nothing.

The line can change in the morning, at noon and at 5 p.m. in your diary’s time zone. In between, the widget keeps its choice while that still applies, unless something better comes along. A line can name a pinned goal, or two together, even when the rows don’t fit below. If you chose specific nutrients in nackly goals, the widget only names those nutrients and calories. When that line is too wide, the widget tries others about the pair, then one about a single goal. The widget matches wording locally and works offline. “All goals met” includes calories and every pinned goal, even those that don’t fit.

Protein, fiber, calories and some other nutrients have lines of their own, which come before plain ones such as “Fat near limit”. Some of them swear a little. The widget tries other and shorter wording before leaving the space empty. It skips the line when goals or current totals are missing, when “as of” appears, or when iOS hides private information. VoiceOver reads a visible line before the pace.

The widget receives whether you’ve logged anything today and the names of empty slots with reminders already due. The Watch gets neither field. Slot names stay out of push payloads and diagnostics.

### Widgets after a change elsewhere

With server push configured, the Worker asks iOS to refresh the Home Screen widgets when Claude, ChatGPT or another phone changes something they show. It sends one push per burst of changes and about one a minute at most. The push contains no diary data, and the widget then fetches its summary itself. iOS decides when to deliver it, so expect seconds to a few minutes, with no guarantee.

This needs iOS 26 and opening the app or widget once after installing this version. It needs no notification permission. Older iOS versions, offline phones and delayed pushes fall back to the regular refresh, about every 20 minutes. A widget shows the time of its last sync only when that was about an hour ago or more. For the latest totals at any moment, open nackly. Apple Watch complications don't receive these pushes. They update when the phone sends the Watch a new summary.

To run this version on an iPhone, enable Push Notifications for the TodayWidget extension's app identifier as well as the app's. The build can't be signed otherwise. To send the pushes, set the `APNS_*` secrets described under Meal slots. Apple and Cloudflare charge nothing per push.

### Meal slots

Slots are optional named times of day for grouping meals. Each account starts with Breakfast (08:00), Lunch (12:30), Afternoon snack (15:30) and Dinner (18:30). Keep up to 12 slots with unique names of at most 40 characters and HH:MM times in the diary time zone. Manage them in Settings → Goals → Meal slots.

Pick a slot in Quick add or when editing a meal, or leave it as No slot. A slot can hold several meals. Renaming a slot keeps its meals. Removing a slot keeps the meals and their nutrition and clears only the attribution. Slot changes never change goals, totals or Apple Health samples.

Turn on Remind if empty for a slot. Set a separate reminder time, or leave it blank for 30 minutes after the usual time, capped at 23:59. The dashboard prompt opens Quick Add with the slot selected. You can still choose No slot. An unassigned entry does not count toward a slot.

If the day ends while a form is open in the app, it stays open with what you typed. A new meal is saved on the day you started it, and the form names that day. A meal from the day before can no longer be edited, and its form says so. Chat apps and Siri log meals for the current day only.

Notifications are opt-in under Settings → Goals → Meal slots → Notify on this iPhone. Local alerts show the slot name. Remote alerts use a generic message because a notification in transit can arrive after someone else signs in. With server push configured, the Worker checks for any matching non-deleted entry before sending. Without it, iOS schedules local alerts for five calendar dates based on the last refresh. Refresh nackly after logging via MCP to cancel a local alert. If you provision push later, switch notifications off and on again to register. Turn them off while connected before retiring the device.

For remote delivery, enable Push Notifications for the app identifier and signing profile. Configure Worker secrets `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (the multiline Apple signing key) and `APNS_ENVIRONMENT` (`sandbox` for development or `production` for distribution). Use a separate deployment for each environment. Keep the key outside Git. The Worker runs every minute and only sends during a five-minute window. Devices register through the signed-in app, and signing out stops their alerts. Each person's reminders follow their own time zone. There is no MCP tool for registering devices. The Worker keeps device tokens in D1 until opt-out or expiration. A simulated notification does not validate Apple signing or network delivery.

From a conversation, you don't need to name a slot. nackly picks the one closest to when you ate, up to two hours away, and the earlier one if two are equally close. A regular's usual slot comes first. Name a meal or slot to choose it yourself, or say you want no slot. An entry placed this way counts for that slot's reminder like any other.

From a conversation, use save_slot to create or edit a slot, remove_slot to delete one and attribute_meal to assign or clear a meal's slot. log_meal, log_items, log_saved and update_meal accept a slotId from get_today, or null for none. Omitting slotId on update_meal keeps the current slot and null clears it. Try “Make a 10:30 brunch slot and remind me if it's empty” then “Put my yogurt in brunch.” Meal chat does not see slots.

See the [project structure review](docs/structure-review.md) for failure cases, deployment sequencing and test coverage.

## Appearance

In Settings → Siri and widgets → Color palette, choose Coast (default), Forest or Midnight. The phone shares the palette with its widgets and paired Watch. Each surface follows the operating system’s appearance automatically. Dark mode uses a black background. The web sign-in page follows browser appearance. The watch face may apply its own tint. Appearance changes do not edit your diary, goals or Health data.

## Daily targets

In Settings → Goals choose Minimum or Maximum for calories and enter whole kcal. Calories stay required and default to a maximum. Choose Add nutrient for optional targets. Existing protein goals become minimums. Pin the nutrients you want on widgets. Two Home Screen widgets show them alongside calories:

- **nackly** follows the order in which you added your goals. To move one to the end, remove it and add it again. The small size shows the first pinned nutrient and the medium up to two. Larger text can leave room for fewer.
- **nackly goals** lets you choose. Touch and hold it, choose Edit Widget and pick from your pinned nutrients: one in small, two in medium and up to five in large. Until you choose, it follows the same order as nackly. Signing out clears your choices.

In the widgets and on the Watch, each goal shows its name, the amounts and a bar with a white pace marker. A check means a minimum is met. An exclamation mark means a maximum is passed. The app shows what's left above the same bar, or what's logged when some foods have unknown amounts, and says “over” instead of the exclamation mark. In the widgets and on the Watch, VoiceOver also reads what isn't written, such as “Behind, 59 g left”. In the widgets it reads any visible line first, then the pace of one metric, such as “Protein pace, 13 grams behind”. That pace follows protein if that is pinned, otherwise calories. Calories follow your waking hours. Nutrients follow the share of your calorie budget eaten so far: at 1,000 of 2,000 kcal, 60 g of a 140 g protein goal is 10 g behind. Maximums read as under pace, over pace or over limit. When some foods have unknown amounts, a minimum reads “up to 10 grams behind” or “at least 5 grams ahead”, and a maximum reads “10 grams under, 1 unknown”.

VoiceOver announces how many pinned goals don't fit in the widget. With larger text, fewer fit. Settings → Goals names the pinned nutrients that neither size of the nackly widget has room for. Removing a target keeps the logged amounts.

Use grams for protein, carbohydrate, fat, saturated fat, fiber, sugar and added sugar. Sodium, potassium, calcium and iron use mg. Vitamin D uses µg. The app, widgets, Watch and Siri show grams as whole numbers, and chat apps are asked to. The diary keeps what you entered, and editing a meal shows it exactly. Leave a field blank for unknown and use zero for a known zero. On the Watch, a + after a total means at least that much was logged. Siri says “at least”. The app and the Home Screen widgets leave it out. In the widgets, VoiceOver reads how many amounts are unknown. Known intake can meet a minimum even with missing entries. Missing amounts make headroom uncertain. VoiceOver and Siri call a maximum nearing above the pace marker or at 80% of the limit, and over beyond the limit.

For MCP, refresh the tool list after updating the server, as described under [Connect a client](#connect-a-client). If a client offers only calorie and protein goals, its list is old. Try “Set a daily vitamin D minimum of 20 micrograms.” A client can pin or unpin a nutrient, but only the iPhone can choose which ones a nackly goals widget shows. Try “Set my calorie maximum to 2,000 kcal, my fiber minimum to 25 g and my saturated fat maximum to 15 g.” These are example inputs. Each `set_target` call edits one goal, for example `{"key":"calories","direction":"max","amount":2000}`. Optional `unit` converts mass to catalog units. Use `remove_target` with a nutrient key to stop tracking it. `set_goals` preserves targets when omitted and replaces the complete list when supplied. Meals and saved foods accept `nutrients` such as `{"fiber":5,"saturatedFat":1.2}`. Use the map and `get_today.targets` for unknown counts, remaining amounts and pace. Numeric protein fields remain for older clients. Update all clients before dropping protein.

## Pace, Apple Watch and Siri

Under Settings → Goals, set wake time and bedtime in 24-hour HH:MM format on the same calendar day, in the diary time zone. The default is 07:00 to 23:00. The white calorie marker moves linearly from wake time to bedtime. Each nutrient marker tracks the fraction of daily calories eaten, capped at its goal. For example, 1,000 of 2,000 kcal puts the marker at 75 g of a 150 g goal, independent of the clock. If you count activity, both follow the day's total, and nutrient goals keep their amounts. These are visual reference points. The MCP get_today result includes pace and the grams behind protein pace. To change hours through set_goals send both wake and sleep with the goals. Omitting both preserves existing hours.

Open nackly on iPhone to sync the read-only Watch app. Add Daily target and select a nutrient, or use the existing Calorie pace and Protein pace complications to rectangular watch-face slots. WatchConnectivity transfers the most recent summary, including the diary zone and waking hours. The Watch never receives the session or food entries. Refresh on the Watch asks the paired phone to fetch fresh totals using its limited widget credential. If the phone or server is unavailable, check the last sync time and open nackly on the phone to reconnect. WidgetKit controls complication and widget refresh timing.

### Count activity

Off by default. In setup, or in Settings → Activity and Health, enter your calorie goal for a day you barely move and choose Count my activity. A maintenance number usually includes normal movement, which would count twice. If you turn it on from a chat app, the iPhone sends nothing until you open that setting and choose Read activity on this iPhone.

| Choice                           | Runs, walks, rides and other workouts with distance | Everything else, strength included |
| -------------------------------- | --------------------------------------------------- | ---------------------------------- |
| Lower, for losing weight         | 70% of active calories                              | 40%                                |
| Standard, for maintaining        | 90%                                                 | 50%                                |
| Higher, for full fuel or gaining | 100%                                                | 60%                                |

Only the 70% has research behind it: in [a study of 1,754 adults](https://pmc.ncbi.nlm.nih.gov/articles/PMC8551017/), about 72% of the extra calories from activity showed up as extra calories burned that day. The rest are judgment, and a Watch's calories are often far off. Your weight over a few weeks is the better check. The app rounds what activity adds to 10 kcal. In the app, the widgets and on the Watch, the calorie bar shows it at the end in a second color.

The iPhone sends two totals for the day, one for workouts with distance and one for everything else, and only when what counts has changed by about 30 kcal, or 100 within ten minutes. Use one iPhone for this: with two, the last one to send wins. While nackly is closed, iOS wakes it about hourly if Health has something new. iOS decides the exact time, and Health can't be read while the phone is locked, so the totals can be older. To update widgets, the Watch and chat apps right after a workout, open nackly. Closing nackly by swiping it away can stop the hourly updates until you open it again. If Health shows nackly nothing, the base goal applies and the app says so. iOS doesn't tell apps whether you refused access. To check, open the Health app, tap your picture, then Apps, then nackly.

### Log with Siri on iPhone

Open the updated nackly app once after connecting to refresh its private credentials and favorite names. Unlock the phone when prompted. Siri asks for confirmation before writing. If you reconnect with different credentials or someone changes the selected favorite, start the request again. After logging, nackly clears the matching reminder only when the server confirms the meal is still in that slot.

- “Siri, log a meal in nackly.” Describe the food and portion, for example “two eggs on toast for breakfast.” The optional “for breakfast” ending uses your configured slot name. Omit it to leave the meal unassigned.
- “Siri, log a favorite in nackly.” Choose a regular, or try “Log my smoothie in nackly” if the favorite is named “my smoothie.” Wait for the portion and nutrition readback. Say cancel to stop.
- “List my favorites in nackly,” “Save a favorite in nackly,” or “Manage a favorite in nackly.” Read, rename, correct calories, protein or serving label, or remove a regular. These leave previous meals alone. A serving label change does not recalculate nutrients.
- In Shortcuts, configure Log a meal with optional calories, protein, serving and slot. Supply “Also save as a new favorite” only to request both operations together. Existing names are protected from accidental replacement.

Estimates are off by default. In Settings → Siri and widgets, enable on-device estimation on a supported iOS 26 or later iPhone with Apple Intelligence available. Only the food and portion go to the local model. Check the estimate, especially for mixed dishes. Decline it to enter calories. When unavailable, Siri asks for calories directly. Unknown protein stays blank. No cloud model or API key is required. Saving needs network access to your nackly server. If an acknowledgement is unclear, check the diary before asking again. Refresh nackly to pick up changes from MCP and sync HealthKit. Watch Siri stays read-only.

On iPhone, try “Siri, set my fiber target in nackly” or “Set a target in nackly” and choose Calories. Specify minimum or maximum and the amount in the unit above. Confirm the amount and unit before saving. “Remove my fiber target in nackly” also requires confirmation. The phone uses an unlocked, app-private Keychain credential limited to those two actions and the day's two activity totals. Connect or refresh nackly once after updating. Pull to refresh after remote changes.

Try “Siri, check my fiber in nackly”, “Siri, check my calorie pace in nackly” or “Siri, check my protein pace in nackly”. These authenticated App Shortcuts read the current summary on iPhone and the last synced summary on Apple Watch. They do not log food or call an AI service.

For simulator testing, install the iOS and watchOS runtimes in Xcode. Pair an Apple Watch simulator to Today Preview in Devices and Simulators. The next npm run simulator installs the embedded Watch app on that pair. After upgrading an older checkout, regenerate the ignored native project as below.

## iOS

On a Mac with a configured Xcode, CocoaPods and Node, run `cd mobile && npm ci`. Set EXPO_PUBLIC_SERVER in mobile/.env.local to your Worker origin. This public URL is bundled into the app. Change the bundle and App Group identifiers consistently when using your own team: the Worker's `APPLE_BUNDLE_ID`, app.json, the three expo-target.config.js files under mobile/targets, the `group` constant in mobile/targets/widget/_shared/Pace.swift, mobile/.maestro/diary.yaml, scripts/test-ios.sh and the generated.entitlements file in each target folder.

Deploy the Worker before you install a newer app build. The app can depend on routes that an older Worker lacks. Run `npx expo prebuild --clean -p ios` from mobile. This regenerates the ignored ios directory. Keep custom native code in modules and targets. Open ios/Today.xcworkspace, select your signing team for Today, TodayWidget, TodayWatch and TodayComplications and run on your iPhone. Use a Release build for standalone use away from Metro. Expo Go lacks these native extensions.

Choose New to nackly? Use an invite, enter your code, choose Continue with Apple and set goals. Signing in again later needs no code: choose Continue with Apple on the first screen. Connection details there shows the server address. New accounts open a six-step guide for goals, activity, Claude or ChatGPT, Siri, Apple Watch and widgets, with optional Apple Health export. The chat step shows the address to copy, the steps for each app and whether one is connected. Skip any step or close it and return through Settings → Review setup. Saving in the guide updates only the fields you changed in a single transaction. Clearing an existing protein amount removes that target. Apple shares your name only if you allow it, and you can change it under Settings → Account. Enable Health access in Settings → Activity and Health if desired. Add the nackly widget from the iOS widget gallery. WidgetKit schedules refreshes. Open the app for the latest totals. Pull to refresh after remote edits. The app shows a cached diary offline and requires connectivity for writes.

In-app chat is off. It uses a separate, billable OpenAI API key, and the operator pays for everyone's use. Configuring `OPENAI_API_KEY` does not turn it on. That also needs `CHAT_ENABLED` set to `"true"` in vars. CHAT_MODEL can select a compatible multimodal Chat Completions model. Only sending a message shares the current diary with any activity total, regulars, pantry, recent chat and an optional photo with OpenAI. Use iOS keyboard dictation for voice. Review meal drafts before logging. Remote MCP logging works without this key.

## Privacy and sync

Siri uses separate iPhone credentials for targets, meal logging and favorite edits. Saving and logging together requires both permissions from the same phone session. Revoking that session also revokes its Siri and widget access.

Food, times, goals, saved meals and revisions are private to each person's account. So are today's two activity totals, if you count activity. Each day overwrites the last, and turning it off deletes them. For each day you log a meal, change a goal or count activity, the database also keeps the goals that applied. That calorie goal includes activity, so the calories activity added can be worked out for past days, even after you turn it off. A meal added after its day has ended doesn't add goals for that day. Whoever operates the deployment can read its database. It holds each person's Apple user id, time zone and, if shared, name, and the time zone each meal was logged in, but never an email address. Sessions, widget and Siri credentials, secret keys and invite codes are stored only as keyed hashes, and Apple refresh tokens are encrypted. Removed meals are retained as tombstones for sync. Sign out revokes this phone's session and its widget and Siri credentials, and clears local data, including secret keys saved in its Keychain. Those keys keep working until you revoke them. Without a connection you can still clear the phone, then revoke its session from another one. Sign out before you give a phone away. Deleting the app alone leaves the session active until you revoke it. Your diary and Apple Health records stay. After 180 days without use, a phone must sign in again. The widget's and Siri's keys keep working while they or nackly itself are in use.

Delete account removes your diary, goals, keys, connections and diagnostics from the database and revokes the app's access at Apple. If Apple is unreachable, that step retries hourly for up to 30 days. Samples already in Apple Health stay there. Remove them in the Health app.

The diary follows your iPhone's time zone. After you travel, open nackly once. Until then, widgets, reminders and chat apps keep the old zone. Connected chat apps can see the zone. With two iPhones on one account, the diary follows the one that last changed zone or signed in. The other can take it back under Settings → Account. A meal keeps the day and clock time where you logged it. After you fly west, meals already logged on the next day show again when that day comes. Apple Health stores the exact moment and shows it in the phone's current zone. If you count activity, today's total goes back to the base goal until the iPhone sends it again.

Revoke a lost phone, app or key from another signed-in iPhone. Do not publish deployment config, credentials, health records or screenshots of personal data.

Apple Health export is optional and includes historical meals. Only known amounts with a matching HealthKit type are written. Added sugar stays in nackly. Clearing a nutrient removes its previously exported sample. Health may request additional write permissions when a new type first appears. One phone should perform export. Sync identifiers include the account, so two people using one iPhone keep separate Health records. Stable identifiers and revisions handle repeated deliveries and corrections. Changes sync whenever nackly refreshes. While it is closed, they also sync after a meal logged with Siri and when iOS wakes the app, about hourly at best. iOS decides the exact time, and a locked phone waits for the next one. The first export, and a meal that needs a permission Health hasn't asked for yet, wait until nackly is open. Failed changes stay pending while other meals continue exporting. Retries read the latest version, including deletions. Test on a physical phone with read access denied, then enabled, and verify an added, corrected and removed meal in Health. Check both widgets in every size, offline behavior, midnight rollover and reconnecting.

MIT licensed. Dependencies retain their respective licenses.

## Keep a simulator for hands-on testing

After installing the dependencies below, run `npm run simulator` in mobile. This builds the app and widget, opens an iPhone 17 Pro called **Today Preview**, and starts a loopback-only server on port 4189. Choose Open demo diary to start. This simulator keeps its Health store, widget layout and local SQLite diary between sessions. Only enter test data. Stop the server with Ctrl+C and rerun the same command to resume.

The first launch seeds three example meals. Enable Apple Health in Settings → Activity and Health to try exporting them and displaying active energy. A new simulator has no activity samples, so the app may show Unavailable until you add an Active Energy value in the simulator's Health app. Long-press the Home Screen and choose Edit → Add Widget → nackly to try the nackly and nackly goals widgets. The preview does not use the hosted diary or ChatGPT connection.

## Build numbers and captures

Use the mobile npm scripts for numbered builds. Settings shows the label, e.g. `261227.03-PR20`. The date is the New York calendar day when the build starts. Local builds reserve the next sequence in this checkout, including failed attempts. Set `TODAY_PR=20` locally for a PR suffix. GitHub Actions uses the Verify run number (padded to at least two digits) and the PR number automatically. Reruns have an attempt suffix on their downloads. Local and CI counters are independent. The phone, widget, Watch and complications use the same numeric portion as their Apple build version.

- Open `mobile/screenshots/index.html` to browse captures by date and build. Browser and Maestro runs archive success and failure images automatically. From the repository root, use `node scripts/build.mjs add 261227.03 path/to/screenshot.png` for additional synthetic captures of an existing build. Duplicate filenames are rejected.
- Open `mobile/artifacts/index.html` for local build products, manifests, test output and available debug symbols. Each build records the commit and whether local changes were present. Older groups use capture dates when a build stamp is unavailable. Run `node scripts/build.mjs index` to refresh both indexes.
- For a provisioned iPhone build, set `APPLE_TEAM_ID` in your shell and run `npm run build:phone` from mobile. With this repository's bundle ID it uses the server in `scripts/phone-server.sh`. With your own, also set `EXPO_PUBLIC_SERVER` in your shell. This build doesn't read `mobile/.env.local`. This archives a signed device app locally without installing it. If your generated workspace predates build numbering, regenerate it once with Expo as described above. Direct Xcode builds bypass the catalog.
- To install that build too, set `TODAY_PHONE` to the iPhone's identifier, shown in Xcode under Window → Devices and Simulators. On a new Mac, first sign in to Xcode with an account on the team. On the iPhone, connect it by USB, tap Trust and turn on Developer Mode. The first build registers the iPhone with the team and creates the Mac's signing certificate. Later builds can also update the app's signing details at Apple. The saved app is made for that iPhone's model. After the first install, the iPhone only needs to be on the same Wi-Fi as the Mac.
- Both folders are gitignored. Keep signed builds, private logs and personal data local. CI retains synthetic UI captures, reports, failure traces and unsigned simulator builds for seven days. Local archives stay until removed.

## Automated UI testing

Run `npm ci` in the repo root and `npm ci` inside mobile. Run the following commands from mobile.

| Command                           | Result                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run preview`                 | Starts a React Native Web demo at http://127.0.0.1:4187 with sample meals and an in-memory database.                                                                           |
| `npx playwright install chromium` | Installs the test browser once.                                                                                                                                                |
| `npm run test:ui`                 | Tests goals, validation, logging, editing, deletion, favorites, lost responses, offline cache and small screens. Archives screenshots, a Playwright report and failure traces. |
| `npm run test:ios`                | Builds the iOS app and widget against the local demo, runs Maestro on a new iPhone 16 simulator and deletes only that simulator on exit.                                       |

Stop the preview before running either UI suite because they share the same port. When a Maestro step fails, check the screenshot and UI hierarchy saved under `mobile/artifacts/<date>/<build>/native` before rerunning. The preview always uses fake data. Web tests use the same React Native components, with substitutes for Keychain, native icons and deletion confirmation. Use the iOS build for HealthKit, widget and permission testing.

On a Mac, finish Xcode setup and install an iOS simulator runtime. Install Maestro with `brew tap mobile-dev-inc/tap` and `brew install mobile-dev-inc/tap/maestro openjdk@21`. The test script finds Homebrew Java without editing your shell profile. It saves native build output and screenshots under `mobile/artifacts/<date>/<build>/native`.

## Continuous delivery

Verify runs on pull requests, pushes to main and manual dispatches. The Worker and browser tests gate production. The simulator build runs independently. Deployments are serialized and skip older commits. Keep D1 migrations compatible with the previous Worker during rollout.

To enable deployments on your own fork, allow only the main branch in the production environment. Set its CLOUDFLARE_ACCOUNT_ID variable, WRANGLER_CONFIG secret (the contents of wrangler.local.json), and CLOUDFLARE_API_TOKEN secret (a dedicated account-scoped token with Workers Scripts Edit and D1 Edit). Keep the Worker secrets on the Worker. The deploy job checks that each required name is present before it changes anything. Run these commands from a trusted checkout after configuring the environment. The first prompts privately for the token.

```sh
gh secret set CLOUDFLARE_API_TOKEN --env production
gh variable set DEPLOY_ENABLED --body true
gh workflow run verify.yml --ref main
```

Install the CodeRabbit GitHub App for your repository to activate automatic reviews. Dependabot checks both npm projects and GitHub Actions weekly.

### TestFlight

A push to main can also build the iPhone app, sign it and upload it to TestFlight for internal testers. It waits for the deploy, so deployments must be on, and for the simulator build. It skips a commit that main has passed. Its build number is the usual one with the attempt added, such as 261230.305.1. It is off until you turn it on:

1. In App Store Connect, add the app under its bundle ID. Under Users and Access → Integrations, make a team key with the Admin role. Lower roles can upload but not sign.
2. In GitHub, make a `testflight` environment that allows only the main branch. Do this before adding any secret or the variable. An Admin key reaches your whole developer account.
3. Add these secrets to that environment: `APP_STORE_KEY_ID`, `APP_STORE_ISSUER_ID`, `APP_STORE_KEY` (the text of the .p8 file) and `APPLE_TEAM_ID`.
4. For your own deployment, add the repository variable `TODAY_SERVER` with your Worker's https address. With your own bundle ID the build stops without it.
5. Add the repository variable `TESTFLIGHT_ENABLED` with the value `true`. Delete it to stop the builds.
6. After the first upload, make an internal group in TestFlight with automatic distribution, and add yourself.

Apple checks a build after the upload and reports problems by email, so a passed job doesn't prove the build arrived. If an upload fails halfway, rerun all the jobs. Rerunning only the last one repeats the build number. A build works for 90 days.

TestFlight builds use Apple's production push service, and the Worker sends to one service at a time. Set the `APNS_*` secrets, with `APNS_ENVIRONMENT` as `production`, once your main phone runs a TestFlight build. A phone with a build installed from a Mac then gets no pushes. Reminders already on there keep working, but don't turn them off and on again.

## Diagnostics

Open Settings → Diagnostics for the latest 100 events. Filter by client or turn on Issues only to see failures and unavailable device operations. A short reference on app or MCP errors links related events. HTTP 200 on an MCP transport can accompany a tool-level 409 for a stale edit. An unavailable connection is shown as 204 and a cached response as 304 for device outcomes. Events without a paired report show only Worker handling time.

The operator can see events for the whole deployment, without user ids. With the private .env.operator file configured, run `npm run diagnostics` from the repository root, `npm run diagnostics -- --issues` to query issues across the retained rows, or `npm run diagnostics -- ab12cd34` with the eight-character reference. In the app you see only your own events. OAuth tools, secret keys and the widget credential can't read the feed.

Diagnostics pairs the app or widget report with the original request ID. Server time covers handling the request. App time covers the round trip through JSON decoding. Widget time covers preparing the timeline, including the fetch. A timeline report means the widget prepared fresh data. It cannot confirm when iOS painted the Home Screen or whether a push caused a refresh. Cached and unavailable reports appear under Issues only. Superseded means another refresh replaced the snapshot in flight. An HTTP refusal still produces a separate device refresh note. Apple accepting a push is a separate event.

Successful Health export pages keep server timing only, so replaying a long history adds no client reports. Failed HTTP responses still accept client timings.

The widget posts a small receipt using its existing credential and queues a bounded fallback for the app. The app batches reports on sync or when you open Diagnostics. If the device is offline or suspended, a report may arrive late or be missing. Reports contain only the request ID, fixed labels, completion time and duration. They expire with the server request.

The Worker records a random request ID, timestamp, fixed source and operation labels, status and elapsed milliseconds. Source labels are diagnostic hints. Clients without a recognizable callback, user agent or origin appear as mcp. Failures before sign-in belong to nobody, so only the operator sees them. They are sampled once per source and operation per five minutes per running Worker isolate. A web sign-in that stopped says why in its label: `authorize_unknown` (the client's registration isn't known, or hasn't arrived yet), and `_browser` (another browser) or `_expired` (too late, or already used) after `authorize` or `callback`. The event table never receives meal content, photos, health values, credentials, raw URLs, exception text or chat transcripts. Reads exclude events older than seven days. Each insert caps the table at 20,000 rows for the whole deployment, and an hourly scheduled cleanup deletes expired rows.

Phone and Watch outcomes are best effort. The Watch sends the latest batch via WatchConnectivity. Open nackly on both devices after a failed sync. The iPhone coalesces native outcomes until a successful upload. In-memory app network failures require a subsequent refresh in the same process. A crash, Siri recognition failure before the intent starts, or a request blocked before it reaches the Worker may leave no event. The simulator uses its own local event database.
