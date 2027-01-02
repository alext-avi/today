import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { server } from "../worker/mcp.mjs";
import { shown, shownGap, shownTotal } from "../mobile/nutrients.ts";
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
  const d = person(database(), "UTC");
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
test("the previous Worker's tables keep working while the new schema rolls out", () => {
  const db = database();
  const run = (q) => db.prepare(q).bind().run();
  run("INSERT INTO goals VALUES(1,2000,125)");
  run(
    "INSERT INTO meals(id,day,eaten,description,serving,calories,protein,estimated,original) VALUES('old-meal','2026-01-01','2026-01-01T10:00:00Z','Soup','1 bowl',500,10,1,'{}')",
  );
  run("UPDATE meals SET slot_id='lunch',calories=400 WHERE id='old-meal'");
  run("DELETE FROM meal_slots WHERE id='lunch'");
  const n = (table) =>
    db
      .prepare("SELECT count(*) AS n FROM " + table)
      .bind()
      .first("n");
  assert.deepEqual(["targets", "meals", "changes"].map(n), [1, 1, 2]);
  assert.equal(n("entries"), 0);
});
test("no calorie goal, damaged values and removing the last target", async () => {
  const db = database(),
    d = person(db, "UTC");
  await d.apply("set_target", targets[0]);
  const s = await d.apply("log_meal", { ...log, nutrients: { fiber: 7 } });
  assert.equal(s.targets[0].pace, null);
  db.prepare("UPDATE entries SET nutrients=?")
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

test("grams are shown whole", () => {
  assert.equal(shown(18.462, "g"), "18");
  assert.equal(shown(0.3, "g"), "<1");
  assert.equal(shown(0, "g"), "0");
  // The amount left adds up with the two amounts beside it.
  assert.equal(shownGap(30, 18.5, "g"), "11");
  for (const value of [30.2, 29.6, 29.5])
    assert.equal(shownGap(30, value, "g"), "<1");
  assert.equal(shownGap(10.49, 10.5, "g"), "<1", "not 1 over");
  assert.equal(shownGap(10.1, 9.1, "g"), "1", "without the noise of decimals");
  assert.equal(shownGap(30, 30, "g"), "0");
  // Multiplied, 14.5 comes out as 14.499999999999998.
  assert.equal(shown((580 / 2000) * 50, "g"), "15");
  assert.equal(shownGap(20, (580 / 2000) * 50, "g"), "5");
  assert.equal(shownTotal(0.7 * 10 + 0.1 * 30, "g", 1), "10");
  assert.equal(shownTotal((0.1 + 0.7) * 10, "g", 1), "8");
  // At least 29 is known, not 30.
  assert.equal(shownTotal(29.6, "g", 1), "29");
  assert.equal(shownTotal(29.6, "g", 0), "30");
  assert.equal(shownTotal(0.3, "g", 1), "0");
  assert.equal(shownTotal(29.6, "g", 3), "29");
  for (const unit of ["g", "mg", "µg"])
    assert.equal(shownTotal(0, unit, 2), "0", "nothing known in " + unit);
  assert.equal(shownTotal(1.44, "mg", 1), "1.44");
  assert.equal(shownTotal(1200.5, "µg", 2), "1,200.5");
  assert.equal(shown(1.44, "mg"), "1.44");
  assert.equal(shown(1200.44, "mg"), "1,200.44");
  assert.equal(shownGap(10.49, 10.01, "mg"), "0.48");
});

test("the diary keeps the exact grams", async () => {
  const d = await setup();
  await d.apply("log_meal", { ...log, nutrients: { protein: 18.462 } });
  assert.equal((await d.today()).entries[0].nutrients.protein, 18.462);
});

test("a vitamin D goal is added, corrected and removed without touching the others", async () => {
  const d = person(database(), "UTC");
  await d.apply("set_goals", { calories: 2000, protein: 120 });
  const others = (s) => [
    s.goals.calories,
    s.targets.find((t) => t.key === "protein").amount,
  ];
  const vitamin = (s) => s.targets.find((t) => t.key === "vitaminD");
  // Some clients turn the micro sign into the Greek letter that looks the same.
  for (const unit of ["µg", "μg", "ug"]) {
    const s = await d.apply("set_target", {
      key: "vitaminD",
      direction: "min",
      amount: 20,
      unit,
    });
    assert.equal(vitamin(s).amount, 20);
    assert.deepEqual(others(s), [2000, 120]);
  }
  await d.apply("log_meal", { ...log, nutrients: { vitaminD: 21 } });
  const s = await d.apply("log_meal", { ...log, id: "second-meal" });
  assert.equal(vitamin(s).total, 21);
  assert.equal(vitamin(s).unknown, 1);
  const changed = await d.apply("set_target", {
    key: "vitaminD",
    direction: "min",
    amount: 0.025,
    unit: "mg",
  });
  assert.equal(vitamin(changed).amount, 25);
  assert.equal(vitamin(changed).status, "incomplete");
  const removed = await d.apply("remove_target", { key: "vitaminD" });
  assert.equal(vitamin(removed), undefined);
  assert.deepEqual(others(removed), [2000, 120]);
  assert.equal(removed.entries.length, 2);
});

test("a chat app learns what is wrong with a goal it can't set", async () => {
  const d = await setup();
  const { handler } = server(d, true)._registeredTools.set_target;
  const said = async (key, amount, unit) => {
    const r = await handler({ key, amount, unit, direction: "max" });
    assert.ok(r.isError, key + " " + amount);
    return r.content[0].text;
  };
  const before = await d.today();
  const kcal = "unit must be kcal for Calories, or left out.";
  assert.equal(await said("calories", 2000, "g"), kcal);
  const whole =
    "amount must be a whole number of kcal from 1 to 50000 for Calories.";
  assert.equal(await said("calories", 1999.5), whole);
  assert.equal(await said("calories", 60000, "kcal"), whole);
  assert.equal(
    await said("vitaminD", 20, "kcal"),
    "unit must be g, mg or µg for Vitamin D, or left out for µg.",
  );
  // Stored in its own unit, 2 g is 2000000 µg and 1500.5 µg is 1.5005 mg.
  assert.equal(
    await said("vitaminD", 2, "g"),
    "amount for Vitamin D, converted to µg, must be from 0.001 to 1000000 with up to three decimals.",
  );
  assert.equal(
    await said("sodium", 1500.5, "µg"),
    "amount for Sodium, converted to mg, must be from 0.001 to 1000000 with up to three decimals.",
  );
  const { goals, targets } = await d.today();
  assert.deepEqual([goals, targets], [before.goals, before.targets]);
});
