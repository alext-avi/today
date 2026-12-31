import { test } from "node:test";
import assert from "node:assert/strict";
import { parts, problems } from "../scripts/check-signing.mjs";
const app = "Today.app";
const signed = () =>
  Object.fromEntries(
    Object.entries(parts).map(([part, keys]) => [
      part,
      Object.fromEntries(
        keys.map((key) => [
          key,
          key === "aps-environment" ? "production" : ["x"],
        ]),
      ),
    ]),
  );
test("a TestFlight build keeps every permission", () => {
  assert.deepEqual(problems(signed(), signed()), []);
  // Lost before the build was signed, so both sides lack it.
  for (const [part, keys] of Object.entries(parts))
    for (const key of keys) {
      const lost = signed();
      delete lost[part][key];
      assert.deepEqual(problems(lost, lost), [part + " has no " + key]);
    }
  // Listed, but without an app group.
  const empty = signed();
  empty[app]["com.apple.security.application-groups"] = [];
  assert.equal(problems(empty, empty).length, 1);
  const apart = signed();
  apart["Today.app/PlugIns/TodayWidget.appex"][
    "com.apple.security.application-groups"
  ] = ["y"];
  assert.deepEqual(problems(apart, apart), [
    "Today.app/PlugIns/TodayWidget.appex has another app group",
  ]);
  // All four changed together, so they agree but the app's code doesn't.
  const moved = signed();
  for (const part of Object.values(moved))
    part["com.apple.security.application-groups"] = ["y"];
  assert.equal(problems(signed(), moved).length, 4);
  // Added to the app later, but not to the list.
  const built = signed();
  built[app].camera = true;
  assert.deepEqual(problems(built, signed()), [app + " has no camera"]);
});
test("a TestFlight build uses production push and no debugging", () => {
  const wrong = signed();
  wrong[app]["aps-environment"] = "development";
  wrong[app]["get-task-allow"] = true;
  assert.deepEqual(problems(wrong, wrong), [
    app + " uses the development push service",
    app + " is a development build",
  ]);
});
