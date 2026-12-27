import { readFileSync } from "node:fs";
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
console.log("Siri shortcuts present on iPhone and excluded from Watch");
