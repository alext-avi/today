// D1 bills rows scanned, which node:sqlite does not report. Measure on local D1.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { diary } from "../worker/diary.ts";
import { diagnostics } from "../worker/diagnostics.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const now = new Date("2026-12-25T17:00:00Z");
let dir, proxy, db, rowsRead;
const count = (result) => {
  assert.equal(typeof result.meta.rows_read, "number");
  rowsRead += result.meta.rows_read;
  return result;
};
const metered = (statement) => ({
  statement,
  bind: (...args) => metered(statement.bind(...args)),
  run: async () => count(await statement.run()),
  all: async () => count(await statement.all()),
});
async function reads(work) {
  rowsRead = 0;
  const result = await work({
    prepare: (q) => metered(db.prepare(q)),
    batch: async (list) =>
      (await db.batch(list.map((s) => s.statement))).map(count),
  });
  return { result, rows: rowsRead };
}
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "today-reads-"));
  execFileSync(
    process.execPath,
    [
      join(root, "node_modules/wrangler/bin/wrangler.js"),
      ..."d1 migrations apply DB --local --persist-to".split(" "),
      dir,
    ],
    { cwd: root, stdio: "pipe", env: { ...process.env, CI: "1" } },
  );
  proxy = await getPlatformProxy({
    configPath: join(root, "wrangler.jsonc"),
    persist: { path: join(dir, "v3") },
  });
  db = proxy.env.DB;
  // One year at six meals a day, drawn from 40 foods, ending today.
  await db.batch([
    db.prepare("INSERT INTO goals VALUES(1,2000,120)"),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<2189)
      INSERT INTO meals(id,day,eaten,description,serving,calories,protein,estimated,original)
      SELECT 'history-'||i, date('2026-12-25','-'||(i/6)||' days'),
        date('2026-12-25','-'||(i/6)||' days')||'T'||(12+i%6)||':00:00.000Z',
        'Food '||(i*7%40), '1 cup', 100+(i*7%40), 5, 1, '{}' FROM n`),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000)
      INSERT INTO diagnostics(request_id,at,source,operation,status,duration)
      SELECT 'seed', unixepoch()*1000, 'app', 'today', 200, 1 FROM n`),
  ]);
});
after(async () => {
  await proxy?.dispose();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
const zone = "America/New_York";
test("a refresh with a year of history reads under 500 rows", async () => {
  const { result, rows } = await reads((d) => diary(d, zone, now).today());
  assert.equal(result.entries.length, 6);
  assert.equal(result.frequent.length, 5);
  assert.ok(rows < 500, "read " + rows);
});
test("a diagnostics insert into a full table reads under 10 rows", async () => {
  const { rows } = await reads((d) =>
    diagnostics(d).record("test", "app", "today", 200, 1),
  );
  assert.ok(rows < 10, "read " + rows);
});
test("the widget reads only today's meals and goals", async () => {
  const { result, rows } = await reads((d) => diary(d, zone, now).totals());
  assert.equal(result.protein, 30);
  assert.equal(result.targets[0].amount, 120);
  // Six meals and one goals row, with room for index lookups but not a second day.
  assert.ok(rows < 12, "read " + rows);
});
