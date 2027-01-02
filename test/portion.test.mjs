import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { voice } from "../worker/voice.ts";
import { server } from "../worker/mcp.mjs";
import {
  readServing,
  scaled,
  servingText,
  stepped,
} from "../mobile/portion.ts";

const zone = "America/New_York";
const now = new Date("2026-12-28T17:00:00Z");
const eggs = {
  amount: 2,
  unit: "egg",
  reference: { amount: 2, calories: 140, nutrients: { protein: 12, sugar: 0 } },
};
const chicken = {
  amount: 100,
  unit: "g",
  reference: { amount: 100, calories: 165, nutrients: { protein: 31 } },
};
// What the app sends.
const food = (portion, amount = portion.amount) => {
  const p = { ...portion, amount };
  return {
    description: "Food",
    serving: servingText(p),
    ...scaled(p),
    estimated: false,
    portion: p,
  };
};
const id = "portion-001";
const setup = () => {
  const db = database();
  return { db, d: person(db, zone, now) };
};

test("an amount scales from its reference without drift, and unknown stays unknown", () => {
  assert.deepEqual(scaled({ ...eggs, amount: 1.5 }), {
    calories: 105,
    nutrients: { protein: 9, sugar: 0 },
  });
  assert.deepEqual(scaled({ ...eggs, amount: 2.5 }), {
    calories: 175,
    nutrients: { protein: 15, sugar: 0 },
  });
  assert.deepEqual(scaled({ ...chicken, amount: 170 }), {
    calories: 281,
    nutrients: { protein: 52.7 },
  });
  // Exactly 116.4999 and 16.5 kcal.
  assert.equal(scaled({ ...chicken, amount: 70.606 }).calories, 116);
  const reference = { amount: 0.2, calories: 11, nutrients: {} };
  assert.equal(scaled({ amount: 0.3, unit: "oz", reference }).calories, 17);
  assert.equal(servingText({ amount: 167, unit: "g" }), "167 g");
  assert.equal(servingText({ amount: 0.5, unit: "cup" }), "0.5 cup");
  assert.equal(servingText({ amount: 1.5, unit: "egg" }), "1.5 eggs");
});

test("steps are half a piece or 5 g, keep a typed amount, and never reach zero", () => {
  assert.equal(stepped(2, "egg", -1), 1.5);
  assert.equal(stepped(0.5, "egg", -1), null);
  assert.equal(stepped(1.25, "cup", 1), 1.75);
  assert.equal(stepped(77, "g", 1), 82);
  assert.equal(stepped(5, "mL", -1), null);
  assert.equal(stepped(0.3, "oz", 1), 0.8);
});

test("a quantity can use a preset or a food-specific unit", () => {
  const read = (serving) => {
    const p = readServing({ serving, calories: 10, nutrients: {} });
    return p && [p.amount, p.unit];
  };
  assert.deepEqual(read("2 eggs"), [2, "egg"]);
  assert.deepEqual(read("170g"), [170, "g"]);
  assert.deepEqual(read("1.5 Cups"), [1.5, "cup"]);
  assert.deepEqual(read("2 large eggs"), [2, "large eggs"]);
  assert.deepEqual(read("1.5 demi-parts"), [1.5, "demi-parts"]);
  assert.deepEqual(read("2 cucharadas"), [2, "cucharadas"]);
  assert.deepEqual(read("1 poignée"), [1, "poignée"]);
  assert.deepEqual(read("250 ml"), [250, "mL"]);
  for (const text of [
    "a small bowl",
    "2 eggs, 1 slice",
    "1/2 cup",
    "2 large eggs, 1 cup",
    "0 g",
    "1,000 g",
    "2",
    "g",
    "as described",
  ])
    assert.equal(read(text), null, text);
});

