import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { asShown, credit, toSend } from "../mobile/activity.ts";
import { schemas } from "../worker/diary.ts";

const noon = new Date("2026-05-04T12:00:00Z");
const day = "2026-05-04";
const food = { serving: "1 bowl", estimated: true };
const setup = async (level = "standard") => {
  const db = database();
  const d = person(db, "UTC", noon);
  await d.apply("set_goals", {
    calories: 1800,
    protein: 100,
    wake: "06:00",
    sleep: "18:00",
  });
  if (level) await d.apply("set_activity", { level, calories: 1800 });
  return { db, d };
};

// As a phone that was asked about the current choice.
const send = async (d, total) =>
  d.saveActivity({
    id: (await d.today()).activity?.id ?? crypto.randomUUID(),
    zone: "UTC",
    ...total,
  });

// Counts for exactly n at Standard.
const adds = (n) => ({ moving: 0, other: n * 2 });

test("each level counts its own share of workouts and of the rest", () => {
  const reading = { moving: 1000, other: 1000 };
  for (const [level, moving, other] of [
    ["lower", 700, 400],
    ["standard", 900, 500],
    ["higher", 1000, 600],
  ]) {
    assert.equal(credit({ ...reading, other: 0 }, level), moving);
    assert.equal(credit({ ...reading, moving: 0 }, level), other);
    assert.equal(credit(reading, level), moving + other);
  }
  // The amounts shown are steps of 10, because a Watch is often far off.
  assert.equal(credit({ moving: 604, other: 200 }, "standard"), 640);
});

test("off is the default and changes nothing", async () => {
  const { d } = await setup(null);
  const before = await d.today();
  assert.equal(before.activity, null);
  const after = await send(d, { day, reading: adds(500) });
  assert.deepEqual(after, before);
  assert.equal(after.goals.calories, 1800);
});

test("turning it on needs a base goal, so an old one is never reinterpreted", async () => {
  const { d } = await setup(null);
  await assert.rejects(d.apply("set_activity", { level: "standard" }), {
    message: /almost no movement/,
  });
  assert.equal((await d.today()).activity, null);
  const on = await d.apply("set_activity", {
    level: "standard",
    calories: 1600,
  });
  assert.equal(on.goals.calories, 1600);
  assert.deepEqual(on.activity, {
    id: on.activity.id,
    level: "standard",
    calories: null,
    goal: 1600,
  });
  const nobody = person(database(), "UTC", noon);
  await assert.rejects(
    nobody.apply("set_activity", { level: "standard", calories: 1600 }),
    { message: /calorie goal first/ },
  );
});

test("the day's activity raises calories left, pace and what widgets get", async () => {
  const { d } = await setup();
  await d.apply("log_meal", {
    ...food,
    id: "soup-0001",
    description: "Soup",
    calories: 600,
  });
  const t = await send(d, { day, reading: adds(600) });
  assert.equal(t.goals.calories, 1800);
  assert.deepEqual(t.activity, {
    id: t.activity.id,
    level: "standard",
    calories: 600,
    goal: 2400,
  });
  assert.equal(t.remaining.calories, 1800);
  // Noon is halfway through these waking hours.
  assert.equal(t.pace.calories, 1200);
  // Nutrient goals keep their amount. Their pace follows the share eaten.
  const protein = t.targets.find((x) => x.key === "protein");
  assert.deepEqual([protein.amount, protein.pace], [100, 25]);
  const widget = await d.totals();
  assert.equal(widget.goals.calories, 2400);
  assert.equal(widget.activity, undefined);
  assert.deepEqual(asShown(t), widget);
});

test("changing the level applies at once to what was already sent", async () => {
  const { d } = await setup();
  await send(d, { day, reading: adds(600) });
  const lower = await d.apply("set_activity", { level: "lower" });
  assert.deepEqual(
    [lower.goals.calories, lower.activity.calories],
    [1800, 480],
  );
  const off = await d.apply("set_activity", { level: "off" });
  assert.equal(off.activity, null);
  // Turning it back on starts without yesterday's or an earlier amount.
  const on = await d.apply("set_activity", {
    level: "standard",
    calories: 1800,
  });
  assert.equal(on.activity.calories, null);
});

test("editing goals keeps activity on, and editing the base never adds it in", async () => {
  const { d } = await setup();
  await send(d, { day, reading: adds(300) });
  const t = await d.apply("set_goals", { calories: 1700 });
  assert.deepEqual([t.goals.calories, t.activity.goal], [1700, 2000]);
});

