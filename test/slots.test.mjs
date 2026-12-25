import { test } from "node:test";
import assert from "node:assert/strict";
import { database } from "./database.mjs";
import { diary } from "../worker/diary.ts";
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
  const at = (iso) => diary(db, zone, new Date(iso));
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
  const a = diary(database(), zone);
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