test("a changed amount moves the day, the widget and the Health feed, for that meal only", async () => {
  const { d } = setup();
  await d.apply("log_meal", { ...food(chicken), id: "portion-other" });
  const logged = await d.apply("log_meal", { ...food(eggs), id });
  assert.deepEqual(logged.logged[0].portion, eggs);
  // A retry adds nothing, and the same id with another amount is refused.
  assert.equal(
    (await d.apply("log_meal", { ...food(eggs), id })).entries.length,
    2,
  );
  await assert.rejects(d.apply("log_meal", { ...food(eggs, 3), id }));
  let revision = 1;
  for (const amount of [1.5, 0.333, 7, 2.5])
    await d.apply("update_meal", {
      ...food(eggs, amount),
      id,
      revision: revision++,
    });
  const day = await d.today();
  const entry = day.entries.find((e) => e.id === id);
  assert.equal(entry.serving, "2.5 eggs");
  assert.deepEqual(entry.portion, { ...eggs, amount: 2.5 });
  assert.equal(day.calories, 165 + 175);
  const widget = await d.totals(true);
  assert.equal(widget.calories, 340);
  assert.ok(!JSON.stringify(widget).includes("portion"));
  const feed = await d.changes(0);
  assert.equal(feed.length, 2);
  const change = feed.find((m) => m.id === id);
  assert.deepEqual(
    [change.calories, change.nutrients, change.revision],
    [175, { protein: 15, sugar: 0 }, 5],
  );
  assert.equal(day.entries.find((e) => e.id !== id).revision, 1);
});

test("a portion that doesn't match its food is refused", async () => {
  const { d } = setup();
  for (const wrong of [
    { calories: 141 },
    { serving: "3 eggs" },
    { nutrients: { protein: 12 } },
    { nutrients: { protein: 12, sugar: 0, fiber: 1 } },
    { portion: { ...eggs, amount: 0 } },
    { portion: { ...eggs, unit: "bowl" } },
  ]) {
    const bad = { ...food(eggs), ...wrong };
    await assert.rejects(d.apply("log_meal", { ...bad, id }));
    for (const action of ["save_meal", "save_pantry"])
      await assert.rejects(
        d.apply(action, {
          ...bad,
          name: "Eggs",
          ...(action === "save_pantry" && { available: true }),
        }),
      );
  }
  assert.equal((await d.today()).entries.length, 0);
});

test("a client that sends only text and totals keeps a portion that still fits and hides one that doesn't", async () => {
  const { d } = setup();
  await d.apply("log_meal", { ...food(eggs), id });
  const { portion, ...plain } = food(eggs);
  let revision = 1;
  for (const [action, list] of [
    ["save_meal", "saved"],
    ["save_pantry", "pantry"],
  ]) {
    const save = async (food) => {
      const more = action === "save_pantry" && { available: !!food.portion };
      const day = await d.apply(action, { ...food, ...more, name: "Eggs" });
      return day[list][0].portion;
    };
    const big = food(eggs, 3);
    assert.deepEqual(await save(big), big.portion);
    const { portion: _, ...text } = big;
    assert.deepEqual(await save(text), big.portion, action);
    assert.equal(await save({ ...text, calories: 1 }), undefined, action);
  }
  const edit = async (changes) =>
    (
      await d.apply("update_meal", {
        ...plain,
        ...changes,
        id,
        revision: revision++,
      })
    ).entries[0];
  const renamed = await edit({ description: "Fried eggs" });
  assert.deepEqual(renamed.portion, portion);
  const corrected = await edit({ calories: 180 });
  assert.equal(corrected.calories, 180);
  assert.equal(corrected.portion, undefined);
  assert.equal((await edit({ serving: "1 bowl" })).portion, undefined);
});

test("a client that sends protein alone can't leave a reference without the other nutrients", async () => {
  const { d } = setup();
  const known = { ...eggs.reference, nutrients: { protein: 12, fiber: 3 } };
  const before = food({ ...eggs, reference: known });
  const { nutrients, ...sent } = food({
    ...eggs,
    reference: { ...known, nutrients: { protein: 12 } },
  });
  const alone = { ...sent, protein: 12 };
  await d.apply("log_meal", { ...before, id });
  await assert.rejects(d.apply("update_meal", { ...alone, id, revision: 1 }), {
    message: /portion/,
  });
  for (const [action, more] of [
    ["save_meal", {}],
    ["save_pantry", { available: true }],
  ]) {
    await d.apply(action, { ...before, ...more, name: "Eggs" });
    await assert.rejects(
      d.apply(action, { ...alone, ...more, name: "Eggs" }),
      { message: /portion/ },
      action,
    );
  }
  const day = await d.today();
  for (const [kept] of [day.entries, day.saved, day.pantry])
    assert.deepEqual(kept.portion, before.portion);
});

