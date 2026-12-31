import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { exportChanges, exportsInTurn } from "../mobile/health.ts";

// A server with `count` changes, and a phone whose Health refuses some of them.
function phone(count, refuses, saved = "0") {
  const state = {
    saved,
    refuses,
    data: Array.from({ length: count }, (_, i) => ({ seq: i + 1 })),
    requests: 0,
    written: [],
    tried: [],
    offline: false,
  };
  // One refresh.
  state.next = async (brief = false, still = () => {}) => {
    state.requests = 0;
    state.written = [];
    state.tried = [];
    return exportChanges(
      state.saved,
      async (after) => {
        state.requests++;
        if (state.offline) throw Error("offline");
        return state.data.filter((x) => x.seq > after).slice(0, 100);
      },
      async (row) => {
        state.tried.push(row.seq);
        if (state.refuses(row)) throw Error("unavailable");
        state.written.push(row.seq);
      },
      async (raw) => {
        state.saved = raw;
      },
      still,
      brief,
    );
  };
  return state;
}

test("Health skips failures, retains them across restarts and never replays successes", async () => {
  const p = phone(104, (row) => [3, 102].includes(row.seq), "1");
  assert.equal(await p.next(), 2);
  assert.equal(p.tried.length, 103);
  assert.equal(p.tried.at(-1), 104);
  assert.deepEqual(JSON.parse(p.saved), { through: 104, pending: [3, 102] });
  p.refuses = (row) => row.seq === 102;
  assert.equal(await p.next(), 1);
  assert.deepEqual(p.tried, [3, 102]);
  assert.deepEqual(JSON.parse(p.saved).pending, [102]);
  p.refuses = () => false;
  assert.equal(await p.next(), 0);
  assert.deepEqual(p.tried, [102]);
});

test("one old refusal costs two requests, however long the history is", async () => {
  for (const meals of [200, 2190]) {
    const p = phone(meals, (row) => row.seq === 1);
    await p.next();
    assert.equal(await p.next(), 1);
    assert.equal(p.requests, 2);
    assert.deepEqual(p.tried, [1]);
    // A new meal still goes out.
    p.data.push({ seq: meals + 1 });
    assert.equal(await p.next(), 1);
    assert.equal(p.requests, 2);
    assert.deepEqual(p.written, [meals + 1]);
  }
});

test("many refusals take turns, and all go through once access is back", async () => {
  const p = phone(180, () => true);
  assert.equal(await p.next(), 180);
  const seen = new Set();
  for (const turn of [100, 80]) {
    assert.equal(await p.next(), 180);
    assert.equal(p.requests, 2);
    assert.equal(p.tried.length, turn);
    p.tried.forEach((seq) => seen.add(seq));
  }
  assert.equal(seen.size, 180);
  p.refuses = () => false;
  assert.equal(await p.next(), 0);
  assert.equal(new Set(p.written).size, 180);
  assert.equal(p.written.length, 180);
  assert.equal(JSON.parse(p.saved).through, 180);
});

test("a few lasting refusals don't hold up the rest", async () => {
  const p = phone(1000, () => true);
  await p.next();
  p.refuses = (row) => row.seq % 50 === 0;
  assert.equal(await p.next(), 20);
  // Only the refused ones are left, so a refresh stops after one page again.
  assert.equal(await p.next(), 20);
  assert.equal(p.requests, 2);
});

test("a replaced change doesn't add a request when the rest are still refused", async () => {
  const p = phone(300, (row) => [5, 6, 250].includes(row.seq));
  await p.next();
  // The meal behind change 5 was edited, and its new version went through.
  p.data = p.data.filter((row) => row.seq !== 5);
  assert.equal(await p.next(), 2);
  assert.deepEqual(p.tried, [6]);
  assert.equal(p.requests, 2);
});

test("a page with only replaced changes doesn't hold up the ones behind it", async () => {
  const p = phone(300, (row) => [5, 250].includes(row.seq));
  await p.next();
  p.data = p.data.filter((row) => row.seq !== 5);
  p.refuses = () => false;
  assert.equal(await p.next(), 0);
  assert.deepEqual(p.written, [250]);
});

test("a page that isn't what the phone asked for loses nothing", async () => {
  const page = (count) => Array.from({ length: count }, (_, i) => i + 1);
  const saved = JSON.stringify({ through: 300, pending: [250] });
  for (const [fresh, retry] of [
    [[301, 301], []],
    [[300], []],
    [[], page(1)],
    [[], page(100)],
  ]) {
    let kept = saved;
    await assert.rejects(
      exportChanges(
        saved,
        async (after) =>
          (after === 300 ? fresh : retry).map((seq) => ({ seq })),
        async () => {},
        async (json) => {
          kept = json;
        },
        () => {},
      ),
      /Invalid change order/,
    );
    assert.equal(kept, saved);
  }
});

