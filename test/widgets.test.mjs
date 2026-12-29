import { test } from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { voice } from "../worker/voice.ts";
import {
  refreshWidgets,
  registerWidget,
  watched,
  widgetInput,
  widgetsChanged,
} from "../worker/widgets.ts";
const start = Date.parse("2026-07-06T16:00:00Z");
const zone = "America/New_York";
const phone = "aa".repeat(32);
const meal = (id, calories = 150) => ({
  id,
  description: "Toast",
  calories,
  protein: 4,
  serving: "1 slice",
  estimated: false,
});
const goals = { calories: 2000, protein: 100 };

async function setup() {
  const env = {
    DB: database(),
    APNS_ENVIRONMENT: "sandbox",
    APNS_TEAM_ID: "test",
    APNS_PRIVATE_KEY: "fake",
    APNS_KEY_ID: "stub",
  };
  const t = { now: start, sent: [], status: 200, waited: 0 };
  const deliver = async (_, token) => (t.sent.push(token), t.status);
  const diary = (user = "person-one") =>
    person(env.DB, zone, new Date(t.now), user);
  const signIn = (session, userId = "person-one") => {
    diary(userId);
    env.DB.prepare(
      "INSERT INTO credentials VALUES(?,?,NULL,'session',?,'v1','iPhone',1,0,0,NULL)",
    )
      .bind(session, userId, "hash-" + session)
      .run();
  };
  // What a widget's own refresh does.
  const fetch = async (session, token, userId = "person-one") =>
    registerWidget(
      env,
      { userId, session },
      { token },
      await diary(userId).totals(),
    );
  // `during` runs while the server waits for a burst to end.
  const changed = (userId = "person-one", except, during = async () => {}) =>
    widgetsChanged(env, userId, except, {
      now: () => t.now,
      wait: async (ms) => {
        t.waited++;
        await during();
        t.now += ms;
      },
      deliver,
    });
  const cron = () => refreshWidgets(env, t.now, { deliver });
  const rows = () =>
    env.DB.prepare("SELECT * FROM widget_devices ORDER BY session_id")
      .bind()
      .all().results;
  signIn("one");
  await diary().apply("set_goals", goals);
  await fetch("one", phone);
  return { env, t, diary, signIn, fetch, changed, cron, rows };
}

