import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { Conflict } from "../worker/diary.ts";
import { voice } from "../worker/voice.ts";
import { server } from "../worker/mcp.mjs";
const zone = "America/New_York";
const now = new Date("2026-12-28T17:00:00Z");
const cereal = {
  description: "Cereal",
  serving: "1 cup",
  calories: 150,
  nutrients: { protein: 3, fiber: 4, sugar: 0.1 },
  estimated: true,
};
const banana = {
  description: "Banana",
  serving: "1 medium",
  calories: 105,
  nutrients: { protein: 1.3, fiber: 3.1, sugar: 0.2 },
  estimated: true,
};
const milk = {
  description: "Almond milk",
  serving: "1 cup",
  calories: 30,
  nutrients: { protein: 1, fiber: 0 },
  estimated: false,
};
const items = [cereal, banana, milk];
const id = "breakfast-001";
const meal = { id, slotId: "breakfast", items };
const setup = () => {
  const db = database();
  return { db, d: person(db, zone, now) };
};
const names = (list) => list.map((e) => e.description);
const slot = (d, key) => d.slots.find((s) => s.id === key);

test("a meal becomes one editable entry per food in the chosen slot", async () => {
  const { d } = setup();
  const day = await d.apply("log_items", meal);
  assert.deepEqual(names(day.entries), ["Cereal", "Banana", "Almond milk"]);
  assert.deepEqual(day.logged, day.entries);
  assert.ok(day.entries.every((e) => e.slotId === "breakfast"));
  assert.equal(day.calories, 285);
  assert.equal(day.protein, 5.3);
  assert.equal(slot(day, "breakfast").count, 3);
  // A known zero stays zero and an unknown amount stays unknown.
  assert.deepEqual(day.entries[2].nutrients, { protein: 1, fiber: 0 });
  assert.deepEqual(
    day.entries.map((e) => e.estimated),
    [true, true, false],
  );
  const edited = await d.apply("update_meal", {
    ...banana,
    id: day.logged[1].id,
    revision: 1,
    calories: 50,
    serving: "1/2",
  });
  assert.equal(edited.calories, 230);
  assert.equal(edited.entries[1].slotId, "breakfast");
  const moved = await d.apply("attribute_meal", {
    id: day.logged[1].id,
    revision: 2,
    slotId: "lunch",
  });
  assert.equal(slot(moved, "breakfast").count, 2);
  assert.equal(slot(moved, "lunch").count, 1);
});

test("twenty items keep their order and every id can be edited", async () => {
  const { d } = setup();
  const many = Array.from({ length: 20 }, (_, i) => ({
    ...milk,
    description: "Food " + i,
  }));
  const long = "x".repeat(77);
  const day = await d.apply("log_items", {
    id: long,
    slotId: null,
    items: many,
  });
  assert.deepEqual(names(day.entries), names(many));
  const last = day.logged[19];
  await d.apply("remove_meal", { id: last.id, revision: 1 });
  for (const bad of [
    { id: long + "x", slotId: null, items: many },
    { id, slotId: null, items: [...many, milk] },
    { id, slotId: null, items: [] },
    { id },
    { id, slotId: null, items: [{ ...milk, protein: 3 }] },
  ])
    await assert.rejects(d.apply("log_items", bad));
});

test("a retried meal never repeats a food or a Health export", async () => {
  const { d } = setup();
  await d.apply("log_items", meal);
  const feed = JSON.stringify(await d.changes(0));
  assert.equal(JSON.parse(feed).length, 3);
  const [first, second] = await Promise.all([
    d.apply("log_items", meal),
    d.apply("log_items", meal),
  ]);
  assert.equal(first.logged.length, 3);
  assert.equal(second.calories, 285);
  assert.equal(JSON.stringify(await d.changes(0)), feed);
  // The same id with anything different is refused.
  for (const changed of [
    { ...meal, slotId: "lunch" },
    { ...meal, items: items.slice(0, 2) },
    { ...meal, items: [cereal, banana, { ...milk, calories: 31 }] },
    {
      ...meal,
      items: [cereal, banana, { ...milk, nutrients: { protein: 1 } }],
    },
  ])
    await assert.rejects(d.apply("log_items", changed), Conflict);
  await assert.rejects(d.apply("log_meal", { ...milk, id }), Conflict);
  // Removing the first food leaves the others acknowledged and brings nothing back.
  await d.apply("remove_meal", { id, revision: 1 });
  assert.deepEqual(names((await d.apply("log_items", meal)).logged), [
    "Banana",
    "Almond milk",
  ]);
  assert.equal((await d.today()).calories, 135);
});

