// D1 bills rows scanned, which node:sqlite does not report. Measure on local D1.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { refreshWidgets, widgetsChanged } from "../worker/widgets.ts";
import { account } from "../worker/accounts.ts";
import { diary } from "../worker/diary.ts";
import { diagnostics } from "../worker/diagnostics.ts";
import { authenticate, IDLE, mint } from "../worker/credentials.ts";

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
    // Two people with the same history: neither may pay for the other's rows.
    db.prepare(
      "INSERT INTO users(id,apple_sub,zone,created_at) VALUES('one','a','UTC',0),('two','b','UTC',0)",
    ),
    db.prepare("INSERT INTO settings(user_id,calories) VALUES('one',2000)"),
    db.prepare(
      "INSERT INTO nutrient_targets(user_id,key,amount,direction) VALUES('one','protein',120,'min')",
    ),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<2189)
      INSERT INTO entries(user_id,id,day,eaten,description,serving,calories,protein,nutrients,estimated,original)
      SELECT users.id, 'history-'||i, date('2026-12-25','-'||(i/6)||' days'),
        date('2026-12-25','-'||(i/6)||' days')||'T'||(12+i%6)||':00:00.000Z',
        'Food '||(i*7%40), '1 cup', 100+(i*7%40), 5, '{"protein":5}', 1, '{}' FROM n, users`),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000)
      INSERT INTO events(request_id,at,source,operation,status,duration)
      SELECT 'seed', unixepoch()*1000, 'app', 'today', 200, 1 FROM n`),
  ]);
});
after(async () => {
  await proxy?.dispose();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
const zone = "America/New_York";
test("a refresh with a year of history reads under 500 rows", async () => {
  const { result, rows } = await reads((d) =>
    diary(d, "one", zone, now).today(),
  );
  assert.equal(result.entries.length, 6);
  assert.equal(result.frequent.length, 5);
  assert.ok(rows < 500, "read " + rows);
});
test("keeping the day's goals adds little to a change", async () => {
  const store = (d) => diary(d, "one", "UTC", now);
  const refresh = await reads((d) => store(d).today());
  const change = await reads((d) =>
    store(d).apply("set_target", {
      key: "calories",
      amount: 2000,
      unit: "kcal",
      direction: "max",
    }),
  );
  assert.ok(change.rows < refresh.rows + 15, "read " + change.rows);
  const { results } = await db
    .prepare("SELECT calories FROM day_goals WHERE user_id='one'")
    .all();
  assert.deepEqual(results, [{ calories: 2000 }]);
});
test("a diagnostics insert into a full table reads under 15 rows", async () => {
  const { rows } = await reads((d) =>
    diagnostics(d).record("test", "app", "today", 200, 1, "one"),
  );
  assert.ok(rows < 15, "read " + rows);
});
test("the widget reads only today's meals and goals", async () => {
  const { result, rows } = await reads((d) =>
    diary(d, "one", zone, now).totals(true),
  );
  assert.equal(result.protein, 30);
  assert.equal(result.targets[0].amount, 120);
  // Six meals and one goals row, with room for index lookups but not a second day.
  assert.ok(rows < 12, "read " + rows);
});
test("widget reminders scan only this person's slots", async () => {
  const measure = () => reads((d) => diary(d, "one", zone, now).totals(true));
  const base = await measure();
  await db
    .prepare("UPDATE slots SET remind=1,remind_at='00:00' WHERE user_id='one'")
    .run();
  try {
    const { result, rows } = await reads((d) =>
      diary(d, "one", zone, now).totals(true),
    );
    assert.equal(result.missingSlots.length, 4);
    // Each due slot costs an index lookup and a table row. The index cursor can read one boundary row from the next user.
    assert.ok(
      rows <= base.rows + 2 * result.missingSlots.length,
      "read " + rows,
    );
    await db
      .prepare(
        "UPDATE slots SET remind=1,remind_at='00:00' WHERE user_id='two'",
      )
      .run();
    const boundary = (await measure()).rows;
    assert.ok(boundary <= rows + 1);
    await db
      .prepare(
        "INSERT INTO slots(user_id,id,name,time,remind) SELECT 'two','more-'||id,'Extra '||name,time,1 FROM slots WHERE user_id='one'",
      )
      .run();
    assert.equal((await measure()).rows, boundary);
  } finally {
    await db
      .prepare("DELETE FROM slots WHERE user_id='two' AND id LIKE 'more-%'")
      .run();
    await db.prepare("UPDATE slots SET remind=0,remind_at=NULL").run();
  }
});
test("checking widgets after a change does not grow with history", async () => {
  const env = {
    APNS_KEY_ID: "k",
    APNS_TEAM_ID: "t",
    APNS_PRIVATE_KEY: "p",
    APNS_ENVIRONMENT: "sandbox",
  };
  await db.batch(
    ["one", "two"].flatMap((user) => [
      db
        .prepare(
          "INSERT INTO credentials VALUES(?1,?1,NULL,'session',?1,'v1','iPhone',1,0,0,NULL)",
        )
        .bind(user),
      db
        .prepare(
          "INSERT INTO widget_devices(session_id,user_id,token,seen) VALUES(?1,?1,?1,'')",
        )
        .bind(user),
    ]),
  );
  const sent = [];
  const { rows } = await reads((d) =>
    widgetsChanged({ ...env, DB: d }, "one", undefined, {
      now: () => now.getTime(),
      wait: async () => {},
      deliver: async (_, token) => (sent.push(token), 200),
    }),
  );
  // `due` is five seconds ahead of the frozen clock, so nothing was sent yet.
  assert.deepEqual(sent, []);
  const flush = await reads((d) =>
    refreshWidgets({ ...env, DB: d }, now.getTime() + 5000, {
      deliver: async (_, token) => (sent.push(token), 200),
    }),
  );
  assert.deepEqual(sent, ["one"]);
  assert.ok(rows + flush.rows < 40, "read " + (rows + flush.rows));
  // The cron runs this every minute, usually with nothing to do.
  const idle = await reads((d) =>
    refreshWidgets({ ...env, DB: d }, now.getTime() + 9000),
  );
  assert.ok(idle.rows < 5, "read " + idle.rows);
});
test("a caught-up Health sync does not reread old meals", async () => {
  const last = (
    await db
      .prepare("SELECT max(seq) AS n FROM entry_changes WHERE user_id='one'")
      .all()
  ).results[0].n;
  const caughtUp = await reads((d) => diary(d, "one", zone, now).changes(last));
  assert.equal(caughtUp.result.length, 0);
  assert.ok(caughtUp.rows < 10, "read " + caughtUp.rows);
  const behind = await reads((d) =>
    diary(d, "one", zone, now).changes(last - 5),
  );
  assert.equal(behind.result.length > 0, true);
  assert.ok(behind.rows < 50, "read " + behind.rows);
});
test("a page of the Health feed does not read the ones after it", async () => {
  const first = (
    await db
      .prepare("SELECT min(seq) AS n FROM entry_changes WHERE user_id='one'")
      .all()
  ).results[0].n;
  const page = await reads((d) =>
    diary(d, "one", zone, now).changes(first - 1),
  );
  assert.equal(page.result.length, 100);
  assert.ok(page.rows < 600, "read " + page.rows);
});
test("edits don't make a page of the Health feed cost more", async () => {
  const page = () =>
    reads((d) => diary(d, "one", zone, now).changes(first - 1));
  const { first } = (
    await db
      .prepare(
        "SELECT min(seq) AS first FROM entry_changes WHERE user_id='one'",
      )
      .all()
  ).results[0];
  const before = await page();
  // A few recent meals, corrected over and over.
  const edit = db.prepare(
    "UPDATE entries SET calories=calories+1 WHERE user_id='one' AND id IN (SELECT id FROM entries WHERE user_id='one' ORDER BY day DESC LIMIT 5)",
  );
  for (let i = 0; i < 20; i++) await db.batch(Array(20).fill(edit));
  const after = await page();
  assert.equal(after.result.length, 100);
  assert.ok(after.rows <= before.rows, `read ${before.rows}, ${after.rows}`);
  const { changes, entries } = (
    await db
      .prepare(
        "SELECT (SELECT count(*) FROM entry_changes) AS changes,(SELECT count(*) FROM entries) AS entries",
      )
      .all()
  ).results[0];
  assert.equal(changes, entries);
});
test("hourly event cleanup reads nothing when nothing expired", async () => {
  const { rows } = await reads((d) => diagnostics(d).prune(Date.now()));
  assert.ok(rows < 5, "read " + rows);
});
test("a search for an unknown reference is bounded", async () => {
  await db.prepare("UPDATE events SET user_id='one'").run();
  const { result, rows } = await reads((d) =>
    diagnostics(d).recent("one", "deadbeef"),
  );
  assert.equal(result.length, 0);
  assert.ok(rows < 5000, "read " + rows);
});

test("matching a client receipt uses the request index even with a full event history", async () => {
  const requestId = crypto.randomUUID();
  await diagnostics(db).record(requestId, "widget", "register", 200, 25, "one");
  const { rows } = await reads((d) =>
    diagnostics(d).receive("one", {
      events: [
        {
          source: "widget",
          requestId,
          result: "timeline",
          at: Date.now(),
          ms: 412,
        },
      ],
    }),
  );
  assert.equal(
    await db
      .prepare("SELECT client_ms FROM events WHERE request_id=?")
      .bind(requestId)
      .first("client_ms"),
    412,
  );
  assert.ok(rows < 10, "read " + rows);
});
test("checking a phone's key reads one row for its session", async () => {
  const env = { DB: db, HASH_KEY: "h".repeat(40) };
  const at = now.getTime(),
    old = at - IDLE - 1000;
  const session = mint(
    env,
    "one",
    "session",
    { name: "iPhone", write: true },
    at,
  );
  const siri = () =>
    mint(
      env,
      "one",
      "log",
      { name: "Siri", write: true, parent: session.id },
      old,
    );
  const keys = Array.from({ length: 50 }, siri);
  await db.batch([session, ...keys].map((c) => c.statement));
  const { result, rows } = await reads((d) =>
    authenticate({ ...env, DB: d }, keys[0].token, at),
  );
  assert.equal(result.kind, "log");
  // The key, its person and its session, then the key again to record the use.
  assert.ok(rows <= 5, "read " + rows);
});
test("changing the time zone does not reread old meals", async () => {
  // 19:00 in New York is already the next day in London.
  const evening = new Date("2026-12-26T00:00:00Z");
  await db
    .prepare("UPDATE users SET zone='America/New_York' WHERE id='two'")
    .run();
  await diary(db, "two", zone, evening).apply("log_meal", {
    id: "evening-two",
    description: "Soup",
    calories: 200,
    protein: 5,
    serving: "1 bowl",
    estimated: false,
  });
  const { rows } = await reads((d) =>
    account({ DB: d }, { userId: "two", zone }).update(
      { zone: "Europe/London" },
      evening,
    ),
  );
  assert.ok(rows < 50, `read ${rows} rows`);
});