test("logging, editing, removing and goal changes each refresh the widget", async () => {
  const { t, diary, changed } = await setup();
  const id = crypto.randomUUID();
  const steps = [
    ["log_meal", meal(id)],
    ["update_meal", { ...meal(id, 200), revision: 1 }],
    ["remove_meal", { id, revision: 2 }],
    ["set_goals", { ...goals, calories: 1800 }],
    [
      "set_target",
      { key: "fiber", direction: "min", amount: 30, pinned: true },
    ],
  ];
  for (const [i, [action, input]] of steps.entries()) {
    t.now += 120000;
    await diary().apply(action, input);
    await changed();
    assert.deepEqual(t.sent, Array(i + 1).fill(phone), action);
  }
});
test("changes a widget doesn't show, retries and reads send nothing", async () => {
  const { t, diary, changed, cron } = await setup();
  const first = meal(crypto.randomUUID());
  await diary().apply("log_meal", first);
  await changed();
  assert.equal(t.sent.length, 1);
  const quiet = [
    ["log_meal", first],
    ["save_meal", { ...meal("x"), id: undefined, name: "Toast" }],
    ["set_target", { key: "iron", direction: "min", amount: 8, pinned: false }],
  ];
  for (const [action, input] of quiet) {
    t.now += 120000;
    await diary().apply(action, JSON.parse(JSON.stringify(input)));
    await changed();
    await cron();
    assert.equal(t.sent.length, 1, action);
  }
});
test("a burst sends one push, and the next waits for the cron", async () => {
  const { t, diary, changed, cron } = await setup();
  const log = () => diary().apply("log_meal", meal(crypto.randomUUID()));
  await log();
  await changed("person-one", undefined, async () => {
    for (let i = 0; i < 4; i++) {
      await log();
      await changed();
    }
  });
  assert.equal(t.sent.length, 1);
  assert.equal(t.waited, 1);
  // More food soon after must not use up the widget's daily refreshes.
  t.now += 1000;
  await log();
  await changed();
  await cron();
  assert.equal(t.sent.length, 1);
  assert.equal(t.waited, 1);
  t.now += 60000;
  await cron();
  await cron();
  assert.equal(t.sent.length, 2);
});
test("a change made while totals are read is not lost", async () => {
  const { env, t, diary, changed, cron } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  let late = false;
  await widgetsChanged(env, "person-one", undefined, {
    now: () => t.now,
    wait: async (ms) => (t.now += ms),
    deliver: async (_, token) => {
      t.sent.push(token);
      if (!late) {
        late = true;
        await diary().apply("log_meal", meal(crypto.randomUUID()));
        await changed();
      }
      return 200;
    },
  });
  t.now += 60000;
  await cron();
  assert.equal(t.sent.length, 2);
});
test("a widget that already refreshed itself isn't pushed", async () => {
  const { t, diary, changed, fetch } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed("person-one", undefined, () => fetch("one", phone));
  assert.equal(t.sent.length, 0);
});
test("the phone that made the change is checked later, others are told now", async () => {
  const { t, diary, signIn, fetch, changed, cron } = await setup();
  const other = "bb".repeat(32);
  signIn("two");
  await fetch("two", other);
  const log = () => diary().apply("log_meal", meal(crypto.randomUUID()));
  await log();
  await changed("person-one", "one");
  assert.deepEqual(t.sent, [other]);
  // It normally reloads by itself, and then needs no push.
  await fetch("one", phone);
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [other]);
  // If it never got the reply, it is told after all.
  await fetch("two", null);
  await log();
  await changed("person-one", "one");
  assert.deepEqual(t.sent, [other]);
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [other, phone]);
});
test("a change made elsewhere doesn't wait for the phone's own check", async () => {
  const { t, diary, changed } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed("person-one", "one");
  assert.equal(t.sent.length, 0);
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(t.sent.length, 1);
});
test("an undo after the widget fetched mid-push is still sent", async () => {
  const { env, t, diary, fetch, changed, cron } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  const id = crypto.randomUUID();
  await widgetsChanged(env, "person-one", undefined, {
    now: () => t.now,
    wait: async (ms) => (t.now += ms),
    deliver: async () => {
      await diary().apply("log_meal", meal(id));
      await fetch("one", phone);
      return 200;
    },
  });
  await diary().apply("remove_meal", { id, revision: 1 });
  await changed();
  t.now += 60000;
  await cron();
  assert.equal(t.sent.length, 1);
});
test("every write is noticed with all its arguments, reads and refusals aren't", async () => {
  const { env, diary } = await setup();
  let count = 0;
  const store = watched(diary(), () => count++);
  await store.apply("get_today", {});
  await assert.rejects(store.apply("remove_meal", { id: "x", revision: 1 }));
  await assert.rejects(store.apply("log_meal", {}));
  assert.equal(count, 0);
  await store.welcomeGoals({ calories: 1900 });
  assert.equal(count, 1);
  // Committed, but the result couldn't be read back.
  const broken = watched(
    { ...diary(), apply: async () => Promise.reject(Error("D1")) },
    () => count++,
  );
  await assert.rejects(broken.apply("log_meal", {}));
  assert.equal(count, 2);
  // Siri must not log a favorite that was edited after it was read out.
  const { id: _, ...food } = meal("x");
  await store.apply("save_meal", { ...food, name: "Usual" });
  const siri = voice(env.DB, store);
  const menu = await siri("voice_menu", {});
  const { name, version } = menu.favorites[0];
  await store.apply("save_meal", { ...food, calories: 900, name: "Usual" });
  await assert.rejects(
    siri("voice_log", {
      id: crypto.randomUUID(),
      day: menu.day,
      slotId: null,
      saved: { name, version },
    }),
    { name: "Error" },
  );
  assert.equal((await diary().totals()).calories, 0);
});
test("people never refresh each other's widgets, and a phone changes hands", async () => {
  const { env, t, diary, signIn, fetch, changed, rows } = await setup();
  signIn("two", "person-two");
  await diary("person-two").apply("set_goals", goals);
  await fetch("two", "cc".repeat(32), "person-two");
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.deepEqual(t.sent, [phone]);
  // Person two signs in on person one's phone. The token follows them.
  await fetch("two", phone, "person-two");
  assert.deepEqual(
    rows().map((r) => [r.user_id, r.token]),
    [["person-two", phone]],
  );
  // A new token replaces the old one, and signing out removes it.
  await fetch("two", "dd".repeat(32), "person-two");
  assert.deepEqual(
    rows().map((r) => r.token),
    ["dd".repeat(32)],
  );
  env.DB.prepare("DELETE FROM credentials WHERE id=?").bind("two").run();
  assert.equal(rows().length, 0);
});
test("removing the last widget or a dead token stops pushes", async () => {
  const { t, diary, changed, fetch, rows } = await setup();
  t.status = 410;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(rows().length, 0);
  await fetch("one", phone);
  assert.equal(rows().length, 1);
  await fetch("one", null);
  assert.equal(rows().length, 0);
});
test("a failed push is retried a few times, then waits for the next change", async () => {
  const { t, diary, changed, cron } = await setup();
  t.status = 503;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  for (let i = 0; i < 10; i++) {
    t.now += 60000;
    await cron();
  }
  assert.equal(t.sent.length, 3);
  t.status = 200;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(t.sent.length, 4);
});
test("a rejected change sends nothing, and a new day's first meal does", async () => {
  const { t, diary, changed, cron } = await setup();
  const id = crypto.randomUUID();
  await diary().apply("log_meal", meal(id));
  await changed();
  await assert.rejects(diary().apply("remove_meal", { id, revision: 9 }));
  await changed();
  t.now += 60000;
  await cron();
  assert.equal(t.sent.length, 1);
  // The same calories as yesterday are still a different day.
  t.now += 86400000;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(t.sent.length, 2);
});
test("without Apple keys nothing is stored or sent", async () => {
  const { env, t, fetch, changed, rows, diary } = await setup();
  await fetch("one", null);
  delete env.APNS_PRIVATE_KEY;
  await fetch("one", phone);
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(rows().length, 0);
  assert.equal(t.sent.length, 0);
});
test("the push Apple gets says only to refresh", async () => {
  const { env, diary } = await setup();
  const { privateKey } = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", privateKey);
  env.APNS_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64")}\n-----END PRIVATE KEY-----`;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  const real = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (url, init) => (
    calls.push([url, init]),
    new Response(null)
  );
  try {
    await widgetsChanged(env, "person-one", undefined, {
      wait: async () => {},
    });
    // The clock didn't move, so the cron picks it up.
    await refreshWidgets(env, Date.now() + 10000);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls.length, 1);
  const [url, { headers, body }] = calls[0];
  assert.equal(url, "https://api.sandbox.push.apple.com/3/device/" + phone);
  assert.equal(headers["apns-push-type"], "widgets");
  assert.match(headers["apns-topic"], /\.push-type\.widgets$/);
  assert.equal(body, '{"aps":{"content-changed":true}}');
});
test("only a push token or null can be registered", () => {
  widgetInput.parse({ token: null });
  for (const bad of [
    {},
    { token: "" },
    { token: "../x" },
    { token: phone, a: 1 },
  ])
    assert.ok(!widgetInput.safeParse(bad).success);
});

