import test from "node:test";
import assert from "node:assert/strict";
import { database } from "./database.mjs";
import { diary } from "../worker/diary.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const meal = {
  description: "Soup",
  serving: "1 bowl",
  calories: 500,
  estimated: true,
};
const log = { ...meal, id: "test-meal" };
const targets = [
  { key: "fiber", direction: "min", amount: 20 },
  { key: "saturatedFat", direction: "max", amount: 10 },
];
const setup = async () => {
  const d = diary(database(), "UTC");
  await d.apply("set_goals", { calories: 2000, targets });
  return d;
};
test("minimums, maximums, unknowns and nutrition-only revisions", async () => {
  const d = await setup();
  let s = await d.apply("log_meal", {
    ...log,
    nutrients: { fiber: 20, saturatedFat: 3 },
  });
  assert.deepEqual(
    s.targets.map((t) => [t.status, t.pace]),
    [
      ["met", 5],
      ["nearing", 2.5],
    ],
  );
  assert.equal(s.goals.protein, 0);
  s = await d.apply("update_meal", {
    ...log,
    revision: 1,
    nutrients: { fiber: 0 },
  });
  assert.equal(s.targets[0].status, "behind");
  assert.equal(s.targets[1].status, "incomplete");
  assert.equal(s.targets[1].unknown, 1);
  assert.deepEqual((await d.changes(1))[0].nutrients, { fiber: 0 });
  s = await d.apply("log_meal", {
    ...log,
    id: "test-meal2",
    nutrients: { saturatedFat: 12 },
  });
  assert.equal(s.targets[1].status, "over");
  assert.equal(s.targets[1].unknown, 1);
});
test("independent edits, canonical mass conversion, no unitless catalog extensions", async () => {
  const d = await setup();
  await d.apply("set_target", {
    key: "sodium",
    amount: 1.5,
    unit: "g",
    direction: "max",
  });
  const s = await d.apply("set_target", {
    key: "calories",
    amount: 1000,
    direction: "min",
  });
  assert.equal(s.goals.calorieDirection, "min");
  assert.equal(s.targets[2].amount, 1500);
  assert.equal(
    (await d.apply("remove_target", { key: "fiber" })).targets.length,
    2,
  );
  await assert.rejects(d.apply("remove_target", { key: "calories" }));
  await assert.rejects(d.apply("log_meal", { ...log, nutrients: { salt: 2 } }));
  await assert.rejects(d.apply("set_target", { ...targets[0], unit: "IU" }));
  await assert.rejects(
    d.apply("set_goals", { calories: 2000, targets: [targets[0], targets[0]] }),
  );
});
test("ideas prioritize known safe options and reject excess", async () => {
  const d = await setup();
  for (const [name, nutrients] of [
    ["A", { fiber: 20 }],
    ["B", { fiber: 8, saturatedFat: 1 }],
    ["C", { saturatedFat: 11 }],
  ])
    await d.apply("save_pantry", { ...meal, name, nutrients, available: true });
  const { suggestions } = await d.apply("suggest_pantry", {});
  assert.deepEqual(suggestions[0].names, ["B"]);
  assert.ok(
    suggestions.slice(1).every((s) => s.risks.includes("saturatedFat")),
  );
  assert.ok(suggestions.every((s) => !s.names.includes("C")));
  assert.equal(
    (
      await d.apply("suggest_pantry", {
        maximums: { saturatedFat: 2 },
        minimums: { fiber: 5 },
      })
    ).suggestions.length,
    1,
  );
});
test("migrate an existing database and retry the same log with a nutrient map", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/today13-");
  t.after(() => rmSync(dir, { recursive: true }));
  const file = dir + "/old.sqlite",
    raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE local_migrations(name TEXT PRIMARY KEY)");
  for (const name of readdirSync("worker/migrations")
    .sort()
    .filter((n) => !n.endsWith("_targets.sql"))) {
    raw.exec(readFileSync("worker/migrations/" + name, "utf8"));
    raw.prepare("INSERT INTO local_migrations VALUES(?)").run(name);
  }
  raw.exec("INSERT INTO goals VALUES(1,2000,125)");
  const original = JSON.stringify({
    description: "Soup",
    serving: "1 bowl",
    calories: 500,
    protein: 10,
    estimated: true,
    id: log.id,
  });
  raw
    .prepare(
      "INSERT INTO meals(id,day,eaten,description,serving,calories,protein,estimated,original) VALUES(?, '2026-01-01','2026-01-01T10:00:00Z','Soup','1 bowl',500,10,1,?)",
    )
    .run(log.id, original);
  raw.close();
  const db = database(file);
  const d = diary(db, "UTC", new Date("2026-01-01T12:00Z"));
  await d.apply("set_target", targets[0]);
  const s = await d.apply("log_meal", { ...log, nutrients: { protein: 10 } });
  assert.equal(s.targets[0].direction, "min");
  assert.equal(s.targets[0].total, 10);
  assert.equal(s.targets[0].amount, 125);
  db.prepare("INSERT OR REPLACE INTO goals VALUES(1,2100,140)").bind().run();
  const repeat = await d.apply("log_meal", {
    ...log,
    id: "again-123",
    nutrients: { protein: 10 },
  });
  assert.equal(repeat.frequent.length, 1);
  assert.equal(repeat.goals.protein, 140);
  assert.equal(repeat.targets[0].total, 20);
  assert.equal(s.targets[1].unknown, 1);
  assert.equal(s.entries.length, 1);
});
test("no calorie goal, damaged values and removing the last target", async () => {
  const db = database(),
    d = diary(db, "UTC");
  await d.apply("set_target", targets[0]);
  const s = await d.apply("log_meal", { ...log, nutrients: { fiber: 7 } });
  assert.equal(s.targets[0].pace, null);
  db.prepare("UPDATE meals SET nutrients=?")
    .bind('{"fiber":"bad","protein":3}')
    .run();
  const today = await d.today();
  assert.equal(today.targets[0].unknown, 1);
  assert.equal(today.entries[0].nutrients.protein, 3);
  assert.deepEqual(
    (await d.apply("remove_target", { key: "fiber" })).targets,
    [],
  );
});
test("map ordering, alias retries, regulars, micronutrients and widget choices", async () => {
  const d = await setup();
  await d.apply("set_target", {
    key: "vitaminD",
    amount: 0.025,
    unit: "mg",
    direction: "min",
    pinned: false,
  });
  const nutrients = { vitaminD: 5.5, fiber: 2, protein: 8 };
  await d.apply("log_meal", { ...log, nutrients, favorite: "Usual" });
  const replay = await d.apply("log_meal", {
    ...log,
    protein: 8,
    nutrients: { fiber: 2, vitaminD: 5.5 },
    favorite: "Usual",
  });
  assert.equal(replay.entries.length, 1);
  assert.deepEqual(replay.saved[0].nutrients, nutrients);
  const s = await d.apply("log_saved", { id: "second-meal", name: "Usual" });
  assert.equal(s.targets[2].amount, 25);
  assert.equal(s.targets[2].pinned, false);
  assert.equal(s.targets[2].total, 11);
  assert.equal(s.frequent.length, 1);
  await assert.rejects(d.apply("log_meal", { ...log, nutrients, protein: 5 }));
});
test("pre-update editors preserve other logged nutrients", async () => {
  const d = await setup();
  await d.apply("log_meal", { ...log, nutrients: { protein: 2, fiber: 4 } });
  const changed = await d.apply("update_meal", {
    ...log,
    revision: 1,
    protein: 3,
  });
  assert.deepEqual(changed.entries[0].nutrients, { protein: 3, fiber: 4 });
  const cleared = await d.apply("update_meal", {
    ...log,
    revision: 2,
    nutrients: {},
  });
  assert.deepEqual(cleared.entries[0].nutrients, {});
  assert.deepEqual((await d.changes(2))[0].nutrients, {});
});
test("calorie minimum does not act as a pantry ceiling, explicit caps still work", async () => {
  const d = await setup();
  await d.apply("save_pantry", {
    ...meal,
    available: true,
    name: "Single",
    nutrients: { saturatedFat: 1 },
  });
  await d.apply("set_target", {
    key: "calories",
    direction: "max",
    amount: 400,
  });
  assert.equal((await d.today()).suggestions.length, 0);
  const changed = await d.apply("set_target", {
    key: "calories",
    direction: "min",
    amount: 400,
  });
  assert.equal(changed.suggestions.length, 1);
  assert.equal(
    (await d.apply("suggest_pantry", { maxCalories: 400 })).suggestions.length,
    0,
  );
  assert.equal((await d.apply("log_meal", log)).calorieStatus, "met");
});

test("unknown protein survives a regular, replay, and old editor", async () => {
  const d = await setup();
  await d.apply("save_meal", {
    ...meal,
    name: "Soup",
    nutrients: { fiber: 3 },
  });
  await d.apply("log_saved", { id: log.id, name: "Soup" });
  const s = await d.apply("update_meal", { ...log, revision: 1, protein: 0 });
  assert.deepEqual(s.entries[0].nutrients, { fiber: 3 });
  const zero = await d.apply("update_meal", {
    ...log,
    revision: 2,
    nutrients: { fiber: 3, protein: 0 },
  });
  assert.equal(zero.entries[0].nutrients.protein, 0);
});

test("legacy availability changes preserve pantry nutrients", async () => {
  const d = await setup();
  const base = { ...meal, name: "Soup" };
  await d.apply("save_pantry", {
    ...base,
    nutrients: { fiber: 3 },
    available: true,
  });
  const s = await d.apply("save_pantry", {
    ...base,
    protein: 0,
    available: false,
  });
  assert.deepEqual(s.pantry[0].nutrients, { fiber: 3 });
  assert.equal(s.pantry[0].available, false);
});
