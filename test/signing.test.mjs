import { test } from "node:test";
import assert from "node:assert/strict";
import { problems } from "../scripts/check-signing.mjs";
test("a TestFlight build keeps every permission and uses production push", () => {
  const built = {
    app: { "aps-environment": "development", health: true, groups: ["a"] },
    watch: { groups: ["a"] },
  };
  const signed = {
    app: { "aps-environment": "production", health: true, groups: ["a"] },
    watch: { groups: ["a"], "get-task-allow": false },
  };
  assert.deepEqual(problems(built, signed), []);
  assert.deepEqual(problems(built, { app: signed.app }), [
    "watch has no groups",
  ]);
  assert.deepEqual(
    problems(built, {
      ...signed,
      watch: { groups: [], "get-task-allow": true },
    }),
    ["watch has no groups", "watch is a development build"],
  );
  assert.deepEqual(problems(built, built), [
    "app uses the development push service",
  ]);
});
