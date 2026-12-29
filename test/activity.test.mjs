import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { asShown, credit, measured, toSend } from "../mobile/activity.ts";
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

test("distance workouts count at 90% and everything else at 50%", () => {
  assert.equal(measured({ moving: 600, other: 200 }), 640);
  assert.equal(measured({ moving: 0, other: 300 }), 150);
  // The amounts shown are steps of 10, because a Watch is often far off.
  assert.equal(credit(643, "standard"), 640);
  assert.equal(credit(640, "lower"), 480);
  assert.equal(credit(640, "higher"), 700);
  // Even Higher never adds more than the Watch reported.
  assert.ok(credit(measured({ moving: 1000, other: 0 }), "higher") <= 1000);
});

test("off is the default and changes nothing", async () => {
  const { d } = await setup(null);
  const before = await d.today();
  assert.equal(before.activity, null);
  const after = await d.saveActivity({ day, calories: 500 });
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
  const t = await d.saveActivity({ day, calories: 600 });
  assert.equal(t.goals.calories, 1800);
  assert.deepEqual(t.activity, {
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
  await d.saveActivity({ day, calories: 600 });
  const lower = await d.apply("set_activity", { level: "lower" });
  assert.deepEqual(
    [lower.goals.calories, lower.activity.calories],
    [1800, 450],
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
  await d.saveActivity({ day, calories: 300 });
  const t = await d.apply("set_goals", { calories: 1700 });
  assert.deepEqual([t.goals.calories, t.activity.goal], [1700, 2000]);
});

test("a day's activity ends with that day", async () => {
  const { db, d } = await setup();
  await d.saveActivity({ day, calories: 600 });
  const tomorrow = person(db, "UTC", new Date("2026-05-05T00:01:00Z"));
  const t = await tomorrow.today();
  assert.deepEqual([t.activity.calories, t.activity.goal], [null, 1800]);
  // A total read just before midnight must not count for the new day.
  const late = await tomorrow.saveActivity({ day, calories: 700 });
  assert.equal(late.activity.calories, null);
});

test("a corrected or withdrawn total replaces the old one", async () => {
  const { d } = await setup();
  await d.saveActivity({ day, calories: 600 });
  assert.equal(
    (await d.saveActivity({ day, calories: 200 })).activity.calories,
    200,
  );
  const none = await d.saveActivity({ day, calories: null });
  assert.deepEqual([none.activity.calories, none.activity.goal], [null, 1800]);
});

test("only the phone's one number is accepted, and it isn't a chat tool", async () => {
  const { d } = await setup();
  for (const bad of [
    { day, calories: -1 },
    { day, calories: 1.5 },
    { day, calories: 20001 },
    { day, calories: 100, workouts: [] },
    { calories: 100 },
  ])
    await assert.rejects(d.saveActivity(bad));
  assert.ok(!("activity" in schemas) && !("save_activity" in schemas));
});

test("the phone sends a total only when it matters", () => {
  const at = (calories, level = "standard") => ({ level, calories, goal: 0 });
  const run = { moving: 600, other: 200 };
  const send = (reading, now, minutes = 60, mine = true) =>
    toSend(reading, now, { mine, minutes });
  assert.equal(send(run, null), undefined);
  assert.equal(send(run, at(null), 0), 640);
  assert.equal(send(run, at(640)), undefined);
  assert.equal(send(run, at(620)), undefined);
  assert.equal(send(run, at(610)), 640);
  // During a workout, small steps wait so widgets keep their refreshes.
  assert.equal(send(run, at(610), 9), undefined);
  assert.equal(send(run, at(540), 9), 640);
  // A deleted workout lowers it again.
  assert.equal(send({ moving: 0, other: 200 }, at(640)), 100);
  // Nothing readable is not zero. Withdraw only a number this phone sent.
  assert.equal(send(null, at(null)), undefined);
  assert.equal(send(null, at(640)), null);
  assert.equal(send(null, at(640), 60, false), undefined);
  // Compare at the chosen level, as that is what the server shows.
  assert.equal(send(run, at(480, "lower")), undefined);
});

test("setup keeps activity on, and pantry ideas and the goal's state use the total", async () => {
  const { d } = await setup();
  await d.saveActivity({ day, calories: 600 });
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
  await d.saveActivity({ day, calories: 500 });
  const on = await d.apply("set_activity", {
    level: "standard",
    calories: 1800,
  });
  assert.equal(on.activity.calories, null);
});