test("a meal that can't be saved whole leaves nothing behind", async () => {
  const { d } = setup();
  // The third food's id is taken by an unrelated entry.
  await d.apply("log_meal", { ...milk, id: id + "-03" });
  await assert.rejects(d.apply("log_items", meal), Conflict);
  await assert.rejects(
    d.apply("log_items", { ...meal, id: "another-meal", slotId: "missing" }),
    Conflict,
  );
  await assert.rejects(
    d.apply("log_items", { ...meal, eaten: "2026-12-27T17:00:00Z" }),
    Conflict,
  );
  assert.equal((await d.today()).entries.length, 1);
  assert.equal((await d.changes(0)).length, 1);
});

test("saving a usual breakfast logs nothing, and logging it writes each food", async () => {
  const { d } = setup();
  const usual = { name: "Usual breakfast", slotId: "breakfast", items };
  const kept = await d.apply("save_items", usual);
  assert.equal(kept.entries.length, 0);
  assert.equal((await d.changes(0)).length, 0);
  const [regular] = kept.saved;
  assert.deepEqual(names(regular.items), names(items));
  assert.equal(regular.slotId, "breakfast");
  // Clients that show one line get honest totals: sugar is unknown for the milk.
  assert.equal(regular.description, "Cereal, Banana, Almond milk");
  assert.equal(regular.calories, 285);
  assert.deepEqual(regular.nutrients, { protein: 5.3, fiber: 7.1 });
  const log = { name: "usual breakfast", id };
  const day = await d.apply("log_saved", log);
  assert.deepEqual(names(day.logged), names(items));
  assert.ok(day.entries.every((e) => e.slotId === "breakfast"));
  assert.deepEqual(day.saved, kept.saved);
  // The replay holds after the regular grows, shrinks to one food or goes away.
  await d.apply("save_items", { ...usual, items: [...items, milk] });
  assert.equal((await d.apply("log_saved", log)).logged.length, 3);
  await d.apply("save_items", { ...usual, items: [cereal] });
  assert.equal((await d.apply("log_saved", log)).logged.length, 3);
  await d.apply("remove_saved", { name: usual.name });
  const last = await d.apply("log_saved", log);
  assert.equal(last.entries.length, 3);
  assert.equal(last.logged.length, 3);
});

test("a named slot or null overrides the default, which can disappear", async () => {
  const { d } = setup();
  await d.apply("save_items", { name: "Usual", slotId: "breakfast", items });
  const go = (key, extra) =>
    d.apply("log_saved", { name: "Usual", id: "usual-" + key, ...extra });
  const slots = (r) => [...new Set(r.logged.map((e) => e.slotId))];
  assert.deepEqual(slots(await go("one", { slotId: "dinner" })), ["dinner"]);
  assert.deepEqual(slots(await go("two", { slotId: null })), [null]);
  await assert.rejects(go("three", { slotId: "missing" }), Conflict);
  await d.apply("remove_slot", { id: "breakfast", revision: 1 });
  assert.ok(!("slotId" in (await d.today()).saved[0]));
  assert.deepEqual(slots(await go("four")), [null]);
  await assert.rejects(
    d.apply("save_items", { name: "New", slotId: "breakfast", items }),
    Conflict,
  );
  assert.equal((await d.today()).saved.length, 1);
});

test("single-food editors can't flatten a regular with several foods", async () => {
  const { d, db } = setup();
  await d.apply("save_items", { name: "Usual", slotId: "breakfast", items });
  const before = (await d.today()).saved;
  await assert.rejects(
    d.apply("save_meal", { name: "usual", ...milk }),
    /several/,
  );
  assert.deepEqual((await d.today()).saved, before);
  // One food is an ordinary regular. Editing it keeps the default slot.
  await d.apply("save_items", {
    name: "Milk",
    slotId: "breakfast",
    items: [milk],
  });
  await d.apply("save_meal", { name: "Milk", ...milk, calories: 40 });
  const [saved] = (await d.today()).saved;
  assert.equal(saved.calories, 40);
  assert.equal(saved.slotId, "breakfast");
  assert.ok(!("items" in saved));
  // A damaged row can be replaced, as before.
  db.prepare("INSERT INTO regulars(user_id,name,food) VALUES(?,?,?)")
    .bind("person-one", "Broken", "{")
    .run();
  await d.apply("save_meal", { name: "Broken", ...milk });
  assert.equal((await d.today()).saved.length, 3);
});

