import {
  ResponseError,
  uploadOutcomes,
  queueReport,
} from "../mobile/outcomes.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { begin, diagnostics } from "../worker/diagnostics.ts";
test("labels are bounded and request details never enter diagnostics", async () => {
  const t = begin(
    new Request("https://test.invalid/mcp?token=secret", {
      headers: { "User-Agent": "ChatGPT secret", "X-Today-Source": "secret" },
    }),
  );
  assert.equal(t.source, "chatgpt");
  assert.ok(!JSON.stringify(t).includes("secret"));
  const db = database();
  person(db, "UTC");
  const d = diagnostics(db);
  const sample = {
    source: "watch",
    operation: "sync",
    at: Date.now(),
    status: 503,
  };
  for (const event of [
    { ...sample, food: "secret" },
    { ...sample, source: "secret" },
    { ...sample, operation: "secret" },
    { ...sample, status: 123 },
  ])
    await assert.rejects(d.receive("person-one", { events: [event] }));
  await d.receive("person-one", { events: [{ ...sample, at: 1 }] });
  assert.deepEqual(await d.recent("person-one"), []);
  assert.equal(
    begin(new Request("https://test.invalid/v1/activity")).operation,
    "activity",
  );
  assert.equal(
    begin(
      new Request("https://test.invalid/v1/activity", {
        headers: { "X-Today-Source": "health" },
      }),
    ).source,
    "health",
  );
  await d.receive("person-one", { events: [sample] });
  assert.equal((await d.recent("person-one"))[0].operation, "sync");
});
test("diagnostics prunes older rows and limits the recent view", async () => {
  const db = database(),
    d = diagnostics(db);
  person(db, "UTC");
  db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES('events',19000)")
    .bind()
    .run();
  db.prepare(
    "INSERT INTO events(seq,request_id,at,source,operation,status,duration) VALUES(5,'old',?,'app','today',200,1)",
  )
    .bind(Date.now())
    .run();
  for (let i = 0; i < 1010; i++)
    await d.record(crypto.randomUUID(), "app", "today", 200, 1, "person-one");
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM events").bind().first("n"),
    1010,
  );
  assert.equal((await d.recent("person-one")).length, 100);
});

test("scheduled cleanup removes only events older than seven days", async () => {
  const db = database(),
    d = diagnostics(db),
    now = Date.now(),
    week = 604800000;
  for (const [id, at] of [
    ["old", now - week - 1],
    ["edge", now - week],
    ["new", now],
  ])
    db.prepare(
      "INSERT INTO events(request_id,at,source,operation,status,duration) VALUES(?,?,'app','today',200,1)",
    )
      .bind(id, at)
      .run();
  await d.prune(now);
  assert.deepEqual(
    db
      .prepare("SELECT request_id AS id FROM events ORDER BY seq")
      .bind()
      .all()
      .results.map((r) => r.id),
    ["edge", "new"],
  );
});

test("people see their own events, and only the operator sees unidentified ones", async () => {
  const db = database(),
    d = diagnostics(db);
  person(db, "UTC");
  person(db, "UTC", undefined, "person-two");
  await d.record("aaaaaaaa", "app", "today", 200, 1, "person-one");
  await d.record("bbbbbbbb", "app", "today", 409, 1, "person-two");
  await d.record("cccccccc", "api", "today", 401, 1, null);
  const ids = async (...args) =>
    (await d.recent(...args)).map((e) => e.id[0]).join("");
  assert.equal(await ids("person-one"), "a");
  assert.equal(await ids("person-one", "bbbbbbbb"), "");
  assert.equal(await ids("person-two", "", true), "b");
  assert.equal(await ids(null), "cba");
  assert.ok(!JSON.stringify(await d.recent(null)).includes("person"));
});
test("an older Worker can accept mixed Siri diagnostics after rollback", async () => {
  const events = ["meal", "favorite", "budget"].map((operation) => ({
    source: "siri",
    operation,
    status: 200,
    at: 1,
  }));
  const sent = [];
  await uploadOutcomes(events, async (batch) => {
    sent.push(batch.map((e) => e.operation));
    if (sent.length === 1) throw new ResponseError(400, "unsupported");
  });
  assert.deepEqual(sent, [
    ["meal", "favorite", "budget"],
    ["network", "network", "budget"],
  ]);
  let calls = 0;
  await assert.rejects(
    uploadOutcomes(events, async () => {
      calls++;
      throw new ResponseError(503, "offline");
    }),
  );
  assert.equal(calls, 1);
});

test("client receipts annotate only the matching user, source and request once", async () => {
  const db = database(),
    d = diagnostics(db),
    now = Date.now(),
    id = crypto.randomUUID();
  person(db, "UTC");
  person(db, "UTC", undefined, "person-two");
  await d.record(id, "widget", "register", 200, 70, "person-one");
  const receipt = {
    requestId: id,
    source: "widget",
    result: "cached",
    ms: 235,
    at: now,
  };
  const receive = (event, user = "person-one") =>
    d.receive(user, { events: [event] });
  for (const bad of [
    { ms: -1 },
    { ms: 120001 },
    { result: "food" },
    { requestId: "text" },
    { token: "private" },
    { result: "decoded" },
  ])
    await assert.rejects(receive({ ...receipt, ...bad }));
  await receive(receipt, "person-two");
  await receive({ ...receipt, source: "app", result: "decoded" });
  await receive({ ...receipt, at: now - 604800001 });
  assert.equal((await d.recent("person-one"))[0].clientResult, null);
  await receive(receipt);
  await receive({ ...receipt, result: "timeline" });
  const rows = await d.recent("person-one", id.slice(0, 8), true);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].clientResult, "cached");
  assert.equal(rows[0].clientMs, 235);
  assert.equal(rows[0].duration, 70);
  assert.equal(rows[0].clientAt, now);
  assert.deepEqual(await d.recent("person-two"), []);
});