test("a day's activity ends with that day", async () => {
  const { db, d } = await setup();
  await send(d, { day, reading: adds(600) });
  const tomorrow = person(db, "UTC", new Date("2026-05-05T00:01:00Z"));
  const t = await tomorrow.today();
  assert.deepEqual([t.activity.calories, t.activity.goal], [null, 1800]);
  // A total read just before midnight must not count for the new day.
  const late = await send(tomorrow, { day, reading: adds(700) });
  assert.equal(late.activity.calories, null);
});

test("a corrected or withdrawn total replaces the old one", async () => {
  const { d } = await setup();
  await send(d, { day, reading: adds(600) });
  assert.equal(
    (await send(d, { day, reading: adds(200) })).activity.calories,
    200,
  );
  const none = await send(d, { day, reading: null });
  assert.deepEqual([none.activity.calories, none.activity.goal], [null, 1800]);
});

test("only the phone's two totals are accepted, and it isn't a chat tool", async () => {
  const { d } = await setup();
  const reading = { moving: 100, other: 100 };
  for (const bad of [
    { day, reading: { ...reading, moving: -1 } },
    { day, reading: { ...reading, other: 1.5 } },
    { day, reading: { ...reading, other: 20001 } },
    { day, reading: { moving: 100 } },
    { day, reading: { ...reading, workouts: [] } },
    { day, calories: 100 },
    { day, reading, id: "" },
    { day, reading, zone: undefined },
    { reading },
  ])
    await assert.rejects(send(d, bad));
  assert.ok(!("activity" in schemas) && !("save_activity" in schemas));
});

test("the phone sends a total only when it matters", () => {
  const at = (calories, level = "standard") => ({ level, calories, goal: 0 });
  const run = { moving: 600, other: 200 };
  const sends = (reading, now, minutes = 60, mine = true) =>
    toSend(reading, now, { mine, minutes });
  assert.equal(sends(run, null), undefined);
  assert.deepEqual(sends(run, at(null), 0), run);
  assert.deepEqual(sends(run, at(640)), undefined);
  assert.deepEqual(sends(run, at(620)), undefined);
  assert.deepEqual(sends(run, at(610)), run);
  // During a workout, small steps wait so widgets keep their refreshes.
  assert.deepEqual(sends(run, at(610), 9), undefined);
  assert.deepEqual(sends(run, at(540), 9), run);
  // A deleted workout lowers it again.
  const deleted = { moving: 0, other: 200 };
  assert.deepEqual(sends(deleted, at(640)), deleted);
  // Whole numbers leave the phone.
  assert.deepEqual(sends({ moving: 599.6, other: 200.4 }, at(null)), run);
  // Nothing readable is not zero. Withdraw only a number this phone sent.
  assert.equal(sends(null, at(null)), undefined);
  assert.equal(sends(null, at(640)), null);
  assert.equal(sends(null, at(640), 60, false), undefined);
  // Compare at the chosen level, as that is what the server shows.
  assert.deepEqual(sends(run, at(500, "lower")), undefined);
});

test("setup keeps activity on, and pantry ideas and the goal's state use the total", async () => {
  const { d } = await setup();
  await send(d, { day, reading: adds(600) });
  const t = await d.welcomeGoals({ calories: 1500 });
  assert.deepEqual([t.goals.calories, t.activity.goal], [1500, 2100]);
  const logged = await d.apply("log_meal", {
    ...food,
    id: "stew-0001",
    description: "Stew",
    calories: 1600,
  });
  // Over the base, but not over the day's total.
  assert.equal(logged.calorieStatus, "nearing");
  const ideas = await d.apply("suggest_pantry", {});
  assert.equal(ideas.remaining.calories, 500);
});

test("a total sent while activity is off is not kept for later", async () => {
  const { d } = await setup(null);
  await send(d, { day, reading: adds(500) });
  const on = await d.apply("set_activity", {
    level: "standard",
    calories: 1800,
  });
  assert.equal(on.activity.calories, null);
});

test("a total counts only for the choice and time zone it was read for", async () => {
  const { d } = await setup();
  const { id } = (await d.today()).activity;
  const total = { id, zone: "UTC", day, reading: adds(500) };
  const elsewhere = await d.saveActivity({ ...total, zone: "Europe/London" });
  assert.equal(elsewhere.activity.calories, null);
  // Another level is the same choice.
  await d.apply("set_activity", { level: "standard" });
  assert.equal((await d.saveActivity(total)).activity.calories, 500);
  // A chat app turns it off and on. A phone that missed that isn't asked again.
  await d.apply("set_activity", { level: "off" });
  await d.apply("set_activity", { level: "standard", calories: 1800 });
  assert.equal((await d.saveActivity(total)).activity.calories, null);
});
