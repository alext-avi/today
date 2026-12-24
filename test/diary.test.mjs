import test from "node:test";
import assert from "node:assert/strict";
import { database } from "./database.mjs";
import { diary, localDay } from "../worker/diary.ts";
import { chat } from "../worker/chat.ts";
const zone = "America/New_York",
  now = new Date("2026-03-09T03:59:50Z");
const food = {
  description: "Oatmeal",
  serving: "1 cup",
  calories: 160,
  protein: 5.4,
  estimated: true,
};
const entry = { ...food, id: "example-001" };
test("new day across DST retains goals and isolates meals", async () => {
  const db = database(),
    a = diary(db, zone, now);
  assert.equal(localDay(now, zone), "2026-03-08");
  assert.equal((await a.today()).goals, null);
  await a.apply("set_goals", { calories: 1800, protein: 100 });
  const d = await a.apply("log_meal", entry);
  assert.deepEqual(d.remaining, { calories: 1640, protein: 94.6 });
  const b = diary(db, zone, new Date("2026-03-09T04:00:00Z"));
  assert.deepEqual((await b.today()).remaining, {
    calories: 1800,
    protein: 100,
  });
  await assert.rejects(b.apply("remove_meal", { id: entry.id, revision: 1 }));
  await assert.rejects(
    b.apply("log_meal", { ...entry, eaten: now.toISOString() }),
  );
});
test("retries, stale edits, corrections and HealthKit deletions", async () => {
  const a = diary(database(), zone, now);
  await a.apply("log_meal", entry);
  assert.equal((await a.apply("log_meal", entry)).entries.length, 1);
  await assert.rejects(a.apply("log_meal", { ...entry, protein: 2 }));
  const edit = { ...entry, calories: 200, revision: 1 };
  await a.apply("update_meal", edit);
  await assert.rejects(a.apply("update_meal", edit));
  assert.equal((await a.changes(1))[0].revision, 2);
  await a.apply("remove_meal", { id: entry.id, revision: 2 });
  assert.equal((await a.changes(2))[0].deleted, 1);
  assert.equal((await a.today()).calories, 0);
  await assert.rejects(a.apply("log_meal", entry));
});
test("favorites do not consume until logged and repeated portions appear", async () => {
  const a = diary(database(), zone, now);
  assert.equal(
    (await a.apply("save_meal", { name: "Usual", ...food })).calories,
    0,
  );
  for (const id of ["favorite1", "favorite2"])
    await a.apply("log_saved", { id, name: "usual" });
  const result = await a.today();
  assert.equal(result.protein, 10.8);
  assert.deepEqual(result.frequent, [food]);
  await assert.rejects(a.apply("log_meal", { ...entry, calories: -1 }));
  await assert.rejects(
    a.apply("set_goals", { calories: 1, protein: 2, activity: 50 }),
  );
});
test("fail closed for unconfigured chat", async () => {
  await assert.rejects(chat({}, {}, {}), /disabled/);
});
test("ideas respect stock, portions, budgets and never create a meal", async () => {
  const d = diary(database(), zone, now);
  await d.apply("set_goals", { calories: 400, protein: 30 });
  for (const [name, calories, protein, available] of [
    ["Oats", 160, 5.4, true],
    ["Yogurt", 140, 20, true],
    ["Shake", 200, 30, false],
  ]) {
    await d.apply("save_pantry", {
      ...food,
      name,
      description: name,
      calories,
      protein,
      available,
    });
  }
  assert.deepEqual((await d.apply("suggest_pantry", {})).suggestions[0].names, [
    "Yogurt",
  ]);
  const result = await d.apply("suggest_pantry", { minProtein: 25 });
  assert.equal(result.suggestions.length, 1);
  assert.deepEqual(result.suggestions[0].after, {
    calories: 100,
    protein: 4.6,
  });
  assert.deepEqual(
    (await d.apply("suggest_pantry", { maxCalories: 100 })).suggestions,
    [],
  );
  assert.deepEqual(await d.changes(0), []);
  await d.apply("save_meal", { ...food, name: "Usual" });
  await d.apply("log_saved", { name: "Usual", id: entry.id });
  assert.deepEqual(
    (await d.apply("suggest_pantry", { minProtein: 25 })).suggestions,
    [],
  );
  await d.apply("remove_saved", { name: "usual" });
  await d.apply("remove_pantry", { name: "yogurt" });
  const today = await d.today();
  assert.equal(today.saved.length, 0);
  assert.equal(today.pantry.length, 2);
  assert.equal(today.calories, 160);
});
