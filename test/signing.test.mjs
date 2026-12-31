import { test } from "node:test";
import assert from "node:assert/strict";
import { problems } from "../scripts/check-signing.mjs";
const group = { "com.apple.security.application-groups": ["group.example"] };
const good = {
  ".": {
    ...group,
    "aps-environment": "production",
    "com.apple.developer.applesignin": ["Default"],
    "com.apple.developer.healthkit": true,
    "com.apple.developer.healthkit.background-delivery": true,
  },
  "PlugIns/TodayWidget.appex": { ...group, "aps-environment": "production" },
  "Watch/TodayWatch.app": group,
  "Watch/TodayWatch.app/PlugIns/TodayComplications.appex": group,
};
const check = (part, change) =>
  problems((p) => (p === part ? { ...good[p], ...change } : good[p]));
test("a TestFlight build keeps every permission and uses production push", () => {
  assert.deepEqual(check(), []);
  assert.deepEqual(check(".", { "com.apple.developer.healthkit": undefined }), [
    ". has no com.apple.developer.healthkit",
  ]);
  assert.match(
    check("PlugIns/TodayWidget.appex", {
      "aps-environment": "development",
    })[0],
    /development push/,
  );
  assert.match(
    check("Watch/TodayWatch.app", { "get-task-allow": true })[0],
    /development build/,
  );
  assert.equal(
    check("Watch/TodayWatch.app/PlugIns/TodayComplications.appex", {
      "com.apple.security.application-groups": [],
    }).length,
    1,
  );
});
