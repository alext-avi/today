import { test } from "node:test";
import assert from "node:assert/strict";
import { exportChanges } from "../mobile/health.ts";

test("Health skips failures, retains failed deletions across restarts and never replays successes", async () => {
  let saved = "1";
  const data = Array.from({ length: 104 }, (_, i) => ({
    seq: i + 1,
    deleted: i === 101,
  }));
  const read = async (after) => data.filter((x) => x.seq > after).slice(0, 100);
  const persist = async (raw) => {
    saved = raw;
  };
  const seen = [];
  assert.equal(
    await exportChanges(
      saved,
      read,
      async (row) => {
        seen.push(row.seq);
        if (row.seq === 3 || row.deleted) throw Error("unavailable");
      },
      persist,
    ),
    2,
  );
  assert.equal(seen.length, 103);
  assert.equal(seen.at(-1), 104);
  assert.deepEqual(JSON.parse(saved), { through: 104, pending: [3, 102] });
  const retry = [];
  await assert.rejects(
    exportChanges(
      saved,
      async (after) => {
        if (after > 2) throw Error("offline");
        return read(after);
      },
      async (row) => {
        retry.push(row.seq);
        if (row.deleted) throw Error("locked");
      },
      persist,
    ),
  );
  assert.deepEqual(retry, [3, 102]);
  assert.deepEqual(JSON.parse(saved).pending, [102]);
  assert.equal(
    await exportChanges(
      saved,
      read,
      async (row) => {
        retry.push(row.seq);
      },
      persist,
    ),
    0,
  );
  assert.deepEqual(retry, [3, 102, 102]);
});

test("newer deletion supersedes pending Health write", async () => {
  const seen = [];
  const count = await exportChanges(
    '{"through":5,"pending":[2]}',
    async () => [{ seq: 4 }, { seq: 6, deleted: true }],
    async (row) => seen.push(row),
    async () => {},
  );
  assert.deepEqual(seen, [{ seq: 6, deleted: true }]);
  assert.equal(count, 0);
});