test("legacy workers can still receive offline outcomes mixed with receipts", async () => {
  const legacy = { source: "watch", operation: "sync", status: 200, at: 1 };
  const sent = [];
  await uploadOutcomes(
    [
      legacy,
      {
        source: "app",
        requestId: crypto.randomUUID(),
        at: 1,
        ms: 2,
        result: "decoded",
      },
    ],
    async (batch) => {
      sent.push(batch);
      if (sent.length === 1) throw new ResponseError(400, "unsupported");
    },
  );
  assert.deepEqual(sent[1], [legacy]);
});

test("only recent requests accept reports and non-widget operations stay unchanged", async () => {
  const db = database(),
    d = diagnostics(db);
  person(db, "UTC");
  const now = Date.now();
  const id = crypto.randomUUID();
  await d.record(id, "widget", "register", 200, 15, "person-one");
  db.prepare("UPDATE events SET at=? WHERE request_id=?")
    .bind(now - 604800001, id)
    .run();
  const report = {
    source: "widget",
    requestId: id,
    result: "timeline",
    ms: 120,
    at: now,
  };
  await d.receive("person-one", { events: [report] });
  assert.equal(
    db
      .prepare("SELECT client_at FROM events WHERE request_id=?")
      .bind(id)
      .first("client_at"),
    null,
  );
  const other = crypto.randomUUID();
  await d.record(other, "widget", "apns", 200, 11, "person-one");
  await d.receive("person-one", { events: [{ ...report, requestId: other }] });
  assert.equal((await d.recent("person-one"))[0].clientResult, null);
});
test("issues distinguish a replaced snapshot from missing or failed responses", async () => {
  const db = database(),
    d = diagnostics(db);
  person(db, "UTC");
  for (const result of [
    "superseded",
    "unavailable",
    "http_error",
    "decode_error",
    "timeout",
  ]) {
    const source = ["superseded", "unavailable"].includes(result)
      ? "widget"
      : "app";
    const requestId = crypto.randomUUID();
    await d.record(
      requestId,
      source,
      source === "widget" ? "register" : "today",
      200,
      5,
      "person-one",
    );
    await d.receive("person-one", {
      events: [{ requestId, source, result, at: Date.now(), ms: 30 }],
    });
  }
  assert.deepEqual(
    (await d.recent("person-one", "", true)).map((r) => r.clientResult),
    ["timeout", "decode_error", "http_error", "unavailable"],
  );
});
test("app reports stay bounded when disconnected", () => {
  const pending = new Map();
  pending.set("health", {
    source: "health",
    operation: "export",
    status: 503,
    at: 0,
  });
  for (let i = 0; i < 80; i++)
    queueReport(pending, String(i), {
      source: "app",
      requestId: String(i),
      result: "decoded",
      at: i,
      ms: 1,
    });
  assert.equal(pending.get("health").status, 503);
  pending.delete("health");
  assert.equal(pending.size, 64);
  assert.equal(pending.keys().next().value, "16");
});
test("repeated successful Health pages skip receipts but HTTP failures can be paired", async () => {
  const db = database(),
    d = diagnostics(db);
  person(db, "UTC");
  for (const status of [200, 503]) {
    const requestId = crypto.randomUUID();
    await d.record(requestId, "app", "changes", status, 10, "person-one");
    const result = status === 200 ? "decoded" : "http_error";
    await d.receive("person-one", {
      events: [{ source: "app", requestId, result, ms: 80, at: Date.now() }],
    });
    const latest = (await d.recent("person-one"))[0];
    assert.equal(latest.duration, 10);
    assert.equal(latest.clientResult, status === 200 ? null : result);
  }
});
test("a mixed batch retries only missing app and widget receipts once", async () => {
  const db = database();
  person(db, "UTC");
  const d = diagnostics(db);
  const at = Date.now();
  const app = {
    source: "app",
    requestId: crypto.randomUUID(),
    result: "decoded",
    at,
    ms: 19,
  };
  const widget = {
    source: "widget",
    requestId: crypto.randomUUID(),
    result: "timeline",
    at,
    ms: 32,
  };
  const existing = { ...app, requestId: crypto.randomUUID() };
  await d.record(existing.requestId, "app", "today", 200, 4, "person-one");
  const jobs = [];
  await d.receive(
    "person-one",
    {
      events: [
        app,
        widget,
        existing,
        { source: "watch", operation: "sync", status: 503, at },
      ],
    },
    { waitUntil: (job) => jobs.push(job) },
  );
  assert.equal(jobs.length, 1);
  await d.record(app.requestId, "app", "today", 200, 5, "person-one");
  await d.record(widget.requestId, "widget", "widget", 200, 7, "person-one");
  await Promise.all(jobs);
  const rows = await d.recent("person-one");
  assert.equal(rows.length, 4);
  for (const event of [app, widget, existing])
    assert.equal(
      rows.find((row) => row.id === event.requestId).clientMs,
      event.ms,
    );
});
