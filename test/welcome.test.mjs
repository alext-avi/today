import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  complications,
  exportText,
  goalRequest,
  phrases,
  startingGoals,
  watchText,
  widgetText,
} from "../mobile/welcome.ts";
import { schemas } from "../worker/diary.ts";

const source = (path) =>
  readFileSync(new URL("../mobile/targets/" + path, import.meta.url), "utf8");
const empty = { goals: null, targets: [] };
const fields = { calories: "", protein: "", wake: "07:00", sleep: "23:00" };
const fiber = { key: "fiber", amount: 25, direction: "min", pinned: false };
const protein = { key: "protein", amount: 120, direction: "max", pinned: true };
const existing = {
  goals: { calories: 2000, protein: 120, wake: "06:30", sleep: "22:00" },
  targets: [
    { ...fiber, total: 3, unknown: 1, status: "behind", remaining: 22 },
    { ...protein, total: 3, unknown: 0, status: "within", remaining: 117 },
  ],
};

test("a new person starts blank, with no suggested goal", () => {
  assert.deepEqual(startingGoals(empty), fields);
  assert.equal(goalRequest(empty, fields), null);
});
test("goals accept a required calorie amount and an optional protein amount", () => {
  const send = (v) => {
    const body = goalRequest(empty, { ...fields, ...v });
    if (body) schemas.set_goals.parse(body);
    return body;
  };
  assert.deepEqual(send({ calories: " 2100 " }), {
    calories: 2100,
    wake: "07:00",
    sleep: "23:00",
  });
  assert.deepEqual(send({ calories: "2100", protein: "120,5" }).targets, [
    { key: "protein", amount: 120.5, direction: "min", pinned: true },
  ]);
  for (const bad of [
    { calories: "0" },
    { calories: "50001" },
    { calories: "2100.5" },
    { calories: "-5" },
    { calories: "2100", protein: "0" },
    { calories: "2100", protein: "1.2345" },
    { calories: "2100", protein: "1000001" },
    { calories: "2100", protein: "lots" },
    { calories: "2100", wake: "23:00", sleep: "07:00" },
    { calories: "2100", wake: "7:00" },
  ])
    assert.equal(send(bad), null, JSON.stringify(bad));
});
test("reopening the flow never changes targets it does not show", () => {
  const start = startingGoals(existing);
  assert.deepEqual(start, {
    calories: "2000",
    protein: "120",
    wake: "06:30",
    sleep: "22:00",
  });
  // An untouched protein amount leaves every stored target alone.
  assert.deepEqual(goalRequest(existing, { ...start, calories: "1900" }), {
    calories: 1900,
    wake: "06:30",
    sleep: "22:00",
  });
  assert.deepEqual(goalRequest(existing, { ...start, protein: "90" }).targets, [
    fiber,
    { ...protein, amount: 90 },
  ]);
  assert.deepEqual(goalRequest(existing, { ...start, protein: "" }).targets, [
    fiber,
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