test("a transient totals failure leaves a durable retry for cron", async () => {
  const { env, t, diary, changed, cron, rows } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (sql.includes("FROM settings"))
      throw new Error("simulated read failure");
    return prepare(sql);
  };
  await changed();
  env.DB.prepare = prepare;
  assert.equal(t.sent.length, 0);
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [phone]);
  assert.equal(rows()[0].due, null);
});

for (const caughtUp of [true, false]) {
  test(`a new change gets fresh retries after exhaustion (widget fetched: ${caughtUp})`, async () => {
    const { t, diary, changed, fetch, cron } = await setup();
    t.status = 503;
    await diary().apply("log_meal", meal(crypto.randomUUID()));
    await changed();
    for (let i = 0; i < 4; i++) {
      t.now += 60000;
      await cron();
    }
    assert.equal(t.sent.length, 3);
    if (caughtUp) await fetch("one", phone);
    await diary().apply("log_meal", meal(crypto.randomUUID()));
    await changed();
    assert.equal(t.sent.length, 4);
    t.status = 200;
    t.now += 60000;
    await cron();
    assert.equal(t.sent.length, 5);
  });
}

test("an old delivery cannot cancel the next change's retry", async () => {
  const { env, t, diary, changed, cron } = await setup();
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await widgetsChanged(env, "person-one", undefined, {
    now: () => t.now,
    wait: async (ms) => {
      t.now += ms;
    },
    deliver: async () => {
      t.now += 65000;
      t.status = 503;
      await diary().apply("log_meal", meal(crypto.randomUUID()));
      await changed();
      return 200;
    },
  });
  t.status = 200;
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [phone, phone]);
});

test("acceptance is not a fetch when edits return to the pushed totals", async () => {
  const { t, diary, changed, cron, rows } = await setup();
  const original = rows()[0].seen;
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  assert.equal(rows()[0].seen, original);
  const id = crypto.randomUUID();
  await diary().apply("log_meal", meal(id));
  await changed();
  await diary().apply("remove_meal", { id, revision: 1 });
  await changed();
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [phone, phone]);
});

test("a fetch and undo during delivery preserve the latest registration", async () => {
  const { env, t, diary, changed, cron, fetch, rows } = await setup();
  const original = rows()[0].seen;
  const id = crypto.randomUUID();
  await diary().apply("log_meal", meal(id));
  await widgetsChanged(env, "person-one", undefined, {
    now: () => t.now,
    wait: async (ms) => {
      t.now += ms;
    },
    deliver: async () => {
      await fetch("one", phone);
      await diary().apply("remove_meal", { id, revision: 1 });
      await fetch("one", phone);
      return 200;
    },
  });
  assert.equal(rows()[0].seen, original);
  await diary().apply("log_meal", meal(crypto.randomUUID()));
  await changed();
  t.now += 60000;
  await cron();
  assert.deepEqual(t.sent, [phone]);
});
