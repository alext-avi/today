import { test } from "node:test";
import assert from "node:assert/strict";
import { database, person } from "./database.mjs";
import { account } from "../worker/accounts.ts";
import { dispatch, register, reminderPayload } from "../worker/push.ts";
const destination = {
  installation: crypto.randomUUID(),
  token: "aa".repeat(32),
};
const slot = {
  id: "lunch",
  name: "Lunch",
  time: "12:00",
  remindAt: "12:45",
  remind: true,
  revision: 1,
};
const at = (clock) => new Date("2026-07-06T" + clock + ":00-04:00");
const meal = {
  description: "Toast",
  calories: 150,
  protein: 4,
  serving: "1 slice",
  estimated: false,
};
// Registers a signed-in phone for one person.
function session(env, userId = "person-one") {
  const id = "session-" + userId;
  env.DB.prepare(
    "INSERT OR IGNORE INTO credentials VALUES(?,?,NULL,'session',?,'v1','iPhone',1,0,0,NULL)",
  )
    .bind(id, userId, "hash-" + userId)
    .run();
  return { id, userId };
}
async function setup() {
  const env = {
    DB: database(),
    APNS_ENVIRONMENT: "sandbox",
    APNS_TEAM_ID: "test",
    APNS_PRIVATE_KEY: "fake",
    APNS_KEY_ID: "stub",
  };
  const d = person(env.DB, "America/New_York", at("12:45"));
  await d.apply("save_slot", slot);
  await register(env, session(env), destination);
  return { env, d };
}
test("push checks the actual slot once at the configured local time", async () => {
  const { env, d } = await setup();
  const received = [];
  const send = async (_, item) => {
    received.push(item);
    return 200;
  };
  await d.apply("log_meal", { ...meal, id: "unassigned" });
  await dispatch(env, at("12:44"), send);
  assert.equal(received.length, 0);
  await Promise.all([
    dispatch(env, at("12:45"), send),
    dispatch(env, at("12:45"), send),
  ]);
  await register(env, session(env), destination);
  await dispatch(env, at("12:46"), send);
  assert.equal(received.length, 1);
  assert.equal(received[0].name, "Lunch");
  assert.equal(received[0].day, "2026-07-06");
});
test("an attributed entry suppresses delivery, including concurrent clients and opt out", async () => {
  const { env, d } = await setup();
  let sent = 0;
  const send = async () => {
    sent++;
    return 200;
  };
  for (const id of ["sandwich", "smoothie"])
    await d.apply("log_meal", { ...meal, id, slotId: "lunch" });
  await d.apply("remove_meal", { id: "sandwich", revision: 1 });
  await dispatch(env, at("12:45"), send);
  assert.equal(sent, 0);
  await d.apply("attribute_meal", {
    id: "smoothie",
    revision: 1,
    slotId: null,
  });
  await register(env, session(env), {
    ...destination,
    token: null,
  });
  await dispatch(env, at("12:46"), send);
  assert.equal(sent, 0);
});
test("only retry transient failures, prune expired tokens, avoid late alerts", async () => {
  const { env } = await setup();
  let sent = 0;
  const send = async () => (++sent === 1 ? 503 : 410);
  await dispatch(env, at("12:50"), send);
  assert.equal(sent, 0);
  await dispatch(env, at("12:45"), send);
  await dispatch(env, at("12:46"), send);
  assert.equal(sent, 2);
  assert.equal(
    env.DB.prepare("SELECT count(*) AS n FROM devices").bind().first("n"),
    0,
  );
  assert.equal(
    await register(
      { ...env, APNS_PRIVATE_KEY: undefined },
      session(env),
      destination,
    ),
    false,
  );
});
test("each person is reminded in their own time zone, on their own phone", async () => {
  const { env } = await setup();
  const london = person(env.DB, "Europe/London", at("06:00"), "person-two");
  await london.apply("save_slot", { ...slot, name: "Midday" });
  await register(env, session(env, "person-two"), {
    installation: crypto.randomUUID(),
    token: "bb".repeat(32),
  });
  const received = [];
  const send = async (_, item) => (received.push(item), 200);
  // 07:45 in New York is 12:45 in London.
  await dispatch(env, at("07:45"), send);
  assert.deepEqual(
    received.map((r) => [r.name, r.token.slice(0, 2)]),
    [["Midday", "bb"]],
  );
  await dispatch(env, at("12:45"), send);
  assert.deepEqual(
    received.slice(1).map((r) => [r.name, r.token.slice(0, 2)]),
    [["Lunch", "aa"]],
  );
});
test("a phone that changes accounts, or signs out, stops the earlier alerts", async () => {
  const { env, d } = await setup();
  const other = person(env.DB, "America/New_York", at("12:00"), "person-two");
  await other.apply("save_slot", { ...slot, name: "Theirs" });
  // One person can't opt out another's phone.
  await register(env, session(env, "person-two"), {
    ...destination,
    token: null,
  });
  await register(env, session(env, "person-two"), destination);
  const received = [];
  const send = async (_, item) => (received.push(item.name), 200);
  await dispatch(env, at("12:45"), send);
  assert.deepEqual(received, ["Theirs"]);
  env.DB.prepare("DELETE FROM credentials WHERE user_id='person-two'")
    .bind()
    .run();
  await dispatch(env, at("12:46"), send);
  assert.equal(received.length, 1);
  assert.ok(d);
});
test("a day repeated by traveling west has its reminders again", async () => {
  const { env } = await setup();
  const who = { userId: "person-one" };
  let sent = 0;
  const deliver = async () => (sent++, 200);
  await account(env, { ...who, zone: "America/New_York" }).update(
    { zone: "Asia/Tokyo" },
    at("08:00"),
  );
  // 12:45 the next day in Tokyo.
  await dispatch(env, at("23:45"), deliver);
  assert.equal(sent, 1);
  await account(env, { ...who, zone: "Asia/Tokyo" }).update(
    { zone: "America/New_York" },
    at("23:50"),
  );
  const next = new Date(at("12:45").getTime() + 86400000);
  await dispatch(env, next, deliver);
  assert.equal(sent, 2);
  await dispatch(env, next, deliver);
  assert.equal(sent, 2);
});
test("signing out and in again does not repeat a reminder", async () => {
  const { env } = await setup();
  let sent = 0;
  const deliver = async () => (sent++, 200);
  await dispatch(env, at("12:45"), deliver);
  env.DB.prepare("DELETE FROM credentials").bind().run();
  await register(env, session(env), destination);
  await dispatch(env, at("12:47"), deliver);
  assert.equal(sent, 1);
});
test("phones registering at the same time stay within the limit", async () => {
  const { env } = await setup();
  const add = (i, on = env) =>
    register(on, session(env), {
      installation: crypto.randomUUID(),
      token: i.toString(16).padStart(2, "0").repeat(32),
    });
  for (let i = 1; i < 9; i++) await add(i);
  // Let every other request run between this one's separate statements.
  const slow = {
    ...env,
    DB: {
      ...env.DB,
      prepare: (q) => ({
        bind: (...args) => {
          const s = env.DB.prepare(q).bind(...args);
          return {
            ...s,
            run: async () => {
              const result = s.run();
              await new Promise((done) => setTimeout(done, 5));
              return result;
            },
          };
        },
      }),
    },
  };
  await Promise.all([add(20, slow), add(21, slow)]);
  assert.equal(
    env.DB.prepare("SELECT count(*) AS n FROM devices").bind().first("n"),
    10,
  );
});
test("one person can't crowd out or break another's reminders", async () => {
  const { env } = await setup();
  const other = person(env.DB, "America/New_York", at("12:45"), "person-two");
  await other.apply("save_slot", slot);
  for (let i = 0; i < 30; i++)
    await register(env, session(env, "person-two"), {
      installation: crypto.randomUUID(),
      token: i.toString(16).padStart(2, "0").repeat(32),
    });
  const count = env.DB.prepare(
    "SELECT count(*) AS n FROM devices WHERE user_id='person-two'",
  )
    .bind()
    .first("n");
  assert.equal(count, 10);
  const sent = [];
  const original = env.DB.prepare;
  env.DB.prepare = (q) => {
    const statement = original.call(env.DB, q);
    if (!q.includes("INSERT OR IGNORE INTO deliveries")) return statement;
    return {
      bind: (...args) => {
        if (args[0] === "person-two") throw Error("broken row");
        return statement.bind(...args);
      },
    };
  };
  await dispatch(env, at("12:45"), async (_, d) => (sent.push(d.token), 200));
  assert.deepEqual(sent, [destination.token]);
});

test("remote alerts never identify a departing account's meal or slot", () => {
  const payload = reminderPayload("2026-12-27", "private-lunch");
  assert.equal(payload.aps.alert.body, "Open Today to check your diary.");
  assert.doesNotMatch(
    JSON.stringify(payload),
    /private-lunch|2026-12-27|logged/,
  );
  assert.notEqual(
    payload.todayReminder,
    reminderPayload("2026-12-28", "private-lunch").todayReminder,
  );
});