test("the migration keeps each person's newest change of each meal", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE entry_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, entry TEXT NOT NULL)",
  );
  const add = db.prepare(
    "INSERT INTO entry_changes(user_id,entry) VALUES(?,?)",
  );
  const seqs = () =>
    db
      .prepare("SELECT seq FROM entry_changes ORDER BY seq")
      .all()
      .map((row) => row.seq);
  for (const person of ["one", "one", "two", "two"]) add.run(person, "lunch");
  add.run("one", "dinner");
  const file = "../worker/migrations/0016_latest_changes.sql";
  db.exec(readFileSync(new URL(file, import.meta.url), "utf8"));
  assert.deepEqual(seqs(), [2, 4, 5]);
  add.run("one", "lunch");
  assert.deepEqual(seqs(), [4, 5, 6]);
});

test("a failed request loses nothing", async () => {
  const p = phone(180, () => true);
  await p.next();
  const before = p.saved;
  p.offline = true;
  await assert.rejects(p.next());
  assert.equal(p.saved, before);
  // The server fails between two groups of retries.
  p.offline = false;
  p.refuses = (row) => {
    p.offline = row.seq === 100;
    return false;
  };
  await assert.rejects(p.next());
  assert.equal(JSON.parse(p.saved).pending.length, 80);
  assert.equal(JSON.parse(p.saved).pending[0], 101);
  // New meals went out before a retry failed.
  p.data.push({ seq: 181 });
  p.offline = false;
  p.refuses = (row) => {
    p.offline = row.seq === 181;
    return false;
  };
  await assert.rejects(p.next());
  assert.deepEqual(p.written, [181]);
  assert.equal(JSON.parse(p.saved).through, 181);
  assert.equal(JSON.parse(p.saved).pending.length, 80);
});

test("an edit or deletion replaces a waiting change", async () => {
  const p = phone(180, (row) => [2, 60].includes(row.seq));
  await p.next();
  // Meal 2 is deleted. The feed has only its newest change.
  p.data.splice(1, 1);
  p.data.push({ seq: 181, deleted: true });
  // A refused deletion waits like any other change.
  p.refuses = (row) => row.deleted;
  assert.equal(await p.next(), 1);
  assert.deepEqual(JSON.parse(p.saved), { through: 181, pending: [181] });
  p.refuses = () => false;
  assert.equal(await p.next(), 0);
  assert.deepEqual(p.written, [181]);
});

test("a run in the background takes one page, and the next one goes on from there", async () => {
  const p = phone(250, (row) => row.seq === 5);
  assert.equal(await p.next(true), 1);
  assert.equal(p.requests, 1);
  assert.deepEqual(JSON.parse(p.saved), { through: 100, pending: [5] });
  p.refuses = () => false;
  assert.equal(await p.next(true), 0);
  assert.equal(p.requests, 2);
  assert.deepEqual(JSON.parse(p.saved), { through: 200, pending: [] });
  assert.equal(p.written.length, 101);
});

test("two runs at once take turns, so none skips or repeats a meal", async () => {
  const p = phone(3, () => false);
  const written = [];
  const { run: turn } = exportsInTurn();
  const run = () =>
    turn(async () => {
      await p.next();
      written.push(...p.written);
    });
  const first = run();
  p.data.push({ seq: 4 });
  await Promise.all([first, run()]);
  assert.deepEqual(written, [1, 2, 3, 4]);
  // A failed run doesn't hold up the next.
  await assert.rejects(turn(async () => Promise.reject(Error("offline"))));
  p.data.push({ seq: 5 });
  await run();
  assert.deepEqual(written, [1, 2, 3, 4, 5]);
});

test("a run in the background retries one page of refused meals", async () => {
  const p = phone(180, () => true);
  await p.next();
  p.refuses = () => false;
  assert.equal(await p.next(true), 80);
  assert.equal(p.requests, 2);
});

test("a run that is stopped, by signing out or turning export off, writes and saves nothing more", async () => {
  // The last meal of a page is the one that only the save itself can catch.
  for (const last of [2, 3]) {
    const p = phone(3, () => false);
    const exports = exportsInTurn();
    const still = exports.guard();
    p.refuses = (row) => {
      if (row.seq === last) exports.stop();
      return false;
    };
    await assert.rejects(p.next(false, still), /Export stopped/);
    assert.equal(p.written.at(-1), last);
    assert.equal(p.saved, "0");
    // One that began before and is still waiting asks for nothing.
    await assert.rejects(p.next(false, still), /Export stopped/);
    assert.equal(p.requests, 0);
    p.refuses = () => false;
    await p.next(false, exports.guard());
    assert.deepEqual(p.written, [1, 2, 3]);
  }
});
