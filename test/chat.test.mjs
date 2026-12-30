import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../worker/chat.ts";
import { Conflict } from "../worker/diary.ts";
const env = { OPENAI_API_KEY: "test-key", CHAT_ENABLED: "true" };
const summary = {
  slots: [{ name: "private-slot" }],
  entries: [{ slotId: "private-id" }],
  activity: { calories: 640, workouts: 590 },
};
async function reply(respond, message = "Two eggs") {
  const original = globalThis.fetch;
  globalThis.fetch = respond;
  try {
    return await chat(env, { message }, summary);
  } finally {
    globalThis.fetch = original;
  }
}
const completion = (content) => async () =>
  Response.json({ choices: [{ message: { content } }] });
test("valid model output becomes a reviewable draft", async () => {
  const meal = {
    description: "Eggs",
    serving: "2 large",
    calories: 140,
    protein: 12,
    estimated: true,
  };
  let sent;
  const result = await reply(async (_, options) => {
    sent = options.body;
    return completion(
      JSON.stringify({
        reply: "About 140 kcal.",
        meal,
      }),
    )();
  });
  assert.doesNotMatch(sent, /private-slot|private-id|workouts/);
  assert.match(sent, /640/);
  assert.deepEqual(result.meal, meal);
});
test("provider and model failures never look like a bad request", async () => {
  for (const respond of [
    async () => new Response("busy", { status: 429 }),
    async () => {
      throw new TypeError("network down");
    },
    completion("not json"),
    completion(
      JSON.stringify({
        reply: "ok",
        meal: {
          description: "Eggs",
          serving: "2",
          calories: 140,
          protein: 12,
          estimated: true,
          slotId: "invented",
        },
      }),
    ),
    completion(JSON.stringify({ reply: "ok", meal: { calories: -5 } })),
    async () => Response.json({ choices: [] }),
  ])
    await assert.rejects(reply(respond), Conflict);
});
test("invalid client input is still a validation error", async () => {
  await assert.rejects(
    reply(completion("{}"), "x".repeat(2001)),
    (e) => e.name === "ZodError",
  );
});
test("a configured key does not turn chat on, and nothing is sent", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => (calls++, Response.json({}));
  try {
    for (const CHAT_ENABLED of [undefined, "", "false", "1"])
      await assert.rejects(
        chat({ OPENAI_API_KEY: "k", CHAT_ENABLED }, { message: "x" }, summary),
        /turned off/,
      );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 0);
});