test("a frequent food takes the newest reference that still fits it", async () => {
  const { d } = setup();
  const per100 = (calories, amount = 1) => {
    const reference = { amount: 100, calories, nutrients: {} };
    return { amount, unit: "g", reference };
  };
  const log = (portion, n) =>
    d.apply("log_meal", {
      ...food(portion),
      id: "portion-00" + n,
      eaten: `2026-12-28T1${n}:00:00Z`,
    });
  // Both show 2 kcal for 1 g.
  await log(per100(199), 1);
  await log(per100(165), 2);
  // An older client made the newest one the same food, and its reference is for 3 g.
  await log(per100(165, 3), 3);
  const { portion, ...plain } = food(per100(165));
  await d.apply("update_meal", { ...plain, id: "portion-003", revision: 1 });
  const { frequent } = await d.today();
  assert.equal(frequent.length, 1);
  assert.deepEqual(frequent[0].portion, portion);
  assert.ok(!("portions" in frequent[0]));
});

test("a regular keeps its portion, logs it and leaves earlier meals alone", async () => {
  const { db, d } = setup();
  const saved = async () => (await d.today()).saved[0];
  await d.apply("log_meal", { ...food(eggs), id, favorite: "Eggs" });
  assert.deepEqual((await saved()).portion, eggs);
  const known = (amount, nutrients) => ({
    ...eggs,
    amount,
    reference: { ...eggs.reference, nutrients },
  });
  // A replaced reference doesn't keep a nutrient that was cleared.
  await d.apply("save_meal", {
    ...food(known(3, { protein: 12 })),
    name: "Eggs",
  });
  assert.deepEqual((await saved()).portion, known(3, { protein: 12 }));
  const day = await d.apply("log_saved", { name: "Eggs", id: "portion-002" });
  assert.deepEqual(
    day.entries.map((e) => [e.serving, e.calories, e.portion.amount]),
    [
      ["2 eggs", 140, 2],
      ["3 eggs", 210, 3],
    ],
  );
  // Siri renames a regular by sending the whole food, without the portion.
  const siri = voice(db, d);
  const { favorites, day: on } = await siri("voice_menu", {});
  assert.equal(favorites[0].food.portion, undefined);
  const replace = (from, food) =>
    siri("voice_favorite", {
      action: "replace",
      saved: { name: from.name, version: from.version },
      name: "My eggs",
      food,
      day: on,
    });
  await replace(favorites[0], favorites[0].food);
  assert.deepEqual((await saved()).portion, known(3, { protein: 12 }));
  const [renamed] = (await siri("voice_menu", {})).favorites;
  await replace(renamed, { ...renamed.food, calories: 99 });
  assert.equal((await saved()).calories, 99);
  assert.equal((await saved()).portion, undefined);
});

test("chat apps get and send the text and totals only", async () => {
  const { d } = setup();
  await d.apply("log_meal", { ...food(eggs), id, favorite: "Eggs" });
  await d.apply("log_meal", { ...food(eggs), id: "portion-002" });
  await d.apply("save_pantry", {
    ...food(eggs),
    name: "Eggs",
    available: true,
  });
  const day = await d.today();
  for (const list of [day.entries, day.saved, day.pantry, day.frequent])
    assert.deepEqual(list[0].portion, eggs);
  const tools = server(d, true)._registeredTools;
  for (const [name, args] of [
    ["get_today", {}],
    ["suggest_pantry", {}],
    ["log_saved", { name: "Eggs", id: "portion-003" }],
  ]) {
    const reply = await tools[name].handler(args);
    assert.ok(!reply.isError, name);
    assert.doesNotMatch(reply.content[0].text, /"portions?":/, name);
  }
  // A changed amount reaches them as new text and totals.
  await d.apply("update_meal", { ...food(eggs, 2.5), id, revision: 1 });
  const { structuredContent: seen } = await tools.get_today.handler({});
  assert.equal(seen.calories, 175 + 140 + 140);
  assert.equal(seen.entries.find((e) => e.id === id).serving, "2.5 eggs");
  for (const name of ["log_meal", "update_meal", "save_meal", "save_pantry"])
    assert.ok(!("portion" in tools[name].inputSchema.shape), name);
});

