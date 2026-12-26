import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { matches, matchesWidget, validOwnerKey } from "../worker/credentials.mjs";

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
