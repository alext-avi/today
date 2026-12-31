import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair } from "jose";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { database } from "./database.mjs";
import { bundleId, fakeApple } from "./apple.mjs";
import {
  account,
  allowed,
  cleanUp,
  flushRevocations,
  invites,
  reseal,
  unsealed,
  oldHashes,
  signIn,
} from "../worker/accounts.ts";
import {
  authenticate,
  decrypt,
  encrypt,
  IDLE,
  matches,
} from "../worker/credentials.ts";
import { authorizeUrl } from "../worker/apple.ts";
import { diary, schemas, localDay } from "../worker/diary.ts";
const apple = await fakeApple();
globalThis.fetch = (url, options) => apple.handle(url, options);
const setup = () => ({
  DB: database(),
  ORIGIN: "https://today.test",
  HASH_KEY: "h".repeat(40),
  ENCRYPTION_KEY: "e".repeat(40),
  ...apple.env,
});
const sha = (s) => createHash("sha256").update(s).digest("hex");
async function join(env, sub, extra) {
  const { code } = await invites(env).create({});
  const issued = await signIn(
    env,
    await apple.native(sub, { invite: code, ...extra }),
  );
  return { ...issued, who: await authenticate(env, issued.token) };
}
const count = (env, table) =>
  env.DB.prepare("SELECT count(*) AS n FROM " + table)
    .bind()
    .first("n");
const denied = (code) => (e) => e.code === code;

