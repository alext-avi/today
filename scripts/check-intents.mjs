import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const load = (path) =>
  JSON.parse(
    readFileSync(path + "/Metadata.appintents/extract.actionsdata", "utf8"),
  );
const phone = load(process.argv[2]);
const watch = load(process.argv[2] + "/Watch/TodayWatch.app");
for (const intent of [
  "SetTargetIntent",
  "RemoveTargetIntent",
  "LogMealIntent",
  "LogFavoriteIntent",
  "ListFavoritesIntent",
  "SaveFavoriteIntent",
  "ManageFavoriteIntent",
]) {
  assert.ok(
    phone.autoShortcuts.some((s) => s.actionIdentifier === intent),
    "Missing shortcut " + intent,
  );
  assert.equal(
    phone.actions[intent].authenticationPolicy,
    phone.actions.BudgetIntent.authenticationPolicy,
  );
  assert.ok(!watch.actions[intent], "Unexpected Watch action " + intent);
}
// People see nackly everywhere. Siri still accepts the app's earlier name.
const info = (part = "") =>
  JSON.parse(
    execFileSync("plutil", [
      ...["-convert", "json", "-o", "-"],
      join(process.argv[2], part, "Info.plist"),
    ]),
  );
const watchApp = "Watch/TodayWatch.app";
for (const part of [
  "",
  "PlugIns/TodayWidget.appex",
  watchApp,
  watchApp + "/PlugIns/TodayComplications.appex",
])
  assert.equal(info(part).CFBundleDisplayName, "nackly", part || "the app");
for (const part of ["", watchApp])
  assert.deepEqual(info(part).INAlternativeAppNames, [
    { INAlternativeAppName: "Today" },
  ]);
console.log("Siri shortcuts present on iPhone and excluded from Watch");
