import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  afterSave,
  complications,
  exportText,
  goalWrites,
  phrases,
  startingGoals,
  watchText,
  widgetText,
} from "../mobile/welcome.ts";
import { diary } from "../worker/diary.ts";
import { database } from "./database.mjs";

const source = (path) =>
  readFileSync(new URL("../mobile/targets/" + path, import.meta.url), "utf8");
const blank = {
  calories: "",
  protein: "",
  wake: "07:00",
  sleep: "23:00",
  proteinGoal: null,
};
const find = (s) => s.targets.find((t) => t.key === "protein");
const apply = async (d, writes) => {
  for (const { action, input } of writes) await d.apply(action, input);
};
const stored = async (d) => {
  // goals.protein and proteinEnabled copy the protein target for older apps.
  const { goals, targets } = await d.today();
  delete goals?.protein;
  delete goals?.proteinEnabled;
  return {
    goals,
    targets: targets.map(({ key, amount, direction, pinned }) => ({
      key,
      amount,
      direction,
      pinned,
    })),
  };
};
const existing = async () => {
  const d = diary(database(), "UTC");
  await d.apply("set_goals", {
    calories: 2000,
    calorieDirection: "min",
    wake: "06:30",
    sleep: "22:00",
    targets: [
      { key: "fiber", amount: 25, direction: "min", pinned: false },
      { key: "protein", amount: 120, direction: "max", pinned: true },
    ],
  });
  return d;
};

test("a new person starts blank, with no suggested goal", async () => {
  const start = startingGoals(await diary(database(), "UTC").today());
  assert.deepEqual(start, blank);
  assert.equal(goalWrites(start, start), null);
});
test("a new person's goals are stored, with protein optional", async () => {
  for (const [protein, targets] of [
    ["", []],
    [
      "120,5",
      [{ key: "protein", amount: 120.5, direction: "min", pinned: true }],
    ],
  ]) {
    const d = diary(database(), "UTC");
    await apply(
      d,
      goalWrites(blank, { ...blank, calories: " 2100 ", protein }),
    );
    const after = await stored(d);
    assert.equal(after.goals.calories, 2100);
    assert.deepEqual(after.targets, targets);
  }
});
test("invalid goals cannot be saved", () => {
  for (const bad of [
    { calories: "0" },
    { calories: "50001" },
    { calories: "2100.5" },
    { calories: "-5" },
    { protein: "0" },
    { protein: "1.2345" },
    { protein: "1000001" },
    { protein: "lots" },
    { wake: "23:00", sleep: "07:00" },
    { wake: "7:00" },
  ])
    assert.equal(
      goalWrites(blank, { ...blank, calories: "2100", ...bad }),
      null,
      JSON.stringify(bad),
    );
});
test("saving changes only what was edited", async () => {
  for (const [edit, change] of [
    [{}, () => {}],
    [{ protein: "120.0" }, () => {}],
    [{ calories: "1900" }, (s) => (s.goals.calories = 1900)],
    [{ wake: "05:00" }, (s) => (s.goals.wake = "05:00")],
    [{ protein: "90" }, (s) => (find(s).amount = 90)],
    [
      { protein: "" },
      (s) => (s.targets = s.targets.filter((t) => t.key !== "protein")),
    ],
  ]) {
    const d = await existing();
    const start = startingGoals(await d.today());
    const expected = await stored(d);
    change(expected);
    await apply(d, goalWrites(start, { ...start, ...edit }));
    assert.deepEqual(await stored(d), expected, JSON.stringify(edit));
    // Going back afterwards starts from what was saved.
    const next = { ...start, ...edit };
    const again = afterSave(start, next);
    assert.deepEqual(goalWrites(again, next), []);
    assert.deepEqual(
      again.proteinGoal,
      startingGoals(await d.today()).proteinGoal,
    );
  }
});
test("changes made elsewhere while the screen is open survive a save", async () => {
  const d = await existing();
  const start = startingGoals(await d.today());
  const add = { key: "potassium", amount: 3000, direction: "min" };
  await d.apply("set_target", add);
  await d.apply("set_target", {
    key: "protein",
    amount: 150,
    direction: "max",
  });
  await d.apply("set_goals", { calories: 2000, wake: "08:00", sleep: "21:00" });
  await apply(d, goalWrites(start, { ...start, calories: "1900" }));
  const after = await stored(d);
  assert.equal(after.goals.calories, 1900);
  assert.equal(after.goals.wake, "08:00");
  assert.deepEqual(after.targets.map((t) => [t.key, t.amount]).sort(), [
    ["fiber", 25],
    ["potassium", 3000],
    ["protein", 150],
  ]);
});
test("status text separates a failed check from a missing connection", () => {
  const all = [null, "none", "paired", "installed"].map(watchText);
  assert.equal(new Set(all).size, 4);
  assert.match(all[0], /couldn’t check/i);
  assert.match(widgetText(null), /couldn’t check/i);
  assert.match(widgetText(0), /no today widget/i);
  assert.match(widgetText(1), /1 today widget /i);
  assert.match(widgetText(3), /3 today widgets /i);
  assert.equal(
    new Set([null, "undecided", "denied", "allowed"].map(exportText)).size,
    4,
  );
});
test("every phrase and complication shown exists in the native targets", () => {
  const shortcuts = source("watch/_shared/Shortcuts.swift");
  for (const p of phrases.flatMap((g) => g.say)) {
    assert.match(p, / in Today$/);
    const swift = '"' + p.replace(/Today$/, "\\(.applicationName)") + '"';
    assert.ok(shortcuts.includes(swift), p);
  }
  const face = source("watchface/Complications.swift");
  for (const c of complications)
    assert.ok(face.includes(`.configurationDisplayName("${c}")`), c);
});
