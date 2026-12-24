import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { diary, localDay } from "../worker/diary.ts";
import { chat } from "../worker/chat.ts";
function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../worker/migrations/0001_today.sql", import.meta.url),
      "utf8",
    ),
  );
  return {
    prepare(q) {
      return {
        bind(...args) {
          const statement = db.prepare(q);
          return {
            all: () => ({ results: statement.all(...args) }),
            run: () => ({ meta: statement.run(...args) }),
            first: (name) => statement.get(...args)?.[name],
          };
        },
      };
    },
    batch: (queries) => queries.map((stmt) => stmt.all()),
  };
}
const zone = "America/New_York",
  now = new Date("2026-03-09T03:59:50Z");
const food = {
  description: "Oatmeal",
  serving: "1 cup",
  calories: 160,
  protein: 5.4,
  estimated: true,
};
const entry = { ...food, id: "example-001" };
test("new day across DST retains goals and isolates meals", async () => {
  const db = database(),
    a = diary(db, zone, now);
  assert.equal(localDay(now, zone), "2026-03-08");
  assert.equal((await a.today()).goals, null);
  await a.apply("set_goals", { calories: 1800, protein: 100 });
  const d = await a.apply("log_meal", entry);
  assert.deepEqual(d.remaining, { calories: 1640, protein: 94.6 });
  const b = diary(db, zone, new Date("2026-03-09T04:00:00Z"));
  assert.deepEqual((await b.today()).remaining, {
    calories: 1800,
    protein: 100,
  });
  await assert.rejects(b.apply("remove_meal", { id: entry.id, revision: 1 }));
  await assert.rejects(
    b.apply("log_meal", { ...entry, eaten: now.toISOString() }),
  );
});
test("retries, stale edits, corrections and HealthKit deletions", async () => {
  const a = diary(database(), zone, now);
  await a.apply("log_meal", entry);
  assert.equal((await a.apply("log_meal", entry)).entries.length, 1);
  await assert.rejects(a.apply("log_meal", { ...entry, protein: 2 }));
  const edit = { ...entry, calories: 200, revision: 1 };
  await a.apply("update_meal", edit);
  await assert.rejects(a.apply("update_meal", edit));
  assert.equal((await a.changes(1))[0].revision, 2);
  await a.apply("remove_meal", { id: entry.id, revision: 2 });
  assert.equal((await a.changes(2))[0].deleted, 1);
  assert.equal((await a.today()).calories, 0);
  await assert.rejects(a.apply("log_meal", entry));
});
test("favorites do not consume until logged and repeated portions appear", async () => {
  const a = diary(database(), zone, now);
  assert.equal(
    (await a.apply("save_meal", { name: "Usual", ...food })).calories,
    0,
  );
  for (const id of ["favorite1", "favorite2"])
    await a.apply("log_saved", { id, name: "usual" });
  const result = await a.today();
  assert.equal(result.protein, 10.8);
  assert.deepEqual(result.frequent, [food]);
  await assert.rejects(a.apply("log_meal", { ...entry, calories: -1 }));
  await assert.rejects(
    a.apply("set_goals", { calories: 1, protein: 2, activity: 50 }),
  );
});
test("fail closed for unconfigured credentials and chat", async () => {
  await assert.rejects(chat({}, {}, {}), /disabled/);
});