test("changing a regular's foods keeps its slot unless it is cleared", async () => {
  const { d } = setup();
  const save = async (extra) =>
    (await d.apply("save_items", { name: "Usual", items, ...extra })).saved[0];
  await save({ slotId: "breakfast" });
  const swapped = await save({ items: [cereal, milk] });
  assert.equal(swapped.slotId, "breakfast");
  assert.equal(swapped.items.length, 2);
  assert.equal((await save({ slotId: "lunch" })).slotId, "lunch");
  assert.ok(!("slotId" in (await save({ slotId: null }))));
});

test("a long request id still replays after its regular grows", async () => {
  const { d } = setup();
  const log = { name: "Usual", id: "y".repeat(79) };
  await d.apply("save_items", { name: "Usual", items: [milk] });
  await d.apply("log_saved", log);
  await d.apply("save_items", { name: "Usual", items });
  assert.equal((await d.apply("log_saved", log)).logged.length, 1);
  await assert.rejects(
    d.apply("log_saved", { ...log, id: "z".repeat(79) }),
    /shorter/,
  );
  assert.equal((await d.today()).entries.length, 1);
});

test("a combined portion stays within the limits of one food", async () => {
  const { d } = setup();
  const huge = { ...milk, calories: 30000 };
  await assert.rejects(
    d.apply("save_items", { name: "Huge", items: [huge, huge] }),
    /add up/,
  );
  const wordy = items.map((i) => ({ ...i, description: "🥣".repeat(40) }));
  const [saved] = (await d.apply("save_items", { name: "Long", items: wordy }))
    .saved;
  assert.ok(saved.description.length <= 160);
  assert.ok(saved.description.isWellFormed());
  assert.ok(saved.description.endsWith("…"));
});

test("Siri logs each food of a regular and can rename but not flatten it", async () => {
  const { db, d } = setup();
  const day = "2026-12-28";
  const run = voice(db, d);
  await d.apply("save_items", { name: "Usual", slotId: "breakfast", items });
  const [favorite] = (await run("voice_menu", {})).favorites;
  assert.equal(favorite.slotId, "breakfast");
  assert.equal(favorite.food.calories, 285);
  assert.equal(favorite.several, true);
  const { food, ...rest } = favorite;
  const saved = { name: rest.name, version: rest.version };
  const log = { day, id: "voice-usual-1", saved, slotId: "breakfast" };
  assert.equal((await run("voice_log", log)).confirmedSlotId, "breakfast");
  assert.equal((await run("voice_log", log)).calories, 285);
  assert.equal((await d.today()).entries.length, 3);
  // A retry still confirms the slot after the first food was moved out of it.
  const [first] = (await d.today()).entries;
  await d.apply("attribute_meal", {
    id: log.id,
    revision: first.revision,
    slotId: null,
  });
  assert.equal((await run("voice_log", log)).confirmedSlotId, "breakfast");
  await d.apply("attribute_meal", {
    id: log.id,
    revision: first.revision + 1,
    slotId: "breakfast",
  });
  // An older app doesn't mention the default slot, so it isn't applied.
  await run("voice_log", { day, id: "voice-usual-2", saved });
  assert.equal(slot(await d.today(), "breakfast").count, 3);
  const replace = (name, food) =>
    run("voice_favorite", { day, action: "replace", saved, name, food });
  await assert.rejects(replace("Usual", { ...food, calories: 1 }), Conflict);
  await replace("Weekday", food);
  const [renamed] = (await d.today()).saved;
  assert.equal(renamed.name, "Weekday");
  assert.equal(renamed.items.length, 3);
  assert.equal(renamed.slotId, "breakfast");
  // A regular of one food can be edited, and keeps its usual slot.
  await d.apply("save_items", { name: "Milk", slotId: "lunch", items: [milk] });
  const one = (await run("voice_menu", {})).favorites[0];
  assert.equal(one.several, undefined);
  await run("voice_favorite", {
    day,
    action: "replace",
    saved: { name: one.name, version: one.version },
    name: "Oat milk",
    food: { ...one.food, calories: 55 },
  });
  const edited = (await run("voice_menu", {})).favorites[0];
  assert.equal(edited.food.calories, 55);
  assert.equal(edited.slotId, "lunch");
  await d.apply("remove_slot", { id: "lunch", revision: 1 });
  assert.ok(!("slotId" in (await run("voice_menu", {})).favorites[0]));
});