test("MCP requires measurable servings before writing any food", async () => {
  const { d } = setup();
  const mcp = (action, args) => d.apply(action, args, undefined, true);
  const dough = {
    description: "Pizza dough",
    serving: "1 slice",
    calories: 120,
    estimated: true,
  };
  const bad = { ...dough, serving: "2" };
  const name = "Pizza";
  for (const serving of [
    "2",
    "slice",
    "some",
    "0 slices",
    "one large",
    "1 2",
    "1 " + "a".repeat(33),
  ]) {
    await assert.rejects(
      mcp("log_meal", { ...dough, id, serving }),
      /1 slice, 2 pieces/,
    );
  }
  for (const [action, args] of [
    ["save_meal", { name, ...bad }],
    ["save_pantry", { name, ...bad, available: true }],
    ["save_items", { name, items: [dough, bad] }],
    ["log_items", { id, items: [dough, bad] }],
  ])
    await assert.rejects(mcp(action, args), /positive amount and unit/);
  const empty = await d.today();
  for (const list of [empty.entries, empty.pantry, empty.saved])
    assert.equal(list.length, 0);
  const { logged } = await mcp("log_items", {
    id,
    items: [dough, { ...dough, serving: "2 pieces" }],
  });
  assert.equal(logged.length, 2);
  assert.deepEqual(
    logged.map((f) => readServing(f)?.unit),
    ["slice", "piece"],
  );
  await assert.rejects(
    mcp("update_meal", { ...bad, id, revision: 1 }),
    /positive amount and unit/,
  );
  assert.equal(
    (await d.today()).entries.find((f) => f.id === id).serving,
    "1 slice",
  );
});

test("old logs can be retried but a new MCP log needs units even for an old regular", async () => {
  const { d } = setup();
  const mcp = (action, args) => d.apply(action, args, undefined, true);
  const old = {
    description: "Dough",
    serving: "as prepared",
    estimated: true,
    calories: 120,
  };
  const name = "Pizza";
  await d.apply("save_meal", { ...old, name });
  await d.apply("log_saved", { name, id });
  assert.equal((await mcp("log_saved", { name, id })).logged.length, 1);
  await assert.rejects(
    mcp("log_saved", { name, id: "another-log" }),
    /positive amount and unit/,
  );
  const prior = { ...old, id: "prior-log" };
  await d.apply("log_meal", prior);
  assert.equal((await mcp("log_meal", prior)).logged.length, 1);
  const today = await d.today();
  assert.equal(today.entries.length, 2);
  assert.equal(today.saved[0].serving, old.serving);
});

test("custom units round trip from chat to an app edit and back", async () => {
  const { d } = setup();
  const input = {
    id,
    description: "Dough",
    serving: "2 small wedges",
    calories: 300,
    nutrients: { protein: 8 },
    estimated: true,
  };
  const {
    logged: [entry],
  } = await d.apply("log_meal", input, undefined, true);
  const portion = readServing(entry);
  assert.equal(portion.unit, "small wedges");
  const changed = food(portion, 1.5);
  await d.apply("update_meal", { ...changed, id, revision: entry.revision });
  const [saved] = (await d.today()).entries;
  assert.equal(saved.serving, "1.5 small wedges");
  assert.deepEqual(saved.portion.reference, portion.reference);
  assert.equal(saved.calories, 225);
  assert.equal(saved.nutrients.protein, 6);
  assert.equal(scaled({ ...saved.portion, amount: 2 }).calories, 300);
});
