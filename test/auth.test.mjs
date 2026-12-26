import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  matches,
  matchesWidget,
  matchesTargets,
  validOwnerKey,
} from "../worker/credentials.mjs";

test("widget credentials require the same owner key minimum as the diary", () => {
  for (const key of [undefined, "", "x".repeat(31), "x".repeat(32)]) {
    const widget = createHash("sha256")
      .update("widget:" + key)
      .digest("hex");
    const valid = key?.length === 32;
    assert.equal(validOwnerKey(key), valid);
    assert.equal(matches(key, key), valid);
    assert.equal(matchesWidget(key, widget), valid);
    assert.equal(matchesWidget(key, key), false);
    assert.equal(matches(key, widget), false);
  }
});

test("Siri goal credentials and read-only widget credentials are separate", () => {
  const key = "k".repeat(32);
  const derive = (prefix, owner = key) =>
    createHash("sha256")
      .update(prefix + ":" + owner)
      .digest("hex");
  assert.ok(matchesTargets(key, derive("targets")));
  assert.ok(!matchesTargets("short", derive("targets", "short")));
  assert.ok(!matchesTargets(key, derive("widget")));
  assert.ok(!matchesWidget(key, derive("targets")));
  assert.ok(!matches(key, derive("targets")));
});