test("the previous Worker's Siri edit can't erase separate foods after a rollback", async () => {
  const { db, d } = setup();
  const edit = (from, to) => {
    const { name, version } = db
      .prepare("SELECT name,version FROM regulars WHERE name=?")
      .bind(from)
      .all().results[0];
    // The statement that Worker runs, with the combined portion it was shown.
    return db
      .prepare(
        "UPDATE OR IGNORE regulars SET name=?,food=? WHERE user_id=? AND name=? COLLATE BINARY AND version=?",
      )
      .bind(to, JSON.stringify(milk), d.user, name, version)
      .run().meta.changes;
  };
  await d.apply("save_items", { name: "Usual", slotId: "breakfast", items });
  await d.apply("save_items", { name: "Milk", items: [milk] });
  // No change is what makes that Worker answer with a conflict.
  assert.equal(edit("Usual", "Weekday"), 0);
  assert.ok(edit("Milk", "Oat milk"));
  const { saved } = await d.today();
  const usual = saved.find((r) => r.name === "Usual");
  assert.equal(usual.items.length, 3);
  assert.equal(usual.slotId, "breakfast");
});

test("tool listing leaves the slot to the server and older calls still work", async () => {
  const { d } = setup();
  const mcp = server(d, true);
  const tools = mcp._registeredTools;
  const listed = (name) =>
    tools[name].inputSchema["~standard"].jsonSchema.input({
      target: "draft-2020-12",
    });
  assert.ok(!("favorite" in listed("log_meal").properties));
  const schema = listed("log_items");
  assert.deepEqual(schema.required.sort(), ["id", "items"]);
  assert.ok(
    "fiber" in schema.properties.items.items.properties.nutrients.properties,
  );
  // A required slot makes a model send null whenever it is unsure.
  for (const name of ["log_meal", "log_items", "log_saved"]) {
    assert.ok(listed(name).properties.slotId, name);
    assert.ok(!listed(name).required.includes("slotId"), name);
    assert.match(tools[name].description, /null only if they ask for no slot/);
    assert.match(tools[name].description, /set eaten if they ate earlier/);
  }
  // The wording is what makes a model separate foods and leave the slot out.
  for (const name of ["log_items", "save_items"])
    assert.match(
      tools[name].description,
      /Each distinct food or drink is its own/,
    );
  for (const name of ["log_items", "log_meal"])
    assert.match(
      tools[name].description,
      /ambiguous, ask.*Otherwise leave slotId out/,
    );
  assert.match(tools.log_meal.description, /two or more, use log_items/);
  // A "Breakfast burrito" that is usually lunch stays lunch.
  assert.match(
    tools.log_saved.description,
    /user names a slot, or if the regular has no slotId and its name says one/,
  );
  for (const [name, tool] of Object.entries(tools))
    assert.ok(tool.description, name);
  const old = await tools.log_meal.inputSchema["~standard"].validate({
    ...milk,
    id,
  });
  assert.ok(!old.issues);
  assert.equal((await d.apply("log_meal", old.value)).entries[0].slotId, null);
});

test("saved items round-trip without turning unknown protein into zero", async () => {
  const { d } = setup();
  const items = [
    { ...cereal, nutrients: { fiber: 1 } },
    { ...milk, nutrients: { protein: 0 } },
  ];
  const name = "Round trip";
  await d.apply("save_items", { name, items });
  const copy = (await d.today()).saved.find((r) => r.name === name).items;
  assert.deepEqual(copy, items);
  await d.apply("save_items", { name, items: copy });
  const { logged } = await d.apply("log_items", {
    id,
    slotId: null,
    items: copy,
  });
  assert.deepEqual(
    logged.map((e) => e.nutrients),
    items.map((i) => i.nutrients),
  );
});
