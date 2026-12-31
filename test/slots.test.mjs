import { test } from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
const zone = "America/New_York";
const toast = {
  description: "Toast",
  serving: "1 slice",
  calories: 125,
  protein: 5,
  estimated: true,
};
const lunch = {
  id: "lunch",
  revision: 1,
  name: "Lunch",
  time: "12:30",
  remind: true,
};
const find = (d) => d.slots.find((s) => s.id === "lunch");
test("missing status follows diary time, not timestamps or number of entries", async () => {
  const db = database();
  const at = (iso) => person(db, zone, new Date(iso));
  const before = at("2026-03-08T16:59:00Z");
  assert.equal(find(await before.apply("save_slot", lunch)).missing, false);
  const a = at("2026-03-08T17:00:00Z");
  const first = { ...toast, id: "test-toast" };
  assert.equal(find(await a.apply("log_meal", first)).missing, true);
  const d = await a.apply("attribute_meal", {
    id: first.id,
    revision: 1,
    slotId: "lunch",
  });
  assert.equal(find(d).missing, false);
  assert.equal((await a.changes(0)).length, 1);
  await a.apply("save_meal", { ...toast, name: "Regular" });
  const second = { name: "Regular", id: "test-regular", slotId: "lunch" };
  await a.apply("log_saved", second);
  assert.equal(find(await a.apply("log_saved", second)).count, 2);
  const edited = await a.apply("update_meal", {
    ...first,
    revision: 2,
    calories: 130,
  });
  assert.equal(edited.entries.find((e) => e.id === first.id).slotId, "lunch");
  assert.equal(
    find(await a.apply("remove_meal", { id: second.id, revision: 1 })).missing,
    false,
  );
  assert.equal(
    find(await a.apply("update_meal", { ...first, revision: 3, slotId: null }))
      .missing,
    true,
  );
  await a.apply("attribute_meal", {
    id: first.id,
    revision: 4,
    slotId: "lunch",
  });
  const next = await at("2026-03-09T17:00:00Z").today();
  assert.equal(find(next).count, 0);
  assert.equal(find(next).missing, true);
});
test("rename preserves attribution, removal keeps totals and does not export to Health", async () => {
  const a = person(database(), zone);
  await a.apply("log_meal", { ...toast, id: "toast-002", slotId: "lunch" });
  const renamed = await a.apply("save_slot", { ...lunch, name: "Midday" });
  assert.equal(find(renamed).count, 1);
  await assert.rejects(a.apply("save_slot", lunch));
  await assert.rejects(a.apply("remove_slot", { id: "lunch", revision: 1 }));
  const detached = await a.apply("remove_slot", { id: "lunch", revision: 2 });
  assert.equal(detached.calories, 125);
  assert.equal(detached.entries[0].slotId, null);
  assert.deepEqual(await a.changes(1), []);
  await assert.rejects(
    a.apply("log_meal", {
      ...toast,
      id: "toast-003",
      slotId: "lunch",
      favorite: "Absent",
    }),
  );
  assert.equal((await a.today()).saved.length, 0);
  await assert.rejects(a.apply("save_slot", { ...lunch, time: "24:00" }));
  await assert.rejects(
    a.apply("save_slot", { name: "dinner", time: "19:00", remind: false }),
  );
  const late = await a.apply("save_slot", {
    name: "Late",
    time: "23:50",
    remind: true,
  });
  assert.equal(late.slots.at(-1).remindAt, "23:59");
});