test("sign-up needs a usable invite and creates one account per person", async () => {
  const env = setup();
  await assert.rejects(
    signIn(env, await apple.native("ann")),
    denied("invite_required"),
  );
  await assert.rejects(
    signIn(env, await apple.native("ann", { invite: "NOPE-NOPE" })),
    denied("invite_invalid"),
  );
  assert.equal(count(env, "users"), 0);
  const { code } = await invites(env).create({});
  const first = await signIn(
    env,
    await apple.native("ann", {
      invite: " " + code.toLowerCase().replaceAll("-", " "),
      firstName: "Ann",
      lastName: null,
    }),
  );
  assert.equal(first.created, true);
  await assert.rejects(
    signIn(env, await apple.native("bob", { invite: code })),
    denied("invite_invalid"),
  );
  // Returning needs no code, and Apple no longer sends the name.
  const again = await signIn(env, await apple.native("ann"));
  assert.equal(again.created, false);
  assert.equal(count(env, "users"), 1);
  const me = await account(env, await authenticate(env, again.token)).read();
  assert.equal(me.firstName, "Ann");
  assert.equal(me.lastName, null);
  assert.equal(me.zone, "America/New_York");
  assert.equal(me.access.filter((a) => a.current).length, 1);
});
test("one invite use can't be spent twice at once, and expired codes fail", async () => {
  const env = setup();
  const { code } = await invites(env).create({});
  const results = await Promise.allSettled(
    ["a", "b", "c"].map(async (sub) =>
      signIn(env, await apple.native(sub, { invite: code })),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(count(env, "users"), 1);
  const late = await invites(env).create({ days: 1 }, Date.now() - 90000000);
  await assert.rejects(
    signIn(env, await apple.native("d", { invite: late.code })),
    denied("invite_invalid"),
  );
  // The same person tapping twice with a two-use code gets one account.
  const pair = await invites(env).create({ uses: 2 });
  await Promise.all(
    [1, 2].map(async () =>
      signIn(env, await apple.native("e", { invite: pair.code })),
    ),
  );
  assert.equal(count(env, "users"), 2);
  assert.equal(
    (await invites(env).list()).find((i) => i.id === pair.id).usesLeft,
    1,
  );
});
test("repeated wrong codes are stopped, even before a right one", async () => {
  const env = setup();
  for (let i = 0; i < 10; i++)
    await assert.rejects(
      signIn(env, await apple.native("guess", { invite: "WRONG" + i })),
      denied("invite_invalid"),
    );
  const { code } = await invites(env).create({});
  await assert.rejects(
    signIn(env, await apple.native("guess", { invite: code })),
    denied("slow_down"),
  );
  assert.ok(await signIn(env, await apple.native("other", { invite: code })));
});
test("identity tokens must be Apple's, for this app, unexpired and unused", async () => {
  const env = setup();
  await join(env, "ann");
  const stranger = await generateKeyPair("RS256");
  const good = await apple.native("ann");
  const nonce = sha(good.nonce);
  for (const identityToken of [
    "not.a.token",
    await apple.identity("ann", "com.example.other", nonce),
    await apple.identity("ann", bundleId, "0".repeat(64)),
    await apple.identity("ann", bundleId, null),
    await apple.identity("ann", bundleId, nonce, { key: stranger.privateKey }),
    await apple.identity("ann", bundleId, nonce, { expires: 1 }),
    await apple.identity("ann", bundleId, nonce, { issuer: "https://evil" }),
  ])
    await assert.rejects(
      signIn(env, { ...good, identityToken }),
      denied("denied"),
    );
  assert.ok(await signIn(env, good));
  await assert.rejects(signIn(env, good), denied("denied"));
  // A code that belongs to someone else can't be paired with this identity.
  const mixed = await apple.native("ann");
  mixed.authorizationCode = apple.code("bob", bundleId);
  await assert.rejects(signIn(env, mixed), denied("denied"));
});
test("a wrong invite or an outage at Apple leaves a retryable sign-in", async () => {
  const env = setup();
  const attempt = await apple.native("ann", { invite: "WRONG" });
  await assert.rejects(signIn(env, attempt), denied("invite_invalid"));
  const { code } = await invites(env).create({});
  apple.outage(true);
  try {
    await assert.rejects(
      signIn(env, { ...attempt, invite: code }),
      denied("unavailable"),
    );
  } finally {
    apple.outage(false);
  }
  assert.ok(await signIn(env, { ...attempt, invite: code }));
});
test("D1 holds nothing that can be used to sign in", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  const key = await account(env, ann.who).createKey({
    name: "Script",
    write: true,
    days: null,
  });
  const { code } = await invites(env).create({});
  const tables = env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE type='table'",
  )
    .bind()
    .all()
    .results.map((r) => r.name);
  const dump = JSON.stringify(
    tables.map((t) =>
      env.DB.prepare("SELECT * FROM " + t)
        .bind()
        .all(),
    ),
  );
  for (const secret of [
    ann.token,
    ann.widget,
    ann.targets,
    key.key,
    code,
    code.replaceAll("-", ""),
    ...apple.tokens.keys(),
  ]) {
    assert.ok(secret.length > 10 && !dump.includes(secret));
    assert.ok(!dump.includes(sha(secret)));
  }
});
test("credentials keep to their kind, and end when revoked, expired or idle", async () => {
  const env = setup();
  const ann = await join(env, "ann"),
    bob = await join(env, "bob");
  const mine = account(env, ann.who);
  assert.equal((await authenticate(env, ann.widget)).kind, "widget");
  assert.equal((await authenticate(env, ann.widget)).write, false);
  for (const bad of [
    undefined,
    "",
    "demo",
    ann.token + "x",
    ann.widget.replace("widget", "session"),
    ann.token.slice(0, -1) + (ann.token.endsWith("A") ? "B" : "A"),
  ])
    assert.equal(await authenticate(env, bad), null);
  const key = await mine.createKey({ name: "Reader", write: false, days: 1 });
  assert.equal((await authenticate(env, key.key)).write, false);
  assert.equal(await authenticate(env, key.key, Date.now() + 86400001), null);
  // Nobody can revoke or list what isn't theirs.
  await account(env, bob.who).revoke({ id: key.id });
  assert.ok(await authenticate(env, key.key));
  assert.ok(
    !(await account(env, bob.who).read()).access.some((a) => a.id === key.id),
  );
  await mine.revoke({ id: key.id });
  assert.equal(await authenticate(env, key.key), null);
  assert.equal(
    await authenticate(env, ann.token, Date.now() + IDLE + 1000),
    null,
  );
  await mine.signOut();
  for (const t of [ann.token, ann.widget, ann.targets])
    assert.equal(await authenticate(env, t), null);
  assert.ok(await authenticate(env, bob.widget));
  for (let i = 0; i < 20; i++)
    await account(env, bob.who).createKey({
      name: "k" + i,
      write: true,
      days: null,
    });
  await assert.rejects(
    account(env, bob.who).createKey({ name: "k", write: true, days: null }),
    /Revoke a key/,
  );
});
test("server keys rotate without signing anyone out", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  const sealed = encrypt(env, "secret", "client");
  const next = {
    ...env,
    HASH_KEY: "n".repeat(40),
    HASH_KEY_PREVIOUS: env.HASH_KEY,
    ENCRYPTION_KEY: "m".repeat(40),
    ENCRYPTION_KEY_PREVIOUS: env.ENCRYPTION_KEY,
  };
  assert.ok(await authenticate(next, ann.token));
  assert.equal(decrypt(next, sealed, "client"), "secret");
  assert.throws(() => decrypt(next, sealed, "other client"));
  // Used once, the session moved to the new key. The unused widget has not.
  const done = { ...next, HASH_KEY_PREVIOUS: undefined };
  assert.ok(await authenticate(done, ann.token));
  assert.equal(await authenticate(done, ann.widget), null);
  assert.equal(matches("short", "short"), false);
  assert.equal(matches("x".repeat(32), "x".repeat(32)), true);
});
test("deleting an account removes every row and revokes Apple, even after an outage", async () => {
  const env = setup();
  const ann = await join(env, "ann"),
    bob = await join(env, "bob");
  const fill = async ({ who }) => {
    const d = diary(env.DB, who.userId, who.zone);
    await d.apply("set_goals", { calories: 2000, protein: 100 });
    await d.apply("log_meal", { ...meal, id: "shared-id", slotId: "lunch" });
    await d.apply("remove_meal", { id: "shared-id", revision: 1 });
    await d.apply("save_meal", { ...meal, name: "Usual" });
    await d.apply("save_pantry", { ...meal, name: "Oats", available: true });
    const run = (q, ...args) =>
      env.DB.prepare(q)
        .bind(...args)
        .run();
    run(
      "INSERT INTO connections VALUES(?,?,'client','Claude',1,0,0)",
      "c-" + who.userId,
      who.userId,
    );
    run(
      "INSERT INTO devices VALUES(?,?,?,?)",
      "i-" + who.userId,
      "t-" + who.userId,
      who.userId,
      who.id,
    );
    run(
      "INSERT INTO widget_devices(session_id,user_id,token,seen) VALUES(?,?,?,'')",
      who.id,
      who.userId,
      "w-" + who.userId,
    );
    run(
      "INSERT INTO deliveries VALUES('2026-01-01',?,'lunch',?)",
      who.userId,
      "i-" + who.userId,
    );
    run(
      "INSERT INTO events(user_id,request_id,at,source,operation,status,duration) VALUES(?,'r',0,'app','today',200,1)",
      who.userId,
    );
  };
  await fill(ann);
  await fill(bob);
  const owned = env.DB.prepare(
    "SELECT m.name FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND c.name='user_id'",
  )
    .bind()
    .all()
    .results.map((r) => r.name);
  assert.equal(owned.length, 15);
  const rows = (table, id) =>
    env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id=?`)
      .bind(id)
      .first("n");
  const before = owned.map((t) => rows(t, bob.who.userId));
  assert.ok(before.every((n) => n > 0));
  await assert.rejects(account(env, ann.who).remove({}));
  await account(env, ann.who).remove({ confirm: "delete my account" });
  for (const table of owned)
    assert.equal(rows(table, ann.who.userId), 0, table);
  assert.deepEqual(
    owned.map((t) => rows(t, bob.who.userId)),
    before,
  );
  assert.equal(await authenticate(env, ann.token), null);
  // A late write for the deleted person fails instead of recreating rows.
  assert.throws(() =>
    env.DB.prepare("INSERT INTO settings(user_id,calories) VALUES(?,1)")
      .bind(ann.who.userId)
      .run(),
  );
  apple.outage(true);
  await flushRevocations(env);
  apple.outage(false);
  assert.equal(count(env, "apple_revocations"), 1);
  const already = apple.revoked.length;
  await cleanUp(env, Date.now());
  assert.equal(count(env, "apple_revocations"), 0);
  assert.equal(apple.revoked.length, already + 1);
  assert.equal(apple.tokens.get(apple.revoked.at(-1)[1]), "ann");
  await assert.rejects(
    signIn(env, await apple.native("ann")),
    denied("invite_required"),
  );
});
test("hourly cleanup keeps what is still in use", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  await invites(env).create({});
  await cleanUp(env, Date.now());
  assert.ok(await authenticate(env, ann.widget));
  assert.equal((await invites(env).list()).length, 1);
  await cleanUp(env, Date.now() + IDLE + 3600000);
  assert.equal(count(env, "credentials"), 0);
  assert.equal(count(env, "users"), 1);
});
const meal = {
  description: "Soup",
  serving: "1 bowl",
  calories: 300,
  protein: 9,
  estimated: true,
};
test("a time zone change leaves every logged meal on its day", async () => {
  const env = setup();
  const ann = await join(env, "ann", { zone: "Europe/London" });
  const at = (iso) => new Date(iso);
  // 00:30 on the 28th in London is 19:30 on the 27th in New York.
  const landed = at("2026-12-28T01:00:00Z");
  const london = diary(env.DB, ann.who.userId, "Europe/London", landed);
  await diary(
    env.DB,
    ann.who.userId,
    "Europe/London",
    at("2026-12-27T13:00:00Z"),
  ).apply("log_meal", { ...meal, id: "lunch-27" });
  await london.apply("log_meal", {
    ...meal,
    id: "late-meal-28",
    eaten: "2026-12-28T00:30:00Z",
  });
  const bob = await join(env, "bob", { zone: "Europe/London" });
  const other = diary(env.DB, bob.who.userId, "Europe/London", landed);
  await other.apply("set_goals", { calories: 1800 });
  await other.apply("set_activity", { level: "standard", calories: 1800 });
  await other.saveActivity({
    id: (await other.today()).activity.id,
    zone: "Europe/London",
    day: "2026-12-28",
    reading: { moving: 0, other: 1000 },
  });
  await london.apply("set_goals", { calories: 1800 });
  await london.apply("set_activity", { level: "standard", calories: 1800 });
  await london.saveActivity({
    id: (await london.today()).activity.id,
    zone: "Europe/London",
    day: "2026-12-28",
    reading: { moving: 0, other: 720 },
  });
  const me = await account(env, ann.who).update(
    { zone: "America/New_York" },
    landed,
  );
  // Neither the current day nor the next one may show the old zone's total.
  for (const time of ["2026-12-28T01:00:00Z", "2026-12-28T17:00:00Z"]) {
    const d = diary(env.DB, ann.who.userId, me.zone, at(time));
    assert.equal((await d.today()).activity.calories, null);
  }
  assert.equal((await other.today()).activity.calories, 500);
  assert.equal(me.zone, "America/New_York");
  const home = diary(env.DB, ann.who.userId, me.zone, landed);
  const today = await home.today();
  assert.equal(today.day, "2026-12-27");
  assert.deepEqual(
    today.entries.map((e) => e.id),
    ["lunch-27"],
  );
  assert.equal((await home.changes(0)).length, 2);
  for (const zone of ["Mars/Base", "+05:00", "", "x".repeat(70)])
    await assert.rejects(account(env, ann.who).update({ zone }));
});
test("no action lets one person read or change another's diary", async () => {
  const env = setup();
  const ann = await join(env, "ann"),
    bob = await join(env, "bob");
  const a = diary(env.DB, ann.who.userId, ann.who.zone),
    b = diary(env.DB, bob.who.userId, bob.who.zone);
  const slot = {
    name: "Secret slot",
    time: "10:00",
    remind: true,
  };
  await a.apply("set_goals", { calories: 1234, protein: 77 });
  const made = await a.apply("save_slot", slot);
  const slotId = made.slots.find((s) => s.name === slot.name).id;
  for (const id of ["same-id-1", "same-id-2"])
    await a.apply("log_meal", { ...meal, id, slotId });
  await a.apply("save_meal", { ...meal, name: "Secret regular" });
  await a.apply("save_pantry", {
    ...meal,
    name: "Secret pantry",
    available: true,
  });
  // Both count activity, so a query that forgets the person would hit Ann too.
  await b.apply("set_goals", { calories: 5 });
  for (const d of [a, b]) {
    const calories = d === a ? 1234 : 5;
    await d.apply("set_activity", { level: "standard", calories });
  }
  const counted = await a.today();
  const { day } = await a.saveActivity({
    id: counted.activity.id,
    zone: counted.zone,
    day: counted.day,
    reading: { moving: 300, other: 100 },
  });
  const strip = ({ asOf, ...rest }) => JSON.stringify(rest);
  const before = strip(await a.today());
  const feed = JSON.stringify(await a.changes(0));
  // Aim every action at Ann's ids and names, as Bob.
  const { protein, ...item } = meal;
  const attempts = {
    get_today: {},
    suggest_pantry: {},
    set_target: { key: "calories", amount: 9, direction: "min" },
    remove_target: { key: "protein" },
    set_goals: { calories: 5, targets: [] },
    set_activity: { level: "higher", calories: 6 },
    save_slot: { ...slot, id: slotId, revision: 1, name: "Taken" },
    remove_slot: { id: slotId, revision: 1 },
    attribute_meal: { id: "same-id-1", revision: 1, slotId: null },
    log_meal: { ...meal, id: "same-id-1", calories: 1 },
    update_meal: { ...meal, id: "same-id-2", revision: 1, calories: 2 },
    remove_meal: { id: "same-id-2", revision: 1 },
    log_saved: { id: "same-id-2", name: "Secret regular" },
    log_items: { id: "same-id-1", slotId, items: [item, item] },
    save_items: { name: "Secret regular", slotId, items: [item, item] },
    save_meal: { ...meal, name: "Secret regular", calories: 3 },
    remove_saved: { name: "Secret regular" },
    save_pantry: {
      ...meal,
      name: "Secret pantry",
      calories: 4,
      available: false,
    },
    remove_pantry: { name: "Secret pantry" },
  };
  assert.deepEqual(Object.keys(attempts).sort(), Object.keys(schemas).sort());
  const refused = [];
  for (const [action, input] of Object.entries(attempts)) {
    const seen = await b.apply(action, input).catch(() => {
      refused.push(action);
      return {};
    });
    assert.ok(!/Secret slot|1234/.test(JSON.stringify(seen)), action);
    assert.equal(strip(await a.today()), before, action);
  }
  for (const { id } of [counted.activity, (await b.today()).activity]) {
    const reading = { moving: 0, other: 1400 };
    await b.saveActivity({ id, zone: counted.zone, day, reading });
  }
  await b.apply("set_activity", { level: "off" });
  assert.equal(strip(await a.today()), before, "activity");
  assert.deepEqual(refused, [
    "save_slot",
    "remove_slot",
    "attribute_meal",
    "update_meal",
    "remove_meal",
    "log_saved",
    "log_items",
    "save_items",
  ]);
  assert.equal(JSON.stringify(await a.changes(0)), feed);
  // Bob used one of Ann's ids for his own meal, and retries still work for both.
  const own = await b.apply("log_meal", {
    ...meal,
    id: "same-id-1",
    calories: 1,
  });
  assert.deepEqual(
    own.entries.map((e) => e.calories),
    [1],
  );
  assert.equal((await b.changes(0)).length, 1);
  assert.equal((await b.totals()).calories, 1);
  await assert.rejects(
    b.apply("log_meal", { ...meal, id: "another-id", slotId }),
  );
  // Limits count one person's rows.
  for (let i = 0; i < 99; i++)
    await a.apply("save_meal", { ...meal, name: "r" + i });
  await assert.rejects(a.apply("save_meal", { ...meal, name: "full" }));
  await b.apply("save_meal", { ...meal, name: "Mine" });
  assert.equal(localDay(new Date(0), "UTC"), "1970-01-01");
});
test("moving west moves no meal, there and back", async () => {
  const env = setup();
  const ann = await join(env, "ann", { zone: "UTC" });
  // The 27th in UTC, still the 26th in New York.
  const now = new Date("2026-12-27T02:00:00Z");
  const log = (id, eaten) =>
    diary(env.DB, ann.who.userId, "UTC", new Date(eaten)).apply("log_meal", {
      ...meal,
      id,
      eaten,
    });
  await log("finished-26", "2026-12-26T01:00:00Z");
  await log("current-27", "2026-12-27T01:00:00Z");
  const days = () =>
    env.DB.prepare("SELECT id,day FROM entries ORDER BY id")
      .bind()
      .all()
      .results.map((r) => r.id + " " + r.day);
  await account(env, ann.who).update({ zone: "America/New_York" }, now);
  assert.deepEqual(days(), ["current-27 2026-12-27", "finished-26 2026-12-26"]);
  await account(env, { ...ann.who, zone: "America/New_York" }).update(
    { zone: "UTC" },
    now,
  );
  assert.ok(days().includes("current-27 2026-12-27"));
});
test("the day after a time zone change keeps the goals the app shows", async () => {
  const env = setup();
  const ann = await join(env, "ann", { zone: "America/New_York" });
  const { userId } = ann.who;
  // 9 PM on the 25th in New York, already the 26th in London.
  const now = new Date("2026-12-26T02:00:00Z");
  const kept = () =>
    env.DB.prepare(
      "SELECT day,calories FROM day_goals WHERE user_id=? ORDER BY day",
    )
      .bind(userId)
      .all()
      .results.map((r) => r.day + " " + r.calories);
  const york = diary(env.DB, userId, "America/New_York", now);
  await york.apply("set_goals", { calories: 1700 });
  const { activity } = await york.apply("set_activity", {
    level: "standard",
    calories: 1700,
  });
  const { activity: counted } = await york.saveActivity({
    id: activity.id,
    zone: "America/New_York",
    day: "2026-12-25",
    reading: { moving: 400, other: 200 },
  });
  await york.apply("log_meal", { ...meal, id: "evening-1" });
  await account(env, ann.who).update({ zone: "Europe/London" }, now);
  // Activity starts again from the base goal.
  assert.deepEqual(kept(), ["2026-12-25 " + counted.goal, "2026-12-26 1700"]);
  const london = diary(env.DB, userId, "Europe/London", now);
  await london.apply("set_goals", { calories: 2000 });
  await account(env, { ...ann.who, zone: "Europe/London" }).update(
    { zone: "America/New_York" },
    now,
  );
  // The 25th is the current day again.
  assert.equal(kept()[0], "2026-12-25 2000");
  // A change that loses to another one keeps nothing.
  await assert.rejects(
    account(env, { ...ann.who, zone: "Europe/London" }).update(
      { zone: "Pacific/Kiritimati" },
      new Date("2026-12-28T12:00:00Z"),
    ),
  );
  assert.equal(kept().length, 2);
});
test("two people's meals with the same id stay separate in Apple Health", async () => {
  const env = setup();
  const feeds = [];
  for (const name of ["ann", "bob"]) {
    const { who } = await join(env, name);
    const d = diary(env.DB, who.userId, who.zone);
    await d.apply("log_meal", { ...meal, id: "meal0001" });
    const [first] = await d.changes(0);
    await d.apply("remove_meal", { id: "meal0001", revision: 1 });
    const [removed] = await d.changes(0);
    // A removal must find the sample the first export wrote.
    assert.equal(removed.sync, first.sync);
    feeds.push(first.sync);
  }
  assert.ok(feeds.every(Boolean));
  assert.notEqual(feeds[0], feeds[1]);
});
test("the operator can see when the previous encryption key is safe to remove", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  const bob = await join(env, "bob");
  await account(env, bob.who).remove({ confirm: "delete my account" });
  assert.equal(await unsealed(env), 0);
  const next = {
    ...env,
    ENCRYPTION_KEY: "m".repeat(40),
    ENCRYPTION_KEY_PREVIOUS: env.ENCRYPTION_KEY,
  };
  // One active token and one waiting to be revoked.
  assert.equal(await unsealed(next), 2);
  await reseal(next);
  assert.equal(await unsealed(next), 0);
  assert.ok(ann);
});
test("changing the encryption key doesn't lose the ability to revoke at Apple", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  const bob = await join(env, "bob");
  await account(env, bob.who).remove({ confirm: "delete my account" });
  const next = {
    ...env,
    ENCRYPTION_KEY: "m".repeat(40),
    ENCRYPTION_KEY_PREVIOUS: env.ENCRYPTION_KEY,
  };
  await reseal(next);
  const done = { ...next, ENCRYPTION_KEY_PREVIOUS: undefined };
  await account(done, ann.who).remove({ confirm: "delete my account" });
  await flushRevocations(done);
  assert.equal(count(env, "apple_revocations"), 0);
});
test("revoking an unknown invite says so", async () => {
  await assert.rejects(
    invites(setup()).revoke({ id: crypto.randomUUID() }),
    denied("not_found"),
  );
});
test("an hourly budget is per subject, and refusing writes nothing", async () => {
  const env = setup();
  const tries = [];
  for (let i = 0; i < 50; i++)
    tries.push(await allowed(env, "/oauth/register", "192.0.2.1", 5, 0));
  assert.equal(tries.filter(Boolean).length, 5);
  assert.equal(
    env.DB.prepare("SELECT count FROM attempts").bind().first("count"),
    5,
  );
  assert.ok(await allowed(env, "/oauth/register", "192.0.2.2", 5, 0));
  assert.ok(await allowed(env, "/oauth/register", "192.0.2.1", 5, 3600000));
  assert.ok(
    !JSON.stringify(
      env.DB.prepare("SELECT * FROM attempts").bind().all().results,
    ).includes("192.0.2"),
  );
});
test("reading still works when the database refuses writes", async () => {
  const env = setup();
  const ann = await join(env, "ann");
  const prepare = env.DB.prepare;
  env.DB.prepare = (q) => {
    if (/^(INSERT|UPDATE|DELETE)/.test(q))
      return { bind: () => ({ run: async () => Promise.reject(Error()) }) };
    return prepare.call(env.DB, q);
  };
  assert.ok(await authenticate(env, ann.token, Date.now() + 2 * 3600000));
});
test("only a Worker on localhost:8787 ever trusts a stand-in for Apple", async () => {
  const usual = globalThis.fetch;
  const asked = [];
  // The stand-in answers on its own address. Real Apple has never heard of it.
  globalThis.fetch = async (url, options) => {
    const { origin } = new URL(url);
    asked.push(origin);
    return origin === "http://127.0.0.1:8790"
      ? apple.handle(url, options)
      : Response.json({ keys: [] });
  };
  try {
    for (const ORIGIN of [
      "https://today.test",
      "https://localhost:8787",
      "http://localhost:8787.today.test",
      "http://localhost:8788",
      "http://127.0.0.1:8787",
      "http://localhost:8787/",
    ]) {
      const env = {
        ...setup(),
        ORIGIN,
        APPLE_TEST_ORIGIN: "http://127.0.0.1:8790",
      };
      const { code } = await invites(env).create({});
      await assert.rejects(
        signIn(env, await apple.native("mallory", { invite: code })),
      );
      assert.equal(count(env, "users"), 0, ORIGIN);
      assert.ok(
        authorizeUrl(env, "s", "n").startsWith("https://appleid.apple.com/"),
      );
    }
    assert.ok(!asked.includes("http://127.0.0.1:8790"));
    const local = {
      ...setup(),
      ORIGIN: "http://localhost:8787",
      APPLE_TEST_ORIGIN: "http://127.0.0.1:8790",
    };
    const elsewhere = { ...local, APPLE_TEST_ORIGIN: "https://apple.example" };
    assert.ok(
      authorizeUrl(elsewhere, "s", "n").startsWith(
        "https://appleid.apple.com/",
      ),
    );
    const { code } = await invites(local).create({});
    assert.ok(
      await signIn(local, await apple.native("tess", { invite: code })),
    );
  } finally {
    globalThis.fetch = usual;
  }
});

test("cleanup retains recently used children and diagnostics count unmigrated credentials", async () => {
  const env = setup(),
    ann = await join(env, "active-widget");
  const now = Date.now();
  await authenticate(env, ann.widget, now + IDLE - 86400000);
  await cleanUp(env, now + IDLE + 1000);
  assert.equal(await authenticate(env, ann.token, now + IDLE + 1000), null);
  assert.ok(await authenticate(env, ann.widget, now + IDLE + 1000));
  const next = {
    ...env,
    HASH_KEY_PREVIOUS: env.HASH_KEY,
    HASH_KEY: "z".repeat(40),
  };
  assert.equal(await oldHashes(next, now + IDLE + 1000), 1);
  await authenticate(next, ann.widget, now + IDLE + 1000);
  assert.equal(await oldHashes(next, now + IDLE + 1000), 0);
});
test("a phone's unused key works while its session is in use, and only then", async () => {
  const env = setup(),
    ann = await join(env, "ann"),
    bob = await join(env, "bob");
  const now = Date.now(),
    later = now + IDLE + 86400000;
  const phone = ["widget", "targets", "log", "favorite"];
  // Bob last opened Today 179 days before. Ann's session is as idle as her keys.
  await authenticate(env, bob.token, later - IDLE + 86400000);
  for (const kind of phone)
    assert.equal(await authenticate(env, ann[kind], later), null, kind);
  await env.DB.prepare(
    "UPDATE credentials SET parent=(SELECT id FROM credentials WHERE user_id=? AND kind='session') WHERE user_id=? AND kind='widget'",
  )
    .bind(bob.who.userId, ann.who.userId)
    .run();
  assert.equal(await authenticate(env, ann.widget, later), null);
  // Checking a key counts as use, so the daily cleanup and the operator's count come first.
  await cleanUp(env, later);
  const next = {
    ...env,
    HASH_KEY_PREVIOUS: env.HASH_KEY,
    HASH_KEY: "z".repeat(40),
  };
  assert.equal(await oldHashes(next, later), 5);
  for (const kind of phone)
    assert.equal((await authenticate(next, bob[kind], later)).kind, kind);
  await authenticate(next, bob.token, later);
  assert.equal(await oldHashes(next, later), 0);
  await account(env, bob.who).signOut();
  for (const kind of phone)
    assert.equal(await authenticate(next, bob[kind], later), null, kind);
});
test("a meal keeps the clock time where it was logged", async () => {
  const env = setup(),
    ann = await join(env, "travel", { zone: "America/Denver" });
  const { userId } = ann.who;
  const at = (iso, zone) => diary(env.DB, userId, zone, new Date(iso));
  const shown = async (d) =>
    (await d.today()).entries.map((e) => e.id + " " + e.eaten);
  // A chat app may send the time in any offset.
  const denver = at("2026-12-28T20:00:05Z", "America/Denver");
  await denver.apply("log_meal", {
    ...meal,
    id: "lunch-denver",
    eaten: "2026-12-28T21:30:00+02:00",
  });
  await account(env, ann.who).update(
    { zone: "Asia/Kolkata" },
    new Date("2026-12-28T20:00:05Z"),
  );
  // East: the new day starts empty.
  const india = at("2026-12-28T20:00:05Z", "Asia/Kolkata");
  assert.deepEqual(await shown(india), []);
  await india.apply("log_meal", { ...meal, id: "snack-india" });
  assert.deepEqual(await shown(india), [
    "snack-india 2026-12-29T01:30:05+05:30",
  ]);
  // West again: the first day is back, with its own times.
  await account(env, { ...ann.who, zone: "Asia/Kolkata" }).update(
    { zone: "America/New_York" },
    new Date("2026-12-28T20:10:00Z"),
  );
  const york = at("2026-12-28T20:10:00Z", "America/New_York");
  assert.deepEqual(await shown(york), [
    "lunch-denver 2026-12-28T12:30:00-07:00",
  ]);
  // Totals follow the day it was logged on.
  assert.equal((await york.totals()).calories, meal.calories);
  await assert.rejects(denver.apply("log_meal", { ...meal, id: "late-id-1" }));
  assert.equal((await york.changes(0))[0].eaten, "2026-12-28T19:30:00.000Z");
});
test("a retry after a trip says the meal is already logged", async () => {
  for (const [from, to, eaten] of [
    ["America/Denver", "Asia/Kolkata"],
    ["Asia/Kolkata", "America/Denver"],
    ["America/Denver", "Asia/Kolkata", "2026-12-28T17:00:00Z"],
  ]) {
    const env = setup(),
      ann = await join(env, "retry", { zone: from });
    const now = new Date("2026-12-28T20:00:00Z");
    const at = (zone) => diary(env.DB, ann.who.userId, zone, now);
    const request = { ...meal, id: "lost-answer", ...(eaten && { eaten }) };
    await at(from).apply("log_meal", request);
    await account(env, ann.who).update({ zone: to }, now);
    await assert.rejects(
      at(to).apply("log_meal", request),
      /already logged on 2026-12-2[89], so nothing was added/,
    );
    // Another request with that id learns nothing about the meal.
    await assert.rejects(
      at(to).apply("log_meal", { ...request, calories: 1 }),
      (e) => !/already logged on/.test(e.message),
    );
    assert.equal((await at(to).today()).entries.length, 0);
  }
});
test("a retry after a trip finds today's meal at a time from yesterday", async () => {
  const env = setup(),
    ann = await join(env, "after-midnight", { zone: "America/New_York" });
  const at = (zone, now) => diary(env.DB, ann.who.userId, zone, new Date(now));
  // 12:30 AM in New York is still the evening before in Denver.
  const request = {
    ...meal,
    id: "midnight-snack",
    eaten: "2026-12-28T05:30:00Z",
  };
  await at("America/New_York", "2026-12-28T06:00:00Z").apply(
    "log_meal",
    request,
  );
  const now = "2026-12-28T18:00:00Z";
  await account(env, ann.who).update({ zone: "America/Denver" }, new Date(now));
  const { logged } = await at("America/Denver", now).apply("log_meal", request);
  assert.deepEqual(
    logged.map((e) => e.eaten),
    ["2026-12-28T00:30:00-05:00"],
  );
});
test("a retry after a trip finds a meal whose first food was removed", async () => {
  const env = setup(),
    ann = await join(env, "partial", { zone: "America/Denver" });
  const now = new Date("2026-12-28T20:00:00Z");
  const at = (zone) => diary(env.DB, ann.who.userId, zone, now);
  const { protein, ...food } = meal;
  const item = { ...food, nutrients: { protein } };
  const request = { id: "two-foods", items: [item, item] };
  const { logged } = await at("America/Denver").apply("log_items", request);
  await at("America/Denver").apply("remove_meal", {
    id: logged[0].id,
    revision: logged[0].revision,
  });
  await account(env, ann.who).update({ zone: "Asia/Kolkata" }, now);
  await assert.rejects(
    at("Asia/Kolkata").apply("log_items", request),
    /already logged on 2026-12-28/,
  );
});
test("meals from before the zone column get the account's zone", () => {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../worker/migrations/", import.meta.url);
  const files = readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort();
  const cut = files.indexOf("0019_entry_zone.sql");
  const run = (names) =>
    names.forEach((n) => db.exec(readFileSync(new URL(n, dir), "utf8")));
  run(files.slice(0, cut));
  db.exec(
    "INSERT INTO users(id,apple_sub,zone,created_at) VALUES('p','a','Asia/Tokyo',0)",
  );
  const insert = (id) =>
    db
      .prepare(
        "INSERT INTO entries(user_id,id,day,eaten,description,serving,calories,protein,nutrients,estimated,original) VALUES('p',?,'2026-12-28','2026-12-28T03:00:00.000Z','Soup','1 bowl',200,5,'{}',0,'{}')",
      )
      .run(id);
  insert("old-meal");
  const feed = () =>
    db.prepare("SELECT max(seq) AS n FROM entry_changes").get().n;
  const before = feed();
  run(files.slice(cut));
  const zone = (id) =>
    db.prepare("SELECT zone FROM entries WHERE id=?").get(id).zone;
  assert.equal(zone("old-meal"), "Asia/Tokyo");
  assert.equal(feed(), before);
  // The previous Worker still runs for a moment after the migration.
  insert("late-meal");
  assert.equal(zone("late-meal"), "Asia/Tokyo");
  assert.equal(feed(), before + 1);
});
test("a repeated hour keeps the offset it was logged with", async () => {
  const env = setup(),
    ann = await join(env, "autumn", { zone: "America/New_York" });
  const d = diary(
    env.DB,
    ann.who.userId,
    "America/New_York",
    new Date("2027-11-07T12:00:00Z"),
  );
  for (const [id, eaten] of [
    ["first-one", "2027-11-07T05:30:00Z"],
    ["second-one", "2027-11-07T06:30:00Z"],
  ])
    await d.apply("log_meal", { ...meal, id, eaten });
  assert.deepEqual(
    (await d.today()).entries.map((e) => e.eaten),
    ["2027-11-07T01:30:00-04:00", "2027-11-07T01:30:00-05:00"],
  );
});
test("a zone change that loses to another keeps the activity sent since", async () => {
  const env = setup(),
    ann = await join(env, "racer", { zone: "UTC" });
  const now = new Date("2026-12-28T17:00:00Z"),
    zone = "America/New_York";
  const mine = (zone) => diary(env.DB, ann.who.userId, zone, now);
  await mine("UTC").apply("set_goals", { calories: 2000 });
  const first = await mine("UTC").apply("set_activity", {
    level: "standard",
    calories: 1800,
  });
  const send = (zone) =>
    mine(zone).saveActivity({
      id: first.activity.id,
      day: "2026-12-28",
      zone,
      reading: { moving: 0, other: 1000 },
    });
  await send("UTC");
  // Both requests start in the old zone.
  const [winner, loser] = [account(env, ann.who), account(env, ann.who)];
  await winner.update({ zone }, now);
  assert.equal((await mine(zone).today()).activity.calories, null);
  await send(zone);
  await assert.rejects(
    loser.update({ zone }, now),
    /Time zone changed elsewhere/,
  );
  assert.equal((await mine(zone).today()).activity.calories, 500);
});
test("account deletion while a sign-in finishes queues the orphan Apple token", async () => {
  const env = setup(),
    ann = await join(env, "race-delete");
  const batch = env.DB.batch;
  env.DB.batch = (queries) => {
    env.DB.prepare("DELETE FROM users WHERE id=?").bind(ann.who.userId).run();
    return batch(queries);
  };
  await assert.rejects(signIn(env, await apple.native("race-delete")));
  assert.equal(count(env, "apple_revocations"), 1);
  assert.equal(count(env, "credentials"), 0);
});
