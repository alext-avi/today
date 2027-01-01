import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the widget has the approved sets of 825 distinct lines", () => {
  const source = readFileSync(
    new URL("../mobile/targets/widget/Lines.swift", import.meta.url),
    "utf8",
  );
  const lines = JSON.parse(source.split('"""')[1]);
  const seen = new Set();
  function check(set, long = 11, short = 11) {
    assert.equal(set.long.length, long);
    assert.equal(set.short.length, short);
    for (const line of [...set.long, ...set.short]) {
      assert.ok(line.trim() && !seen.has(line), line);
      seen.add(line);
    }
  }
  for (const group of [
    lines.nothingLogged,
    lines.slotMissing,
    ...Object.values(lines.allGoals),
    ...Object.values(lines.goalToReach),
    ...Object.values(lines.limit),
  ]) {
    for (const part of ["morning", "afternoon", "evening"]) check(group[part]);
  }
  for (const goal of ["protein", "fiber", "calories"])
    for (const state of Object.values(lines.special[goal])) check(state, 6, 5);
  assert.equal(seen.size, 825);
});
