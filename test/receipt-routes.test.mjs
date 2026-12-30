import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { fakeApple } from "./apple.mjs";
import { database } from "./database.mjs";
import { invites, signIn } from "../worker/accounts.ts";
import { authenticate } from "../worker/credentials.ts";
import { diagnostics } from "../worker/diagnostics.ts";

// Only replace platform imports unavailable in Node. Use the real app API,
// Worker routes, authentication and migrated database.
const platform = new Map([
  ["cloudflare:workers", "export class WorkerEntrypoint {}"],
  ["agents/mcp/server", "export const createMcpHandler = undefined"],
  ["react-native", 'export const Platform = {OS:"web"}'],
  [
    "expo-modules-core",
    "export const requireOptionalNativeModule = () => null",
  ],
  ["expo-crypto", ""],
  ["expo-secure-store", ""],
  ["@react-native-async-storage/async-storage", "export default {}"],
]);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (platform.has(name))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(platform.get(name)),
      };
    if (
      name.startsWith("./") &&
      context.parentURL?.endsWith("/mobile/diary.ts")
    )
      return next(name + ".ts", context);
    return next(name, context);
  },
});
const { default: worker } = await import("../worker/index.ts");
const { api, flush } = await import("../mobile/diary.ts");
hooks.deregister();

test("app uploads a failed Health page timing but skips successful pages", async (t) => {
  const sent = [];
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/diagnostics")) {
      sent.push(...JSON.parse(init.body).events);
      return Response.json({});
    }
    const ok = url.endsWith("after=0");
    return Response.json(ok ? [] : { error: "Failed" }, {
      status: ok ? 200 : 503,
      headers: { "X-Today-Request-Id": ids[ok ? 0 : 1] },
    });
  });
  await api("demo", "changes?after=0");
  await assert.rejects(api("demo", "changes?after=100"), /Failed/);
  await flush("demo");
  assert.deepEqual(
    sent.map((e) => e.requestId),
    [ids[1]],
  );
});

test("both receipt routes keep the retry alive after sending their response", async (t) => {
  const apple = await fakeApple();
  t.mock.method(globalThis, "fetch", (url, options) =>
    apple.handle(url, options),
  );
  const env = {
    DB: database(),
    ORIGIN: "https://today.test",
    HASH_KEY: "h".repeat(40),
    ENCRYPTION_KEY: "e".repeat(40),
    OPERATOR_KEY: "o".repeat(40),
    ...apple.env,
  };
  const { code } = await invites(env).create({});
  const session = await signIn(
    env,
    await apple.native("demo", { invite: code }),
  );
  const { userId } = await authenticate(env, session.token);
  const d = diagnostics(env.DB);
  const jobs = [];
  const ids = [];
  for (const widget of [true, false]) {
    const source = widget ? "widget" : "app";
    const requestId = crypto.randomUUID();
    ids.push(requestId);
    const report = {
      requestId,
      source,
      result: widget ? "timeline" : "decoded",
      at: Date.now(),
      ms: 32,
    };
    const response = await worker.fetch(
      new Request(env.ORIGIN + (widget ? "/v1/widget" : "/v1/diagnostics"), {
        method: "POST",
        headers: {
          authorization: "Bearer " + (widget ? session.widget : session.token),
          "Content-Type": "application/json",
          ...(widget ? { "X-Today-Receipt": "report" } : {}),
        },
        body: JSON.stringify(widget ? report : { events: [report] }),
      }),
      env,
      { waitUntil: (job) => jobs.push(job) },
    );
    assert.equal(response.status, 200);
    await d.record(
      requestId,
      source,
      widget ? "widget" : "today",
      200,
      8,
      userId,
    );
  }
  await Promise.all(jobs);
  const rows = await d.recent(userId);
  for (const id of ids)
    assert.equal(rows.find((row) => row.id === id).clientMs, 32);
});
