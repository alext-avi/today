import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";

const zone = "America/New_York";
const noon = new Date("2026-12-25T17:00:00Z");
const later = new Date("2026-12-26T17:00:00Z");
const meal = (id, calories) => ({
  id,
  description: "Private soup",
  serving: "1 bowl",
  calories,
  nutrients: { protein: 5 },
  estimated: true,
});
const rows = (db, id = "person-one") =>
  db
    .prepare(
      "SELECT day,calories,goal,direction,targets FROM days WHERE user_id=? ORDER BY day",
    )
    .bind(id)
    .all()
    .results.map((r) => ({ ...r, targets: JSON.parse(r.targets) }));

test("each change keeps the day's calories and targets, and no meal details", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.today();
  assert.deepEqual(rows(db), [], "reading saves nothing");
  await store.apply("log_meal", meal("meal-one-1", 300));
  assert.deepEqual(rows(db), [
    {
      day: "2026-12-25",
      calories: 300,
      goal: null,
      direction: null,
      targets: [],
    },
  ]);
  await store.apply("set_goals", {
    calories: 2000,
    calorieDirection: "max",
    targets: [
      { key: "protein", amount: 120, direction: "min" },
      { key: "sodium", amount: 2300, direction: "max" },
    ],
  });
  const { entries } = await store.apply("log_meal", meal("meal-two-2", 450));
  const saved = {
    day: "2026-12-25",
    calories: 750,
    goal: 2000,
    direction: "max",
    targets: [
      { key: "protein", amount: 120, direction: "min" },
      { key: "sodium", amount: 2300, direction: "max" },
    ],
  };
  assert.deepEqual(rows(db), [saved]);
  assert.ok(
    !JSON.stringify(
      db.prepare("SELECT * FROM days").bind().all().results,
    ).includes("soup"),
  );
  const { id, revision } = entries.find((e) => e.calories === 300);
  await store.apply("remove_meal", { id, revision });
  await store.apply("remove_target", { key: "sodium" });
  assert.deepEqual(rows(db), [
    { ...saved, calories: 450, targets: saved.targets.slice(0, 1) },
  ]);
});

test("a later change of goals leaves earlier days as they were", async () => {
  const db = database();
  await person(db, zone, noon).apply("set_goals", { calories: 2000 });
  await person(db, zone, later).apply("set_goals", { calories: 1800 });
  assert.deepEqual(
    rows(db).map((r) => [r.day, r.goal]),
    [
      ["2026-12-25", 2000],
      ["2026-12-26", 1800],
    ],
  );
});

test("the day's goal includes activity, as the app shows it", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.apply("set_goals", { calories: 1700 });
  for (const level of ["lower", "standard", "higher"]) {
    const { activity } = await store.apply("set_activity", {
      level,
      calories: 1700,
    });
    assert.equal(rows(db)[0].goal, 1700, "no reading yet");
    for (const reading of [
      { moving: 432, other: 217 },
      { moving: 0, other: 25 },
      null,
    ]) {
      const { activity: now } = await store.saveActivity({
        day: "2026-12-25",
        zone,
        id: activity.id,
        reading,
      });
      assert.equal(rows(db)[0].goal, now.goal);
    }
  }
  // Yesterday's activity says nothing about today.
  const next = person(db, zone, later);
  await next.apply("log_meal", meal("meal-next-1", 100));
  assert.equal(rows(db)[1].goal, 1700);
});

test("a retry or an unchanged goal writes nothing", async () => {
  const db = database();
  const store = person(db, zone, noon);
  await store.apply("set_goals", { calories: 2000 });
  await store.apply("log_meal", meal("meal-one-1", 300));
  db.prepare(
    "CREATE TRIGGER changed BEFORE UPDATE ON days BEGIN SELECT RAISE(ABORT,'written'); END",
  )
    .bind()
    .run();
  await store.apply("log_meal", meal("meal-one-1", 300));
  await store.apply("set_goals", { calories: 2000 });
  await assert.rejects(
    store.apply("log_meal", meal("meal-two-2", 300)),
    /written/,
  );
});

test("days belong to one person", async () => {
  const db = database();
  await person(db, zone, noon).apply("log_meal", meal("meal-one-1", 300));
  await person(db, zone, noon, "person-two").apply(
    "log_meal",
    meal("meal-one-1", 90),
  );
  assert.equal(rows(db)[0].calories, 300);
  assert.equal(rows(db, "person-two")[0].calories, 90);
});

test("a request from before a time zone change saves no day", async () => {
  const db = database();
  const store = person(db, zone, noon);
  db.prepare("UPDATE users SET zone='Asia/Tokyo'").bind().run();
  await store.apply("set_goals", { calories: 2000 });
  assert.deepEqual(rows(db), []);
});
