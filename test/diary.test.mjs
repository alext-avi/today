import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { localDay } from "../worker/diary.ts";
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
    a = person(db, zone, now);
  assert.equal(localDay(now, zone), "2026-03-08");
  assert.equal((await a.today()).goals, null);
  await a.apply("set_goals", { calories: 1800, protein: 100 });
  const d = await a.apply("log_meal", entry);
  assert.deepEqual(d.remaining, { calories: 1640, protein: 94.6 });
  const b = person(db, zone, new Date("2026-03-09T04:00:00Z"));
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
  const a = person(database(), zone, now);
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
  const a = person(database(), zone, now);
  assert.equal(
    (await a.apply("save_meal", { name: "Usual", ...food })).calories,
    0,
  );
  for (const id of ["favorite1", "favorite2"])
    await a.apply("log_saved", { id, name: "usual" });
  const result = await a.today();
  assert.equal(result.protein, 10.8);
  assert.deepEqual(result.frequent, [{ ...food, nutrients: { protein: 5.4 } }]);
  await assert.rejects(a.apply("log_meal", { ...entry, calories: -1 }));
  await assert.rejects(
    a.apply("set_goals", { calories: 1, protein: 2, activity: 50 }),
  );
});
test("fail closed for unconfigured chat", async () => {
  await assert.rejects(chat({}, {}, {}), /turned off/);
});
test("ideas respect stock, portions, budgets and never create a meal", async () => {
  const d = person(database(), zone, now);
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

test("waking time and calorie share are independent, capped and persist", async () => {
  const db = database();
  const at = (hour) =>
    person(db, zone, new Date("2026-12-24T" + hour + ":00-05:00"));
  const d = at("15:00");
  const goals = { calories: 2000, protein: 150 };
  await d.apply("set_goals", goals);
  await d.apply("log_meal", { ...entry, calories: 1000, protein: 50 });
  assert.deepEqual((await d.today()).pace, {
    calories: 1000,
    protein: 75,
    proteinGap: 25,
  });
  assert.deepEqual((await at("05:00").today()).pace, {
    calories: 0,
    protein: 75,
    proteinGap: 25,
  });
  assert.deepEqual((await at("23:45").today()).pace, {
    calories: 2000,
    protein: 75,
    proteinGap: 25,
  });
  await d.apply("set_goals", { ...goals, wake: "06:00", sleep: "23:00" });
  await d.apply("set_goals", goals);
  assert.equal((await at("14:30").today()).pace.calories, 1000);
  for (const times of [
    { wake: "08:00" },
    { wake: "06:00", sleep: "06:00" },
    { wake: "23:00", sleep: "05:00" },
    { wake: "25:00", sleep: "23:00" },
  ])
    await assert.rejects(d.apply("set_goals", { ...goals, ...times }));
  await d.apply("log_meal", {
    ...entry,
    id: "example-002",
    calories: 1200,
    protein: 110,
  });
  assert.deepEqual((await d.today()).pace, {
    calories: 1059,
    protein: 150,
    proteinGap: 0,
  });
});
test("retry after deleting a regular resolves the original, not the template", async () => {
  const d = person(database(), zone, now);
  const log = { id: entry.id, name: "Breakfast" };
  await d.apply("save_meal", { ...food, name: log.name });
  await d.apply("log_saved", log);
  await d.apply("remove_saved", { name: log.name });
  assert.equal((await d.apply("log_saved", log)).calories, 160);
  await assert.rejects(d.apply("log_saved", { ...log, id: "another-entry" }));
  await d.apply("remove_meal", { id: log.id, revision: 1 });
  await assert.rejects(d.apply("log_saved", log));
});
test("Health export catches up once per changed meal over multiple pages", async () => {
  const db = database(),
    d = person(db, zone, now);
  for (let i = 0; i < 102; i++)
    await d.apply("log_meal", { ...entry, id: "portion-" + i });
  await d.apply("update_meal", {
    ...entry,
    id: "portion-0",
    revision: 1,
    protein: 50,
  });
  await d.apply("remove_meal", { id: "portion-1", revision: 1 });
  const page = await d.changes(0);
  const next = await d.changes(page.at(-1).seq);
  const all = page.concat(next);
  assert.equal(page.length, 100);
  assert.equal(all.length, 102);
  assert.equal(new Set(all.map((r) => r.id)).size, 102);
  assert.equal(all.at(-1).deleted, 1);
  assert.equal(all.at(-2).protein, 50);
  assert.deepEqual(await d.changes(all.at(-1).seq), []);
});

test("a new favorite commits with a meal, never on stale edits, duplicates or retries", async () => {
  const a = person(database(), zone, now);
  const first = { ...entry, favorite: "Morning" };
  await a.apply("log_meal", first);
  await a.apply("save_meal", { ...food, name: "Morning", calories: 800 });
  assert.equal((await a.apply("log_meal", first)).saved[0].calories, 800);
  await assert.rejects(
    a.apply("log_meal", { ...first, id: "other-entry", favorite: "morning" }),
  );
  assert.equal((await a.today()).entries.length, 1);
  await a.apply("update_meal", { ...entry, revision: 1, calories: 200 });
  await assert.rejects(
    a.apply("update_meal", { ...entry, revision: 1, favorite: "Stale" }),
  );
  await assert.rejects(a.apply("update_meal", { ...first, revision: 2 }));
  const d = await a.today();
  assert.equal(d.entries[0].calories, 200);
  assert.equal(d.saved.length, 1);
  assert.equal(d.saved[0].calories, 800);
  const updated = await a.apply("update_meal", {
    ...entry,
    revision: 2,
    favorite: "Lunch",
  });
  assert.equal(updated.saved.length, 2);
  assert.equal(updated.entries[0].revision, 3);
});

test("frequent foods cover today and the 29 days before it", async () => {
  const db = database();
  const at = (date) => person(db, zone, new Date(date + "T12:00:00-05:00"));
  await at("2026-01-01").apply("log_meal", { ...entry, id: "portion-1" });
  await at("2026-01-02").apply("log_meal", { ...entry, id: "portion-2" });
  assert.deepEqual((await at("2026-01-30").today()).frequent, [
    { ...food, nutrients: { protein: food.protein } },
  ]);
  assert.deepEqual((await at("2026-01-31").today()).frequent, []);
  // A later diary day must not count toward an earlier snapshot.
  assert.deepEqual((await at("2026-01-01").today()).frequent, []);
});
test("widget totals match the full diary", async () => {
  const d = person(database(), zone, now);
  const widget = ({ day, zone, asOf, goals, calories, protein, targets }) => ({
    targets,
    day,
    zone,
    asOf,
    goals,
    calories,
    protein,
  });
  assert.deepEqual(await d.totals(), widget(await d.today()));
  await d.apply("set_goals", { calories: 1800, protein: 100 });
  await d.apply("log_meal", { ...entry, protein: 0.1 });
  await d.apply("log_meal", { ...entry, id: "example-002", protein: 0.2 });
  await d.apply("log_meal", { ...entry, id: "example-003" });
  await d.apply("remove_meal", { id: "example-003", revision: 1 });
  const totals = await d.totals();
  assert.equal(totals.protein, 0.3);
  assert.equal(totals.calories, 320);
  assert.deepEqual(totals, widget(await d.today()));
});
test("malformed regulars and pantry items are skipped, not fatal", async () => {
  const db = database(),
    d = person(db, zone, now);
  await d.apply("save_meal", { ...food, name: "Usual" });
  await d.apply("save_pantry", { ...food, name: "Oats", available: true });
  const bad = {
    Broken: "{oops",
    Empty: "null",
    Partial: '{"description":"Oats"}',
    Negative: JSON.stringify({ ...food, available: true, calories: -5 }),
    " ": JSON.stringify({ ...food, available: true }),
  };
  for (const table of ["regulars", "pantry_items"])
    for (const [name, json] of Object.entries(bad))
      db.prepare(
        `INSERT INTO ${table}(user_id,name,food) VALUES('person-one',?,?)`,
      )
        .bind(name, json)
        .run();
  const result = await d.apply("log_meal", entry);
  assert.equal(result.calories, 160);
  assert.deepEqual(result.saved, [
    { name: "Usual", ...food, nutrients: { protein: food.protein } },
  ]);
  assert.deepEqual(result.pantry, [
    {
      name: "Oats",
      ...food,
      available: true,
      nutrients: { protein: food.protein },
    },
  ]);
  await assert.rejects(
    d.apply("log_saved", { name: "Broken", id: "example-002" }),
    /Unknown saved meal/,
  );
});
test("library items saved by a newer Worker still load", async () => {
  const db = database(),
    d = person(db, zone, now);
  db.prepare("INSERT INTO regulars(user_id,name,food) VALUES('person-one',?,?)")
    .bind("Later", JSON.stringify({ ...food, addedLater: 3 }))
    .run();
  assert.deepEqual((await d.today()).saved, [
    { name: "Later", ...food, nutrients: { protein: food.protein } },
  ]);
  const logged = await d.apply("log_saved", { name: "Later", id: entry.id });
  assert.equal(logged.calories, 160);
});
test("a form left open past midnight saves its meal on the day it was started", async () => {
  const db = database();
  const before = person(db, zone, now);
  const after = person(db, zone, new Date("2026-03-09T04:01:00Z"));
  const fromApp = (d, action, input) =>
    d.apply(action, input, undefined, false, true);
  const { protein, ...item } = food;
  const eaten = now.toISOString();
  const late = { ...entry, eaten };
  const several = { id: "example-two", eaten, items: [item, item] };
  // The answer to the first one gets lost, and midnight passes before the retry.
  await fromApp(before, "log_meal", late);
  assert.equal((await fromApp(after, "log_meal", late)).entries.length, 0);
  await fromApp(after, "log_items", several);
  await fromApp(after, "log_items", several);
  assert.deepEqual(
    (await before.today()).entries.map((e) => [e.id, e.eaten]),
    ["example-001", "example-two", "example-two-02"].map((id) => [
      id,
      "2026-03-08T23:59:50-04:00",
    ]),
  );
  assert.equal((await after.today()).calories, 0);
  assert.equal((await after.changes(0)).length, 3);
  // Chat apps and Siri log today's meals only.
  for (const chat of [true, false])
    await assert.rejects(
      after.apply("log_meal", { ...late, id: "example-003" }, undefined, chat),
      /Only meals from today/,
    );
  // A phone whose clock is ahead logs now, and can retry.
  const ahead = { ...late, id: "example-004", eaten: "2026-03-10T04:00:00Z" };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(
      (await fromApp(after, "log_meal", ahead)).entries.map((e) => e.eaten),
      ["2026-03-09T00:01:00-04:00"],
    );
});
