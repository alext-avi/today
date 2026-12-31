import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";

const zone = "America/New_York";
const noon = new Date("2026-12-25T17:00:00Z");
const later = new Date("2026-12-26T17:00:00Z");
const meal = (id) => ({
  id,
  description: "Soup",
  serving: "1 bowl",
  calories: 300,
  nutrients: { protein: 5 },
  estimated: true,
});
const protein = { key: "protein", amount: 120, direction: "min" };
const sodium = { key: "sodium", amount: 2300, direction: "max" };
const kept = (db, id = "person-one") =>
  db
    .prepare(
      "SELECT day,calories,direction,targets FROM day_goals WHERE user_id=? ORDER BY day",
    )
    .bind(id)
    .all()
    .results.map((r) => [
      r.day,
      r.calories,
      r.direction,
      ...JSON.parse(r.targets),
    ]);

test("every way to change a goal keeps it for the day", async () => {
  const db = database();
  const store = person(db, zone, noon);
  const now = () => kept(db)[0].slice(1);
  await store.welcomeGoals({ calories: 1900, protein: 120 });
  assert.deepEqual(now(), [1900, "max", protein]);
  await store.apply("set_goals", {
    calories: 2000,
    calorieDirection: "min",
    targets: [sodium, protein],
  });
  assert.deepEqual(now(), [2000, "min", protein, sodium]);
  await store.apply("remove_target", { key: "protein" });
  assert.deepEqual(now(), [2000, "min", sodium]);
  await store.apply("set_target", { ...protein, unit: "g" });
  assert.deepEqual(now(), [2000, "min", protein, sodium]);
  // Only the direction differs.
  await store.apply("set_target", {
    key: "calories",
    amount: 2000,
    unit: "kcal",
    direction: "max",
  });
  assert.deepEqual(now(), [2000, "max", protein, sodium]);
  assert.equal(kept(db).length, 1);
});

test("a new day keeps its goals with its first meal, and earlier days don't change", async () => {
  const db = database();
  await person(db, zone, noon).apply("set_goals", { calories: 2000 });
  const next = person(db, zone, later);
  await next.today();
  await next.apply("get_today", {});
  await next.apply("suggest_pantry", {});
  assert.equal(kept(db).length, 1, "reading keeps nothing");
  await next.apply("log_meal", meal("meal-one-1"));
  assert.deepEqual(kept(db), [
    ["2026-12-25", 2000, "max"],
    ["2026-12-26", 2000, "max"],
  ]);
  await next.apply("set_goals", { calories: 1800 });
  assert.deepEqual(kept(db), [
    ["2026-12-25", 2000, "max"],
    ["2026-12-26", 1800, "max"],
  ]);
});

test("a meal added to an earlier day fills in that day's goals but never changes them", async () => {
  const db = database();
  const add = (id, favorite) =>
    person(db, zone, later).apply(
      "log_meal",
      { ...meal(id), eaten: noon.toISOString(), favorite },
      undefined,
      false,
      true,
    );
  await person(db, zone, later).apply("set_goals", { calories: 2000 });
  await add("meal-late-1", "Soup");
  const goals = [
    ["2026-12-25", 2000, "max"],
    ["2026-12-26", 2000, "max"],
  ];
  assert.deepEqual(kept(db), goals);
  await person(db, zone, later).apply("set_goals", { calories: 1800 });
  await add("meal-late-2");
  assert.deepEqual(kept(db), [goals[0], ["2026-12-26", 1800, "max"]]);
});

test("a meal saved as a favorite keeps the day's goals, with or without a calorie goal", async () => {
  const db = database();
  await person(db, zone, noon).apply("set_target", { ...protein, unit: "g" });
  await person(db, zone, later).apply("log_meal", {
    ...meal("meal-one-1"),
    favorite: "Soup",
  });
  assert.deepEqual(kept(db), [
    ["2026-12-25", null, null, protein],
    ["2026-12-26", null, null, protein],
  ]);
});

test("changing or removing a meal's slot keeps the day's goals", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.apply("set_goals", { calories: 2000 });
  const { slots } = await store.today();
  const { id, revision } = slots[0];
  await store.apply("log_meal", { ...meal("meal-one-1"), slotId: id });
  // As for a meal from before this table.
  const forget = () => db.prepare("DELETE FROM day_goals").bind().run();
  const goals = [["2026-12-25", 2000, "max"]];
  forget();
  await store.apply("remove_slot", { id, revision });
  assert.deepEqual(kept(db), goals);
  const [entry] = (await store.today()).entries;
  forget();
  await store.apply("attribute_meal", {
    id: entry.id,
    revision: entry.revision,
    slotId: slots[1].id,
  });
  assert.deepEqual(kept(db), goals);
});

test("the day's goal includes that day's activity, as the app shows it", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.apply("set_goals", { calories: 1700 });
  for (const level of ["lower", "standard", "higher"]) {
    const { activity } = await store.apply("set_activity", {
      level,
      calories: 1700,
    });
    for (const reading of [
      null,
      { moving: 0, other: 25 },
      { moving: 432, other: 217 },
    ]) {
      const { activity: now } = await store.saveActivity({
        day: "2026-12-25",
        zone,
        id: activity.id,
        reading,
      });
      assert.equal(kept(db)[0][1], now.goal);
    }
    assert.ok(kept(db)[0][1] > 1700);
  }
  // Yesterday's activity is still stored, but says nothing about today.
  await person(db, zone, later).apply("log_meal", meal("meal-next-1"));
  assert.equal(kept(db)[1][1], 1700);
  await store.apply("set_activity", { level: "off" });
  assert.equal(kept(db)[0][1], 1700);
});

test("the same goals write nothing, and a goal is never saved without its day", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.apply("set_goals", { calories: 2000 });
  db.prepare(
    "CREATE TRIGGER stop BEFORE UPDATE ON day_goals BEGIN SELECT RAISE(ABORT,'written'); END",
  )
    .bind()
    .run();
  await store.apply("log_meal", meal("meal-one-1"));
  await store.apply("log_meal", meal("meal-one-1"));
  await store.apply("set_goals", { calories: 2000 });
  await assert.rejects(store.apply("set_goals", { calories: 1500 }), /written/);
  assert.equal((await store.today()).goals.calories, 2000);
});

test("kept goals belong to one person", async () => {
  const db = database();
  const goals = (calories, target) => ({ calories, targets: [target] });
  await person(db, zone, noon).apply("set_goals", goals(2000, protein));
  await person(db, zone, noon, "person-two").apply(
    "set_goals",
    goals(1500, sodium),
  );
  assert.deepEqual(kept(db), [["2026-12-25", 2000, "max", protein]]);
  assert.deepEqual(kept(db, "person-two"), [
    ["2026-12-25", 1500, "max", sodium],
  ]);
});

test("a request from before a time zone change keeps no goals", async () => {
  const db = database();
  const store = person(db, zone, noon);
  db.prepare("UPDATE users SET zone='Asia/Tokyo'").bind().run();
  await store.apply("set_goals", { calories: 2000 });
  assert.deepEqual(kept(db), []);
});