// Chat apps leave the slot to the server. Default slots are 08:00, 12:30, 15:30 and 18:30.
const chat = (d, action, input) => d.apply(action, input, undefined, true);
const slotsOf = (r) => [...new Set(r.logged.map((e) => e.slotId))];
test("a chat meal without a slot goes by when it was eaten, in the person's zone", async () => {
  const db = database();
  const d = person(db, zone, new Date("2026-07-02T03:30:00Z")); // 23:30
  const names = Object.fromEntries(
    (await d.today()).slots.map((s) => [s.id, s.name]),
  );
  for (const [clock, expected] of [
    ["05:59", undefined],
    ["06:00", "Breakfast"],
    ["10:00", "Breakfast"],
    ["10:15", undefined],
    ["10:30", "Lunch"],
    ["12:10", "Lunch"],
    ["14:00", "Lunch"], // As close to the snack. The earlier slot wins.
    ["14:01", "Afternoon snack"],
    ["20:30", "Dinner"],
    ["20:31", undefined],
  ]) {
    const { logged } = await chat(d, "log_meal", {
      ...toast,
      id: "at-" + clock.replace(":", "-"),
      eaten: `2026-07-01T${clock}:00-04:00`,
    });
    assert.equal(names[logged[0].slotId], expected, clock);
  }
  // No time given means now, which is far from any slot.
  const late = { ...toast, id: "late-toast" };
  assert.deepEqual(slotsOf(await chat(d, "log_meal", late)), [null]);
});
test("a named slot and no slot both win over the time", async () => {
  const d = person(database(), zone, new Date("2026-07-01T16:30:00Z"));
  const items = [toast, { ...toast, description: "Egg" }];
  for (const [key, slot, expected] of [
    ["named", { slotId: "dinner" }, "dinner"],
    ["none", { slotId: null }, null],
    ["unsaid", {}, "lunch"],
  ])
    for (const [action, food] of [
      ["log_meal", toast],
      ["log_items", { items: items.map(({ protein, ...i }) => i) }],
    ]) {
      const id = action + "-" + key;
      assert.deepEqual(
        slotsOf(await chat(d, action, { ...food, id, ...slot })),
        [expected],
        id,
      );
    }
});
test("a regular's usual slot comes before the time", async () => {
  const d = person(database(), zone, new Date("2026-07-01T16:30:00Z"));
  await d.apply("save_meal", { ...toast, name: "Toast" });
  const { protein, ...item } = toast;
  await d.apply("save_items", {
    name: "Usual",
    slotId: "breakfast",
    items: [item],
  });
  const log = async (name, key, eaten) =>
    slotsOf(
      await chat(d, "log_saved", { name, id: "regular-" + key, ...eaten }),
    );
  assert.deepEqual(await log("Usual", "usual"), ["breakfast"]);
  assert.deepEqual(await log("Toast", "now"), ["lunch"]);
  const early = { eaten: "2026-07-01T08:10:00-04:00" };
  assert.deepEqual(await log("Toast", "early", early), ["breakfast"]);
  // A deleted usual slot is as good as none.
  await d.apply("remove_slot", { id: "breakfast", revision: 1 });
  assert.deepEqual(await log("Usual", "orphan"), ["lunch"]);
});
test("a later retry keeps the first slot and adds nothing", async () => {
  const db = database();
  const meal = { ...toast, id: "retried-toast" };
  const at = (iso) => person(db, zone, new Date(iso));
  await chat(at("2026-07-01T17:55:00Z"), "log_meal", meal);
  const again = await chat(at("2026-07-01T18:30:00Z"), "log_meal", meal);
  assert.equal(again.entries.length, 1);
  assert.deepEqual(slotsOf(again), ["lunch"]);
});
test("only a chat app gets a slot by time", async () => {
  const d = person(database(), zone, new Date("2026-07-01T16:30:00Z"));
  const app = await d.apply("log_meal", { ...toast, id: "from-the-app" });
  assert.deepEqual(slotsOf(app), [null]);
});
test("another person's closer slot is never considered", async () => {
  const db = database();
  const now = new Date("2026-07-01T16:10:00Z"); // 12:10
  const other = person(db, zone, now, "person-two");
  await other.apply("save_slot", {
    name: "Mine",
    time: "12:10",
    remind: false,
  });
  const d = person(db, zone, now);
  const meal = { ...toast, id: "from-a-chat" };
  assert.deepEqual(slotsOf(await chat(d, "log_meal", meal)), ["lunch"]);
});
