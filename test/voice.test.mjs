import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { Conflict } from "../worker/diary.ts";
import { voice } from "../worker/voice.ts";
const food = {
  description: "Oats",
  serving: "1 bowl",
  calories: 310,
  nutrients: { fiber: 4 },
  estimated: false,
};
const day = "2026-12-26";
async function setup() {
  const db = database(),
    store = person(db, "America/New_York", new Date("2026-12-27T03:00Z"));
  const run = voice(db, store);
  const edit = (cmd) =>
    run(cmd.action === "both" ? "voice_both" : "voice_favorite", {
      day,
      ...cmd,
    });
  const log = (cmd) => run("voice_log", { day, id: "voice-001", ...cmd });
  const menu = () => run("voice_menu", {});
  await edit({ action: "create", name: "Oats", food });
  const favorite = (await menu()).favorites[0];
  return {
    store,
    db,
    edit,
    log,
    menu,
    saved: { name: favorite.name, version: favorite.version },
  };
}
test("voice favorite confirmation is conditional, atomic and never edits past meals", async () => {
  const { store, edit, log, menu, saved } = await setup();
  const slotId = "lunch";
  assert.deepEqual(
    { ...(await menu()).slots.find((s) => s.id === slotId) },
    { id: slotId, name: "Lunch" },
  );
  assert.equal((await store.today()).entries.length, 0);
  for (let i = 0; i < 2; i++) {
    const s = await log({ saved, slotId });
    assert.equal(s.calories, 310);
    assert.equal(s.hasEntries, true);
    assert.ok(!("missingSlots" in s));
    assert.ok(!("entries" in s));
  }
  await edit({ action: "create", name: "Other", food });
  await assert.rejects(
    edit({ action: "replace", saved, name: "other", food }),
    Conflict,
  );
  await edit({
    action: "replace",
    saved,
    name: "Brunch",
    food: { ...food, calories: 510 },
  });
  await assert.rejects(log({ saved, id: "another-1" }), Conflict);
  await assert.rejects(edit({ action: "remove", saved }), Conflict);
  const { name, version } = (await menu()).favorites[0];
  await edit({ action: "remove", saved: { name, version } });
  const result = await store.today();
  assert.equal(result.saved.length, 1);
  assert.equal(result.entries.length, 1);
  assert.deepEqual(result.entries[0].nutrients, { fiber: 4 });
  assert.equal(result.slots.find((s) => s.id === slotId).count, 1);
  assert.equal(result.calories, 310);
});
test("voice rejects stale portions, rollover, extra fields and changed slot", async () => {
  const { store, log, edit, saved } = await setup();
  await store.apply("save_meal", { name: "Oats", ...food, calories: 490 });
  await assert.rejects(log({ saved }), Conflict);
  await assert.rejects(
    edit({ action: "replace", saved, name: "Oats", food }),
    Conflict,
  );
  await assert.rejects(log({ food, day: "2026-12-27" }), Conflict);
  await assert.rejects(log({ food, slotId: "missing" }), Conflict);
  for (const payload of [
    { food, name: "bypass" },
    { food, favorite: "bad" },
    { food, saved },
    { food: { ...food, calories: -5 } },
    { food, action: "both" },
  ])
    await assert.rejects(log(payload));
  assert.equal((await store.today()).entries.length, 0);
});
test("voice never picks a slot that wasn't read aloud", async () => {
  const { store, log, saved } = await setup();
  await store.apply("save_slot", { name: "Now", time: "22:00", remind: false });
  await log({ saved });
  await log({ food, id: "voice-002" });
  // Siri has no way to say when, so a time must not be dropped silently.
  await assert.rejects(
    log({ food, id: "voice-003", eaten: "2026-12-26T10:00:00Z" }),
  );
  const { entries } = await store.today();
  assert.deepEqual(
    entries.map((e) => e.slotId),
    [null, null],
  );
});
test("save and log together is replay safe and all or nothing", async () => {
  const { store, log, edit } = await setup();
  const both = { action: "both", id: "both-100", name: "Oats", food };
  await assert.rejects(edit(both), Conflict);
  assert.equal((await store.today()).entries.length, 0);
  for (let i = 0; i < 2; i++) await edit({ ...both, name: "Cereal" });
  await log({ food });
  await assert.rejects(log({ food: { ...food, calories: 99 } }), Conflict);
  assert.equal((await store.today()).calories, 620);
  assert.equal((await store.today()).saved.length, 2);
});

