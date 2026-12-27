import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
const base = process.env.TEST_ORIGIN || "http://localhost:8787";
const key = process.env.OWNER_KEY;
assert.ok(key?.length >= 32);
const local = base === "http://localhost:8787";
const hash = (s) => createHash("sha256").update(s);
const auth = { Authorization: "Bearer " + key };
async function request(path, options = {}, status = 200) {
  const r = await fetch(base + path, { redirect: "manual", ...options });
  assert.equal(r.status, status, path + " status " + r.status);
  return r;
}
await request("/v1/today", {}, 401);
await request("/mcp", {}, 401);
const initial = await (await request("/v1/today", { headers: auth })).json();
const widget = {
  Authorization: "Bearer " + hash("widget:" + key).digest("hex"),
};
await request("/v1/today", { headers: widget }, 401);
await request("/v1/push", { method: "POST", headers: widget, body: "{}" }, 401);
assert.ok(
  !(
    "entries" in
    (await (await request("/v1/widget", { headers: widget })).json())
  ),
);
console.log("Private REST and limited widget access passed");
// Body limits must hold when a client streams without Content-Length.
async function streamedPost(path, data, status) {
  const bytes = new TextEncoder().encode(data);
  await request(
    path,
    {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: new ReadableStream({
        start(c) {
          c.enqueue(bytes.subarray(0, 512));
          c.enqueue(bytes.subarray(512));
          c.close();
        },
      }),
      duplex: "half",
    },
    status,
  );
}
await streamedPost("/v1/set_goals", "{}".padEnd(16001), 413);
const removal = JSON.stringify({ installation: randomUUID(), token: null });
await streamedPost("/v1/push", removal.padEnd(1025), 413);
if (local) await streamedPost("/v1/push", removal.padEnd(1024), 200);
console.log("Streamed body limit passed");
const json = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const redirect_uri = "http://127.0.0.1:9031/callback";
const { client_id } = await (
  await request(
    "/oauth/register",
    json({
      client_name: "Today integration check",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
    201,
  )
).json();
const verifier = hash(randomUUID()).digest("base64url");
const resource = base + "/mcp";
const qs = new URLSearchParams({
  response_type: "code",
  redirect_uri,
  client_id,
  state: randomUUID(),
  resource,
  code_challenge_method: "S256",
  code_challenge: hash(verifier).digest("base64url"),
  scope: "diary:read diary:write offline_access",
});
const page = await request("/authorize?" + qs);
const cookie = page.headers
  .getSetCookie()
  .map((v) => v.split(";")[0])
  .join("; ");
const handle = (await page.text()).match(/name="handle" value="([^"]+)"/)?.[1];
assert.ok(handle);
const stale = await request(
  "/authorize",
  {
    method: "POST",
    headers: { origin: base },
    body: new URLSearchParams({ handle, decision: "allow", key }),
  },
  400,
);
assert.match(await stale.text(), /approve within 10 minutes/);
const approved = await request(
  "/authorize",
  {
    method: "POST",
    headers: { cookie, origin: base },
    body: new URLSearchParams({ handle, decision: "allow", key }),
  },
  302,
);
const callback = new URL(approved.headers.get("location"));
assert.equal(callback.searchParams.get("state"), qs.get("state"));
const code = callback.searchParams.get("code");
assert.ok(code);
const token = await (
  await request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      code,
      redirect_uri,
      resource,
      code_verifier: verifier,
    }),
  })
).json();
assert.ok(token.access_token);
async function rpc(method, params) {
  const data = json({ jsonrpc: "2.0", id: 1, method, params });
  const response = await request("/mcp", {
    ...data,
    headers: {
      ...data.headers,
      Authorization: "Bearer " + token.access_token,
      Accept: "application/json, text/event-stream",
    },
  });
  const text = await response.text();
  const msg = JSON.parse(
    text.startsWith("{")
      ? text
      : text
          .split("\n")
          .find((x) => x.startsWith("data:"))
          .slice(5),
  );
  assert.ok(!msg.error, method + " failed");
  return msg.result;
}
await rpc("initialize", {
  protocolVersion: "2025-11-25",
  capabilities: {},
  clientInfo: { name: "today-test", version: "1" },
});
const tools = (await rpc("tools/list", {})).tools.map((t) => t.name);
for (const name of [
  "save_slot",
  "remove_slot",
  "attribute_meal",
  "log_meal",
  "update_meal",
  "log_saved",
  "get_today",
])
  assert.ok(tools.includes(name));
const call = async (name, args = {}) =>
  (await rpc("tools/call", { name, arguments: args })).structuredContent;
