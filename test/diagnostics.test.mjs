import test from "node:test";
import assert from "node:assert/strict";
import { database } from "./database.mjs";
import { begin, diagnostics } from "../worker/diagnostics.ts";
test("labels are bounded and request details never enter diagnostics", async () => {
  const t = begin(
    new Request("https://test.invalid/mcp?token=secret", {
      headers: { "User-Agent": "ChatGPT secret", "X-Today-Source": "secret" },
    }),
  );
  assert.equal(t.source, "chatgpt");
  assert.ok(!JSON.stringify(t).includes("secret"));
  const d = diagnostics(database());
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
    await assert.rejects(d.receive({ events: [event] }));
  await d.receive({ events: [{ ...sample, at: 1 }] });
  assert.deepEqual(await d.recent(), []);
  await d.receive({ events: [sample] });
  assert.equal((await d.recent())[0].operation, "sync");
});
test("diagnostics prunes older rows and limits the recent view", async () => {
  const db = database(),
    d = diagnostics(db);
  for (let i = 0; i < 1010; i++)
    await d.record(crypto.randomUUID(), "app", "today", 200, 1);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM diagnostics").bind().first("n"),
    1000,
  );
  assert.equal((await d.recent()).length, 100);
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
      "INSERT INTO diagnostics(request_id,at,source,operation,status,duration) VALUES(?,?,'app','today',200,1)",
    )
      .bind(id, at)
      .run();
  await d.prune(now);
  assert.deepEqual(
    db
      .prepare("SELECT request_id AS id FROM diagnostics ORDER BY seq")
      .bind()
      .all()
      .results.map((r) => r.id),
    ["edge", "new"],
  );
});
