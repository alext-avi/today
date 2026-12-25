import { test } from "node:test";
import assert from "node:assert/strict";
import { database } from "./database.mjs";
import { diary } from "../worker/diary.ts";
import { dispatch, register } from "../worker/push.ts";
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
async function setup() {
  const env = {
    DB: database(),
    ZONE: "America/New_York",
    APNS_ENVIRONMENT: "sandbox",
    APNS_TEAM_ID: "test",
    APNS_PRIVATE_KEY: "fake",
    APNS_KEY_ID: "stub",
  };
  const d = diary(env.DB, env.ZONE, at("12:45"));
  await d.apply("save_slot", slot);
  await register(env, destination);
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
  await register(env, destination);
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
  await register(env, { ...destination, token: null });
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
    env.DB.prepare("SELECT count(*) AS n FROM push_devices").bind().first("n"),
    0,
  );
  assert.equal(
    await register({ ...env, APNS_PRIVATE_KEY: undefined }, destination),
    false,
  );
});
