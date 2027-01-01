import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the widget keeps the 825 single and group lines distinct", () => {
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
  assert.ok(!seen.has("Room to jot"));
  assert.ok(lines.slotMissing.afternoon.short.includes("Meal to log?"));

  for (const slot of Object.values(lines.slotMissing)) {
    for (const text of [...slot.long, ...slot.short]) {
      assert.doesNotMatch(text, /\b(room|page|space)\b/i);
    }
    for (const text of [...slot.long, ...slot.short])
      assert.match(text, /\blog(?:ged|ging)?\b/i);
    assert.ok(slot.short.every((text) => !text.includes("{slot}")));
    assert.ok(slot.long.every((text) => text.includes("{slot}")));
  }
  // A pair names both goals. A narrower widget can then fall back to a
  // visible single goal without implying which hidden goal it refers to.
  for (const [first, second] of [
    ["met", "behind"],
    ["met", "met"],
    ["over", "met"],
  ]) {
    const pair = lines.pairs[first][second];
    assert.equal(pair.long.length, 12);
    for (const text of pair.long) {
      assert.deepEqual(text.match(/\{[^}]*\}/g)?.sort(), ["{goal2}", "{goal}"]);
      assert.ok(!seen.has(text));
      seen.add(text);
    }
  }
  assert.equal(seen.size, 861);
});

test("only the Home Screen widgets leave out the plus after a total", () => {
  const amounts = (path) =>
    readFileSync(
      new URL(`../mobile/targets/${path}`, import.meta.url),
      "utf8",
    ).match(/\bt\.amounts(\(.*?\))?/g);
  assert.deepEqual(amounts("widget/Widget.swift"), [
    "t.amounts(plus: false)",
    "t.amounts(plus: false)",
  ]);
  assert.deepEqual(amounts("watch/TodayWatch.swift"), ["t.amounts"]);
  assert.deepEqual(amounts("watchface/Complications.swift"), ["t.amounts"]);
});