test("exact replay survives removal but only confirms current attribution", async () => {
  const { store, edit, log, saved, menu } = await setup();
  const input = { saved, slotId: "lunch" };
  assert.equal((await log(input)).confirmedSlotId, "lunch");
  await edit({ action: "remove", saved });
  assert.equal((await log(input)).calories, 310);
  await store.apply("attribute_meal", {
    id: "voice-001",
    revision: 1,
    slotId: null,
  });
  assert.equal((await log(input)).confirmedSlotId, null);
  await assert.rejects(log({ saved }), Conflict);
  await edit({ action: "create", name: saved.name, food });
  const { name, version } = (await menu()).favorites[0];
  await assert.rejects(log({ ...input, saved: { name, version } }), Conflict);
  await store.apply("remove_meal", { id: "voice-001", revision: 2 });
  await assert.rejects(log(input), Conflict);
});
test("identical recreation and legacy replacement invalidate every old confirmation", async () => {
  const { store, menu, edit, log, saved } = await setup();
  await edit({ action: "remove", saved });
  await edit({ action: "create", name: saved.name, food });
  const { version, name } = (await menu()).favorites[0];
  assert.notEqual(version, saved.version);
  await assert.rejects(log({ saved }), Conflict);
  await assert.rejects(edit({ action: "remove", saved }), Conflict);
  await assert.rejects(
    edit({ action: "replace", saved, name: "New", food }),
    Conflict,
  );
  await store.apply("save_meal", { name, ...food });
  await assert.rejects(log({ saved: { name, version } }), Conflict);
});
test("changes between reading a reviewed portion and inserting fail closed", async () => {
  const { db, store, saved, log } = await setup();
  const prepare = db.prepare;
  let raced = false;
  db.prepare = (q) => {
    if (!raced && q.startsWith("INSERT INTO entries")) {
      raced = true;
      prepare(
        "UPDATE regulars SET food=? WHERE user_id='person-one' AND name=?",
      )
        .bind(JSON.stringify({ ...food, calories: 490 }), saved.name)
        .run();
    }
    return prepare(q);
  };
  await assert.rejects(log({ saved }), Conflict);
  assert.ok(raced);
  assert.equal((await store.today()).entries.length, 0);
});

test("migration versions existing favorites and supports two-column writes during rollback", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE saved(name TEXT PRIMARY KEY COLLATE NOCASE,food TEXT NOT NULL); INSERT INTO saved VALUES ('Oats','{}')",
    );
    db.exec(
      readFileSync(
        new URL(
          "../worker/migrations/0009_saved_versions.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const read = () =>
      db.prepare("SELECT version FROM saved_versions WHERE name='Oats'").get()
        ?.version;
    const before = read();
    assert.match(before, /^[a-f0-9]{64}$/);
    db.exec("INSERT OR REPLACE INTO saved SELECT 'oats','{}'");
    assert.match(read(), /^[a-f0-9]{64}$/);
    assert.notEqual(read(), before);
    db.exec("DELETE FROM saved");
    assert.equal(read(), undefined);
  } finally {
    db.close();
  }
});

test("voice keeps identical favorite names and meal IDs independent across people", async () => {
  const { db, saved, log, store } = await setup();
  const second = person(
    db,
    "America/New_York",
    new Date("2026-12-27T03:00Z"),
    "person-two",
  );
  const other = voice(db, second);
  await other("voice_favorite", {
    day,
    action: "create",
    name: saved.name,
    food: { ...food, calories: 700 },
  });
  const { name, version } = (await other("voice_menu", {})).favorites[0];
  const id = "voice-001";
  await log({ saved });
  await assert.rejects(other("voice_log", { day, id, saved }), Conflict);
  await assert.rejects(
    other("voice_favorite", { day, action: "remove", saved }),
    Conflict,
  );
  await other("voice_log", { day, id, saved: { name, version } });
  assert.equal((await second.today()).calories, 700);
  assert.equal((await store.today()).calories, 310);
});

test("Siri totals, logging status and slot confirmation share a snapshot", async () => {
  const { store, log } = await setup();
  const apply = store.apply;
  store.apply = async (...args) => {
    const result = await apply(...args);
    await apply("remove_meal", { id: "voice-001", revision: 1 });
    return result;
  };
  const reply = await log({ food, slotId: "lunch" });
  assert.equal((await store.today()).entries.length, 0);
  assert.equal(reply.confirmedSlotId, "lunch");
  assert.equal(reply.hasEntries, true);
  assert.equal(reply.calories, 310);
  assert.ok(
    !("entries" in reply || "slots" in reply || "missingSlots" in reply),
  );
});

test("Siri reports an empty day if the meal is already gone in the log snapshot", async () => {
  const { store, log } = await setup();
  const apply = store.apply;
  store.apply = async (...args) => {
    await apply(...args);
    await apply("remove_meal", { id: "voice-001", revision: 1 });
    return { ...(await store.today()), logged: [] };
  };
  const reply = await log({ food, slotId: "lunch" });
  assert.equal(reply.calories, 0);
  assert.equal(reply.hasEntries, false);
  assert.equal(reply.confirmedSlotId, null);
});
