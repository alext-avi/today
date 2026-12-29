import { test } from "node:test";
import assert from "node:assert/strict";
import { exportChanges } from "../mobile/health.ts";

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
  const answer = (rows) => {
    state.requests++;
    if (state.offline) throw Error("offline");
    return rows;
  };
  state.sync = () =>
    exportChanges(
      state.saved,
      async (after) =>
        answer(state.data.filter((x) => x.seq > after).slice(0, 100)),
      async (seqs) => answer(state.data.filter((x) => seqs.includes(x.seq))),
      async (row) => {
        state.tried.push(row.seq);
        if (state.refuses(row)) throw Error("unavailable");
        state.written.push(row.seq);
      },
      async (raw) => {
        state.saved = raw;
      },
    );
  state.next = async () => {
    state.requests = 0;
    state.written = [];
    state.tried = [];
    return state.sync();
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
  for (let i = 0; i < 4; i++) {
    assert.equal(await p.next(), 180);
    assert.equal(p.requests, 2);
    assert.equal(p.tried.length, 50);
    p.tried.forEach((seq) => seen.add(seq));
  }
  assert.equal(seen.size, 180);
  p.refuses = () => false;
  assert.equal(await p.next(), 0);
  assert.equal(new Set(p.written).size, 180);
  assert.equal(p.written.length, 180);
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
    p.offline = row.seq === 50;
    return false;
  };
  await assert.rejects(p.next());
  assert.equal(JSON.parse(p.saved).pending.length, 130);
  assert.equal(JSON.parse(p.saved).pending[0], 51);
});

test("a server without retries by number still gets new meals exported", async () => {
  const written = [];
  let saved = '{"through":5,"pending":[2]}';
  await assert.rejects(
    exportChanges(
      saved,
      async (after) => (after === 5 ? [{ seq: 6 }] : []),
      async () => {
        throw Error("Unknown operation");
      },
      async (row) => written.push(row.seq),
      async (raw) => {
        saved = raw;
      },
    ),
  );
  assert.deepEqual(written, [6]);
  assert.deepEqual(JSON.parse(saved), { through: 6, pending: [2] });
});

test("newer deletion supersedes pending Health write", async () => {
  const seen = [];
  const count = await exportChanges(
    '{"through":5,"pending":[2]}',
    async () => [{ seq: 6, deleted: true }],
    async () => [],
    async (row) => seen.push(row),
    async () => {},
  );
  assert.deepEqual(seen, [{ seq: 6, deleted: true }]);
  assert.equal(count, 0);
});