assert.equal((await call("get_today")).calories, initial.calories);
console.log("OAuth PKCE, MCP initialization, meal tools and diary read passed");
if (local) {
  await request("/v1/diagnostics", {}, 401);
  await request("/v1/diagnostics", { headers: widget }, 401);
  const fail = await rpc("tools/call", {
    name: "log_saved",
    arguments: { name: "sensitive-unknown-" + randomUUID(), id: randomUUID() },
  });
  assert.ok(fail.isError);
  const ref = fail.content[0].text.match(/Ref ([0-9a-f]{8})/)[1];
  const body = json({
    events: [
      { source: "watch", operation: "sync", status: 503, at: Date.now() },
    ],
  });
  await request("/v1/diagnostics", {
    ...body,
    headers: { ...body.headers, ...auth },
  });
  const read = async () =>
    (await (await request("/v1/diagnostics", { headers: auth })).json()).events;
  let rows = await read();
  for (let i = 0; i < 10 && !rows.some((e) => e.id.startsWith(ref)); i++) {
    await new Promise((r) => setTimeout(r, 100));
    rows = await read();
  }
  assert.ok(
    rows.some(
      (e) =>
        e.id.startsWith(ref) && e.operation === "log_saved" && e.status === 409,
    ),
  );
  assert.ok(
    rows.some(
      (e) =>
        e.id.startsWith(ref) && e.operation === "transport" && e.status === 200,
    ),
  );
  assert.ok(rows.some((e) => e.source === "watch" && e.status === 503));
  assert.ok(!JSON.stringify(rows).includes("sensitive-unknown-"));
  console.log("Owner-only diagnostics and tool conflict correlation passed");
  const food = {
    id: randomUUID(),
    description: "Toast",
    serving: "1 slice",
    calories: 100,
    protein: 4.5,
    estimated: true,
  };
  const { id, ...portion } = food;
  const name = "Toast " + id;
  await call("save_pantry", { name, ...portion, available: true });
  assert.ok(Array.isArray((await call("suggest_pantry")).suggestions));
  await call("remove_pantry", { name });
  await call("save_meal", { name, ...portion });
  assert.equal(
    (await call("remove_saved", { name })).calories,
    initial.calories,
  );
  const limited = {
    authorization: "Bearer " + hash("targets:" + key).digest("hex"),
  };
  const fiber = { key: "fiber", amount: 25, direction: "min" };
  await request("/v1/today", { headers: limited }, 401);
  await request(
    "/v1/set_goals",
    { ...json({ calories: 100 }), headers: limited },
    401,
  );
  await request("/v1/set_target", { ...json(fiber), headers: widget }, 401);
  await request(
    "/v1/remove_target",
    { ...json({ key: "protein" }), headers: widget },
    401,
  );
  await request("/v1/log_meal", { ...json(food), headers: limited }, 401);
  const result = await (
    await request("/v1/set_target", { ...json(fiber), headers: limited })
  ).json();
  assert.ok(
    !("entries" in result) && result.targets.some((t) => t.key === "fiber"),
  );
  assert.equal(
    (
      await call("set_target", {
        key: "calories",
        direction: "min",
        amount: 2100,
      })
    ).goals.calorieDirection,
    "min",
  );
  assert.ok(
    (
      await call("set_target", {
        key: "saturatedFat",
        direction: "max",
        amount: 15,
      })
    ).targets.some((t) => t.key === "saturatedFat"),
  );
  const checkId = randomUUID();
  const check = await call("log_meal", {
    id: checkId,
    description: "Target test",
    serving: "portion",
    calories: 500,
    estimated: true,
    nutrients: { fiber: 25, saturatedFat: 13 },
  });
  assert.equal(check.targets.find((t) => t.key === "fiber").status, "met");
  assert.equal(
    check.targets.find((t) => t.key === "saturatedFat").status,
    "nearing",
  );
  const totals = await (
    await request("/v1/widget", { headers: widget })
  ).json();
  assert.deepEqual(totals.targets, check.targets);
  assert.ok(!("entries" in totals));
  await call("remove_meal", { id: checkId, revision: 1 });
  await call("remove_target", { key: "fiber" });
  await call("remove_target", { key: "saturatedFat" });
  await request("/v1/remove_target", {
    ...json({ key: "protein" }),
    headers: limited,
  });
  for (const [path, credential, source] of [
    ["/v1/widget", widget, "widget"],
    ["/v1/today", auth, "app"],
  ]) {
    const headers = { ...credential, "X-Today-Source": source };
    assert.equal((await (await request(path, { headers })).json()).goals, null);
    const modern = await (
      await request(path, { headers: { ...headers, "X-Today-Targets": "1" } })
    ).json();
    assert.equal(modern.goals.calories, 2100);
    assert.equal(modern.goals.proteinEnabled, false);
  }
  await call("set_goals", {
    calories: 2000,
    protein: 125,
    calorieDirection: "max",
  });
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await call("log_meal", food)).calories,
      initial.calories + 100,
    );
  const slots = await call("save_slot", {
    name: "Brunch",
    time: "10:30",
    remind: true,
  });
  const brunch = slots.slots.find((s) => s.name === "Brunch");
  const tagged = await call("attribute_meal", {
    id: food.id,
    revision: 1,
    slotId: brunch.id,
  });
  assert.equal(tagged.slots.find((s) => s.id === brunch.id).count, 1);
  const detached = await call("remove_slot", {
    id: brunch.id,
    revision: brunch.revision,
  });
  assert.equal(detached.entries.find((e) => e.id === food.id).slotId, null);
  const changed = await call("update_meal", {
    ...food,
    calories: 120,
    revision: 2,
  });
  assert.equal(changed.remaining.calories, 1880 - initial.calories);
  assert.equal(
    (await call("remove_meal", { id: food.id, revision: 3 })).calories,
    initial.calories,
  );
  const post = async (action, data, status = 200) =>
    request(
      "/v1/" + action,
      {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify(data),
      },
      status,
    );
  const meal = { ...food, id: randomUUID(), favorite: name };
  const logged = await (await post("log_meal", meal)).json();
  assert.ok(logged.saved.some((item) => item.name === name));
  await post("log_meal", meal);
  await post(
    "update_meal",
    { ...meal, revision: 2, favorite: "stale-" + id },
    409,
  );
  const edited = await (
    await post("update_meal", { ...meal, revision: 1, favorite: "new-" + id })
  ).json();
  assert.ok(edited.saved.some((item) => item.name === "new-" + id));
  assert.ok(!edited.saved.some((item) => item.name === "stale-" + id));
  await call("remove_meal", { id: meal.id, revision: 2 });
  await call("remove_saved", { name });
  await call("remove_saved", { name: "new-" + id });
  console.log("Local MCP goal, write, retry, edit and undo passed");
}

if (local) {
  const scoped = (scope) => ({
    Authorization: "Bearer " + hash(scope + ":" + key).digest("hex"),
    "X-Today-Source": "siri",
  });
  const logging = scoped("voice-log"),
    favorites = scoped("voice-favorite");
  const post = async (route, headers, body = {}, status = 200) =>
    request("/v1/" + route, { ...json(body), headers }, status);
  for (const denied of [widget, scoped("targets"), favorites]) {
    await post("voice_menu", denied, {}, 401);
    await post("voice_log", denied, {}, 401);
  }
  for (const denied of [logging, widget, scoped("targets")])
    await post("voice_favorite", denied, {}, 401);
  for (const headers of [logging, favorites]) {
    await request("/v1/today", { headers }, 401);
    await post("remove_saved", headers, {}, 401);
    await post("set_target", headers, {}, 401);
  }
  for (const headers of [logging, favorites])
    await post("voice_both", headers, {}, 401);
  const menu = async () => (await post("voice_menu", logging)).json();
  const { day } = await menu();
  const name = "Voice sample",
    food = {
      description: name,
      serving: "One",
      estimated: true,
      calories: 222,
      nutrients: { protein: 10 },
    };
  await post("voice_favorite", favorites, {
    action: "create",
    day,
    name,
    food,
  });
  const choices = await menu();
  assert.deepEqual(Object.keys(choices).sort(), ["day", "favorites", "slots"]);
  const { version } = choices.favorites.find((f) => f.name === name);
  const id = randomUUID(),
    saved = { name, version };
  const before = (
    await (await request("/v1/widget", { headers: widget })).json()
  ).calories;
  for (let i = 0; i < 2; i++) {
    const result = await (
      await post("voice_log", logging, { day, id, saved })
    ).json();
    assert.equal(result.calories, before + 222);
    assert.ok(
      !("entries" in result || "saved" in result || "pantry" in result),
    );
  }
  await post("voice_favorite", favorites, { day, action: "remove", saved });
  await post("voice_log", logging, { day, id, saved });
  await post("voice_log", logging, { day, id: randomUUID(), saved }, 409);
  await post(
    "voice_log",
    logging,
    { day, id: randomUUID(), food, favorite: "bad" },
    400,
  );
  await post("remove_meal", auth, { id, revision: 1 });
  const together = {
    Authorization:
      favorites.Authorization + "." + logging.Authorization.slice(7),
  };
  const both = { day, id: randomUUID(), food, action: "both", name };
  await post("voice_favorite", favorites, both, 400);
  await post("voice_both", together, both);
  await post("voice_both", together, both);
  await post("remove_meal", auth, { id: both.id, revision: 1 });
  await post("remove_saved", auth, { name });
  console.log("Siri scope, favorite and replay checks passed");
}
