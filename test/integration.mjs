import versions from "../worker/mcp-catalog.json" with { type: "json" };
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { serveApple } from "./apple.mjs";
// Local only: it needs a stand-in for Apple. Create .dev.vars with
// scripts/local-vars.mjs. Never point this at a deployed Worker.
const base = "http://localhost:8787";
// Sign-in budgets are hourly per network. A new documentation address for each
// run, and each person, keeps reruns against the same database independent.
let network;
const move = () =>
  (network =
    "2001:db8:" +
    randomUUID().slice(0, 4) +
    ":" +
    randomUUID().slice(0, 4) +
    "::1");
move();
const fetch = (url, options = {}) =>
  globalThis.fetch(url, {
    ...options,
    headers: { ...options.headers, "cf-connecting-ip": network },
  });
const { OPERATOR_KEY, APPLE_PRIVATE_KEY } = process.env;
assert.ok(OPERATOR_KEY?.length >= 32 && APPLE_PRIVATE_KEY);
const apple = await serveApple(APPLE_PRIVATE_KEY.replaceAll("\\n", "\n"));
const hash = (s) => createHash("sha256").update(s);
const as = (token) => ({ Authorization: "Bearer " + token });
const operator = as(OPERATOR_KEY);
async function request(path, options = {}, status = 200) {
  const r = await fetch(base + path, { redirect: "manual", ...options });
  assert.equal(r.status, status, path + " status " + r.status);
  return r;
}
const json = (body, headers = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const read = async (path, options, status) =>
  (await request(path, options, status)).json();
assert.deepEqual(await read("/health"), { service: "today", ready: true });
await request("/v1/today", {}, 401);
await request("/mcp", {}, 401);
// The old single-owner and GitHub entrances are gone.
await request("/callback?code=x&state=y", {}, 404);
await request("/v1/today", { headers: as("k".repeat(32)) }, 401);
await request("/operator/invites", {}, 401);
const invite = async (body = {}) =>
  (await read("/operator/invites", json(body, operator))).code;
const session = async (sub, extra, status) =>
  read("/v1/session", json(await apple.native(sub, extra)), status);
const sub = "ann-" + randomUUID(),
  other = "bob-" + randomUUID();
assert.equal((await session(sub, {}, 403)).code, "invite_required");
assert.equal(
  (await session(sub, { invite: "WRONG" }, 403)).code,
  "invite_invalid",
);
const code1 = await invite();
const ann = await session(sub, { invite: code1, firstName: "Ann" });
assert.equal(
  (await session(other, { invite: code1 }, 403)).code,
  "invite_invalid",
);
const bob = await session(other, { invite: await invite() });
const auth = as(ann.token),
  widget = as(ann.widget),
  limited = as(ann.targets),
  bobAuth = as(bob.token);
// The operator can issue invites but can't open a diary, and the reverse.
await request("/v1/today", { headers: operator }, 401);
await request("/operator/diagnostics", { headers: auth }, 401);
const initial = await read("/v1/today", { headers: auth });
assert.equal(initial.chatEnabled, false);
assert.match(
  (await read("/v1/chat", json({ message: "hi" }, auth), 409)).error,
  /turned off/,
);
await request("/v1/today", { headers: widget }, 401);
await request("/v1/account", { headers: widget }, 401);
await request("/v1/push", { method: "POST", headers: widget, body: "{}" }, 401);
{
  // Keep the high-volume diary scenario on its own rate-limit bucket.
  const widget = as(bob.widget),
    auth = bobAuth;
  const measured = async (path, headers, source) => {
    const response = await request(path, {
      headers: {
        ...headers,
        "X-Today-Source": source,
        "X-Today-Receipt": "1",
      },
    });
    if (source === "widget")
      assert.equal(response.headers.get("X-Today-Receipt"), "supported");
    if (source === "widget") assert.ok(!("entries" in (await response.json())));
    return response.headers.get("X-Today-Request-Id");
  };
  const requestId = await measured("/v1/widget", widget, "widget");
  const appId = await measured("/v1/today", auth, "app");
  const receipt = {
    requestId,
    source: "widget",
    result: "timeline",
    ms: 320,
    at: Date.now(),
  };
  const endpoint = "/v1/widget";
  const report = { ...widget, "X-Today-Receipt": "report" };
  await request(endpoint, json(receipt), 401);
  await request("/v1/diagnostics", { headers: widget }, 401);
  await request(endpoint, json({ ...receipt, result: "decoded" }, report), 400);
  await request(
    endpoint,
    json({ ...receipt, extra: "x".repeat(600) }, report),
    413,
  );
  await request(
    endpoint,
    json(
      { ...receipt, result: "cached" },
      { ...as(ann.widget), "X-Today-Receipt": "report" },
    ),
  );
  assert.deepEqual(await read(endpoint, json(receipt, report)), { ok: true });
  await request(
    "/v1/diagnostics",
    json(
      {
        events: [
          { ...receipt, source: "app", requestId: appId, result: "decoded" },
        ],
      },
      auth,
    ),
  );
  const { events } = await read("/v1/diagnostics", { headers: auth });
  assert.equal(events.find((e) => e.id === requestId).clientResult, "timeline");
  assert.equal(events.find((e) => e.id === appId).clientMs, 320);
  console.log(
    "Widget timeline and app receipts matched authenticated requests",
  );
}
console.log("Invites, Apple sign-in and limited credentials passed");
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
await streamedPost("/v1/welcome_goals", "{}".padEnd(1025), 413);
for (const headers of [limited, widget])
  await request("/v1/welcome_goals", json({ calories: 2000 }, headers), 401);
await streamedPost("/v1/set_goals", "{}".padEnd(16001), 413);
const removal = JSON.stringify({ installation: randomUUID(), token: null });
await streamedPost("/v1/push", removal.padEnd(1025), 413);
await streamedPost("/v1/push", removal.padEnd(1024), 200);
console.log("Streamed body limit passed");
const redirect_uri = "http://127.0.0.1:9031/callback";
const resource = base + "/mcp";
const cookies = (r) =>
  r.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");
// What someone does on the web pages, up to the page that asks for permission.
async function ask(client_id, scope, verifier = randomUUID(), tries = "") {
  const qs = new URLSearchParams({
    response_type: "code",
    redirect_uri,
    client_id,
    state: randomUUID(),
    resource,
    code_challenge_method: "S256",
    code_challenge: hash(verifier).digest("base64url"),
    scope,
  });
  const page = await request("/authorize?" + qs + tries);
  const html = await page.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  const client = html.match(/name="client" value="([^"]+)"/)?.[1];
  const form = (headers, decision = "allow") => ({
    method: "POST",
    headers: { origin: base, ...headers },
    body: new URLSearchParams({ handle, client, decision }),
  });
  return { state: qs.get("state"), cookie: cookies(page), html, form };
}
const newClient = () =>
  read(
    "/oauth/register",
    json({
      client_name: "Today integration check",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
    201,
  );
const says = async (response, words) =>
  assert.match(await response.text(), words);
async function connect(
  person,
  scope = "diary:read diary:write offline_access",
  client,
  approved = async () => {},
  tries,
) {
  move();
  const { client_id } = client ?? (await newClient());
  const verifier = hash(randomUUID()).digest("base64url");
  const { state, cookie, html, form } = await ask(
    client_id,
    scope,
    verifier,
    tries,
  );
  assert.match(
    html,
    scope.includes("diary:write")
      ? /can see and change all of these/
      : /can’t change anything/,
    "consent describes the access",
  );
  assert.ok(!/owner key|GitHub/i.test(html));
  // Without this browser's cookie, a sign-in that still waits belongs to another one.
  await says(await request("/authorize", form({}), 400), /Finish where you/);
  const toApple = await request("/authorize", form({ cookie }), 302);
  const target = new URL(toApple.headers.get("location"));
  assert.equal(target.searchParams.get("scope"), null);
  const back = new URL(
    (await apple.handle(target.href, { sub: person })).headers.get("location"),
  );
  const path = back.pathname + back.search;
  // Another browser can't finish this sign-in.
  await says(await request(path, {}, 400), /Finish where you started/);
  const response = await fetch(base + path, {
    headers: { cookie: cookies(toApple) },
    redirect: "manual",
  });
  if (response.status !== 302) return { response };
  // The sign-in is over, with or without its cookie.
  for (const headers of [{ cookie: cookies(toApple) }, {}])
    await says(await request(path, { headers }, 400), /link has expired/);
  const callback = new URL(response.headers.get("location"));
  assert.equal(callback.searchParams.get("state"), state);
  await approved();
  const token = await read("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      code: callback.searchParams.get("code"),
      redirect_uri,
      resource,
      code_verifier: verifier,
    }),
  });
  assert.ok(token.access_token);
  return { ...token, client_id };
}
assert.equal(
  (await read("/.well-known/oauth-protected-resource/mcp")).resource_name,
  "nackly",
);
const stranger = "stranger-" + randomUUID();
const refused = await connect(stranger);
assert.equal(refused.response.status, 403);
assert.match(await refused.response.text(), /Start on your iPhone first/);
const token = await connect(sub);
// A registration that arrives for an early page's last try, whose count stays in the address.
const late = await connect(
  sub,
  undefined,
  undefined,
  undefined,
  "&today_try=2",
);
assert.ok(late.access_token);
{
  move();
  const { client_id } = await newClient();
  const refusal = (response, state) => {
    const [seconds, href] = response.headers.get("refresh").split(";url=");
    assert.equal(seconds, "2");
    const back = new URL(href);
    assert.equal(back.origin + back.pathname, redirect_uri);
    assert.equal(back.searchParams.get("error"), "access_denied");
    assert.equal(back.searchParams.get("state"), state);
  };
  const cancelled = /Nothing was connected.*Today integration check/;
  // Cancelled at Today.
  const first = await ask(client_id, "diary:read");
  const deny = first.form({ cookie: first.cookie }, "deny");
  const denied = await request("/authorize", deny);
  refusal(denied, first.state);
  await says(denied, cancelled);
  await says(await request("/authorize", deny, 400), /link has expired/);
  // Cancelled at Apple.
  const second = await ask(client_id, "diary:read");
  const toApple = await request(
    "/authorize",
    second.form({ cookie: second.cookie }),
    302,
  );
  const { searchParams } = new URL(toApple.headers.get("location"));
  const back = await request(
    "/apple/callback?error=user_cancelled_authorize&state=" +
      searchParams.get("state"),
    { headers: { cookie: cookies(toApple) } },
  );
  refusal(back, second.state);
  await says(back, cancelled);
  // Another site can't answer for the person.
  const forged = second.form({ origin: "https://evil.example" });
  await request("/authorize", forged, 403);
  // A registration that hasn't arrived: two more tries by itself, then it stops.
  const asked = new URLSearchParams({
    response_type: "code",
    redirect_uri,
    client_id: "not-here-yet",
    state: "a b",
    resource,
    code_challenge_method: "S256",
    code_challenge: "a".repeat(43),
    scope: "diary:read offline_access",
  });
  let path = "/authorize?" + asked;
  for (const n of ["1", "2"]) {
    const early = await request(path, {}, 400);
    assert.deepEqual(early.headers.getSetCookie(), []);
    // The button repeats this try instead of using up the next.
    const html = await early.text();
    assert.match(html, /One moment/);
    assert.ok(html.includes(`href="${path.replaceAll("&", "&#38;")}"`));
    const [seconds, next] = early.headers.get("refresh").split(";url=");
    // Both together outlast the minute a registration can take.
    assert.ok(seconds * 2 > 60);
    path = next;
    // Everything the client asked for is still there.
    const again = new URL(path, base).searchParams;
    assert.equal(again.get("today_try"), n);
    again.delete("today_try");
    assert.deepEqual([...again], [...asked]);
  }
  const last = await request(path, {}, 400);
  assert.equal(last.headers.get("refresh"), null);
  await says(last, /doesn’t know this app/);
  // Then the person is asked to wait.
  for (let n = 0; n < 30; n++) {
    const page = await fetch(base + "/authorize?client_id=x");
    if (page.status === 429) {
      await says(page, /Wait an hour/);
      break;
    }
    assert.ok(n < 20, "opening the page has an hourly limit");
  }
  // Each failure has its own label in the records.
  const { events } = await read("/operator/diagnostics", { headers: operator });
  const seen = new Set(events.map((e) => e.operation));
  for (const name of [
    "authorize_browser",
    "authorize_expired",
    "authorize_unknown",
    "callback_browser",
    "callback_expired",
  ])
    assert.ok(seen.has(name), name + " is recorded");
  console.log(
    "Cancelled, late, early and misplaced sign-ins explain themselves",
  );
}
async function rpc(method, params, bearer = token.access_token, status = 200) {
  const data = json({ jsonrpc: "2.0", id: 1, method, params });
  const response = await request(
    "/mcp",
    {
      ...data,
      headers: {
        ...data.headers,
        Authorization: "Bearer " + bearer,
        Accept: "application/json, text/event-stream",
      },
    },
    status,
  );
  const text = await response.text();
  if (status !== 200) return text;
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
const listing = (await rpc("tools/list", {})).tools;
const tools = listing.map((t) => t.name);
const narrowed = await read("/oauth/token", {
  method: "POST",
  body: new URLSearchParams({
    grant_type: "refresh_token",
    client_id: token.client_id,
    refresh_token: token.refresh_token,
    scope: "diary:write",
  }),
});
await rpc("tools/list", {}, narrowed.access_token, 403);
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
{
  // What a client sees over the wire: slots, separate foods and every nutrient.
  const schema = (name) => listing.find((t) => t.name === name).inputSchema;
  assert.ok(schema("attribute_meal").required.includes("slotId"));
  for (const name of [
    "log_meal",
    "log_items",
    "log_saved",
    "update_meal",
    "save_items",
  ]) {
    assert.ok(schema(name).properties.slotId, name);
    assert.ok(!schema(name).required.includes("slotId"), name);
  }
  for (const food of [
    schema("log_meal"),
    schema("save_meal"),
    schema("update_meal"),
    schema("log_items").properties.items.items,
    schema("save_items").properties.items.items,
  ])
    assert.ok(food.properties.nutrients.properties.saturatedFat);
}
const call = async (name, args = {}) =>
  (await rpc("tools/call", { name, arguments: args })).structuredContent;
const summary = await call("get_today");
assert.equal(summary.calories, initial.calories);
assert.deepEqual(summary.mcpCatalog.tools, [...tools].sort());
assert.match(summary.mcpCatalog.version, /^[0-9a-f]{16}$/);
assert.equal(summary.mcpCatalog.version, versions.write);
assert.ok(!("mcpCatalog" in initial));
console.log("OAuth PKCE, MCP initialization, meal tools and diary read passed");
{
  await request("/v1/diagnostics", {}, 401);
  await request("/v1/diagnostics", { headers: widget }, 401);
  const fail = await rpc("tools/call", {
    name: "log_saved",
    arguments: { name: "sensitive-unknown-" + randomUUID(), id: randomUUID() },
  });
  assert.ok(fail.isError);
  const ref = fail.content[0].text.match(/Ref ([0-9a-f]{8})/)[1];
  const goal = await rpc("tools/call", {
    name: "set_target",
    arguments: { key: "vitaminD", amount: 20, unit: "kcal", direction: "min" },
  });
  const goalRef = goal.content[0].text.match(/Ref ([0-9a-f]{8})/)[1];
  const body = json({
    events: [
      { source: "watch", operation: "sync", status: 503, at: Date.now() },
    ],
  });
  await request("/v1/diagnostics", {
    ...body,
    headers: { ...body.headers, ...auth },
  });
  const events = async (headers = auth) =>
    (await read("/v1/diagnostics", { headers })).events;
  let rows = await events();
  for (
    let i = 0;
    i < 10 &&
    ![ref, goalRef].every((r) => rows.some((e) => e.id.startsWith(r)));
    i++
  ) {
    await new Promise((r) => setTimeout(r, 100));
    rows = await events();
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
        e.id.startsWith(goalRef) &&
        e.operation === "set_target" &&
        e.status === 400,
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
  assert.ok(!(await events(bobAuth)).some((e) => e.id.startsWith(ref)));
  console.log("Private diagnostics and tool conflict correlation passed");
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
  const missingUnit = await rpc("tools/call", {
    name: "log_meal",
    arguments: { ...food, serving: "2" },
  });
  assert.ok(missingUnit.isError);
  assert.match(missingUnit.content[0].text, /1 slice, 2 pieces/);
  {
    // The app sends an amount and its reference. Bob's, as Ann is near her rate limit.
    const eggs = (amount, calories, protein) => ({
      description: "Eggs",
      serving: amount + " eggs",
      calories,
      nutrients: { protein },
      estimated: false,
      portion: {
        unit: "egg",
        amount,
        reference: { amount: 2, calories: 140, nutrients: { protein: 12 } },
      },
    });
    const id = randomUUID();
    const post = (action, body, status) =>
      read("/v1/" + action, json(body, bobAuth), status);
    const before = await read("/v1/today", { headers: bobAuth });
    assert.equal(before.portions, true);
    await post("log_meal", { ...eggs(2, 140, 12), id });
    await post("update_meal", { ...eggs(3, 140, 12), id, revision: 1 }, 400);
    const after = await post("update_meal", {
      ...eggs(2.5, 175, 15),
      id,
      revision: 1,
    });
    assert.equal(after.calories, before.calories + 175);
    const own = (day) => day.entries.find((e) => e.id === id);
    assert.deepEqual(own(after).portion, eggs(2.5, 175, 15).portion);
    await post("remove_meal", { id, revision: 2 });
    console.log("Amount changes over the app route passed");
  }
  await call("save_pantry", { name, ...portion, available: true });
  assert.ok(Array.isArray((await call("suggest_pantry")).suggestions));
  await call("remove_pantry", { name });
  await call("save_meal", { name, ...portion });
  assert.equal(
    (await call("remove_saved", { name })).calories,
    initial.calories,
  );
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
  const input = (name) =>
    listing.find((tool) => tool.name === name).inputSchema;
  const goalSchema = input("set_goals");
  assert.deepEqual(goalSchema.required, ["calories"]);
  const target = goalSchema.properties.targets.items;
  assert.deepEqual(Object.keys(target.properties).sort(), [
    "amount",
    "direction",
    "key",
    "pinned",
  ]);
  assert.ok(target.properties.key.enum.includes("vitaminD"));
  assert.deepEqual(input("remove_target").required, ["key"]);
  assert.deepEqual(
    input("remove_target").properties.key.enum,
    target.properties.key.enum,
  );
  assert.ok(!target.properties.key.enum.includes("calories"));
  const units = listing.find((t) => t.name === "set_target").inputSchema
    .properties;
  assert.ok(
    units.key.enum.includes("vitaminD") &&
      ["ug", "\u03bcg"].every((unit) => units.unit.enum.includes(unit)),
  );
  assert.ok(
    "vitaminD" in
      listing.find((t) => t.name === "log_meal").inputSchema.properties
        .nutrients.properties,
  );
  const kept = (d) => [
    d.goals.calories,
    d.targets.filter((t) => t.key !== "vitaminD").map((t) => [t.key, t.amount]),
  ];
  const start = await call("get_today");
  const before = kept(start);
  // A goal it can't set comes back with what to change, and leaves the goals alone.
  for (const [goal, problem] of [
    [
      { key: "vitaminD", amount: 20, unit: "kcal" },
      /^unit must be g, mg or µg/,
    ],
    [{ key: "calories", amount: 2000, unit: "g" }, /^unit must be kcal/],
    [{ key: "calories", amount: 1999.5 }, /^amount must be a whole number/],
    [{ key: "calories", amount: 60000 }, /^amount must be .* 1 to 50000/],
  ]) {
    const { isError, content } = await rpc("tools/call", {
      name: "set_target",
      arguments: { ...goal, direction: "max" },
    });
    assert.ok(isError);
    assert.match(content[0].text, problem);
  }
  const { goals, targets } = await call("get_today");
  assert.deepEqual([goals, targets], [start.goals, start.targets]);
  assert.deepEqual(
    await read(
      "/v1/set_target",
      json({ key: "calories", amount: 1999.5, direction: "max" }, auth),
      400,
    ),
    { error: "Check the fields and portion amounts." },
  );
  const vitamin = await call("set_target", {
    key: "vitaminD",
    direction: "min",
    amount: 20,
    unit: "\u03bcg",
  });
  assert.equal(vitamin.targets.find((t) => t.key === "vitaminD").amount, 20);
  assert.deepEqual(kept(vitamin), before);
  const removed = await call("remove_target", { key: "vitaminD" });
  assert.ok(!removed.targets.some((t) => t.key === "vitaminD"));
  assert.deepEqual(kept(removed), before);
  const checkId = randomUUID();
  const check = await call("log_meal", {
    id: checkId,
    description: "Target test",
    serving: "1 small scoop",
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
  assert.equal(totals.hasEntries, true);
  assert.deepEqual(totals.missingSlots, []);
  assert.ok(!("entries" in totals));
  // A widget that takes pushes posts its token and gets the same totals back.
  const posted = await read(
    "/v1/widget",
    json({ token: "ab".repeat(32) }, widget),
  );
  assert.deepEqual({ ...posted, asOf: "" }, { ...totals, asOf: "" });
  await read("/v1/widget", json({ token: null }, widget));
  const fallback = await read(
    "/v1/widget",
    json({ token: "../other" }, widget),
  );
  assert.deepEqual(fallback.targets, totals.targets);
  let recorded = false;
  for (let i = 0; i < 10 && !recorded; i++) {
    const { events } = await read("/v1/diagnostics", { headers: auth });
    recorded = events.some(
      (e) => e.operation === "registration_invalid" && e.status === 400,
    );
    if (!recorded) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(recorded);
  await request("/v1/widget", json({ token: "ab".repeat(600) }, widget), 413);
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
  const setup = await read(
    "/v1/welcome_goals",
    json({ calories: 2000, protein: 110 }, auth),
  );
  assert.equal(setup.goals.calories, 2000);
  assert.equal(setup.goals.protein, 110);
  const updated = await read(
    "/v1/welcome_goals",
    json({ wake: "06:00", protein: null }, auth),
  );
  assert.equal(updated.goals.calories, 2000);
  assert.equal(updated.goals.wake, "06:00");
  assert.equal(updated.goals.proteinEnabled, false);
  assert.equal((await read("/v1/today", { headers: bobAuth })).goals, null);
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
  // Three foods, one request, a lost reply, then the same three as a regular.
  const food3 = ["Cereal", "Banana", "Almond milk"].map((description, i) => ({
    description,
    serving: "1 portion",
    calories: 100 + i,
    nutrients: { fiber: i, protein: 1.5 },
    estimated: true,
  }));
  const breakfast = { id: randomUUID(), slotId: "breakfast", items: food3 };
  const undo = async (list) => {
    for (const e of list)
      await call("remove_meal", { id: e.id, revision: e.revision });
  };
  await call("log_items", breakfast);
  const three = await call("log_items", breakfast);
  assert.equal(three.calories, initial.calories + 303);
  assert.deepEqual(
    three.logged.map((e) => [e.description, e.slotId, e.nutrients.fiber]),
    food3.map((f) => [f.description, "breakfast", f.nutrients.fiber]),
  );
  await undo(three.logged);
  const usual = { name: "Usual " + id, slotId: "breakfast", items: food3 };
  assert.equal((await call("save_items", usual)).calories, initial.calories);
  // MCP clients may copy the returned item list unchanged into either tool.
  const copy = (await call("get_today")).saved.find(
    (r) => r.name === usual.name,
  ).items;
  assert.ok(copy.every((item) => !("protein" in item)));
  assert.equal(
    (await call("save_items", { ...usual, items: copy })).calories,
    initial.calories,
  );
  const replayed = await call("log_items", {
    id: randomUUID(),
    slotId: null,
    items: copy,
  });
  assert.equal(replayed.logged.length, 3);
  await undo(replayed.logged);
  const again = { name: usual.name, id: randomUUID() };
  await call("log_saved", again);
  const expanded = await call("log_saved", again);
  assert.equal(expanded.calories, initial.calories + 303);
  assert.equal(expanded.logged.length, 3);
  assert.ok(expanded.logged.every((e) => e.slotId === "breakfast"));
  await post("save_meal", { ...portion, name: usual.name }, 409);
  const clash = await rpc("tools/call", {
    name: "log_items",
    arguments: { ...breakfast, id: expanded.logged[0].id },
  });
  assert.ok(clash.isError);
  await undo(expanded.logged);
  await call("remove_saved", { name: usual.name });
  // Long labels in any script fit. Oversized bodies are still refused.
  const wide = food3
    .concat(food3, food3, food3, food3, food3, food3)
    .slice(0, 20);
  const label = "界".repeat(160);
  const large = {
    id: randomUUID(),
    slotId: null,
    items: wide.map((f) => ({ ...f, description: label, serving: label })),
  };
  // Bob, because Ann is close to the limit of 120 requests a minute.
  const bobBefore = await read("/v1/today", { headers: bobAuth });
  const { logged: filled } = await read("/v1/log_items", json(large, bobAuth));
  assert.equal(filled.length, 20);
  for (const e of filled)
    await read(
      "/v1/remove_meal",
      json({ id: e.id, revision: e.revision }, bobAuth),
    );
  await request(
    "/v1/log_items",
    json({ ...large, padding: "x".repeat(64000) }, bobAuth),
    413,
  );
  assert.equal(
    (await read("/v1/today", { headers: bobAuth })).calories,
    bobBefore.calories,
  );
  assert.equal((await call("get_today")).calories, initial.calories);
  // A client with an older tool list omits slotId, and so does one that wasn't
  // told a slot. "Now" is the closest slot, and its name wins a tie.
  const { zone } = await read("/v1/account", { headers: auth });
  const eaten = new Date();
  const time = eaten.toLocaleTimeString("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const now = (
    await call("save_slot", { name: "A now slot", time, remind: false })
  ).slots.find((s) => s.name === "A now slot");
  for (const [choice, expected] of [
    [{}, now.id],
    [{ slotId: "dinner" }, "dinner"],
    [{ slotId: null }, null],
  ]) {
    const meal = { ...food, id: randomUUID(), eaten, ...choice };
    assert.equal((await call("log_meal", meal)).logged[0].slotId, expected);
    await call("remove_meal", { id: meal.id, revision: 1 });
  }
  // The app leaves it out to mean No slot.
  const unassigned = { ...food, id: randomUUID() };
  const fromApp = await read("/v1/log_meal", json(unassigned, auth));
  assert.equal(
    fromApp.entries.find((e) => e.id === unassigned.id).slotId,
    null,
  );
  await call("remove_meal", { id: unassigned.id, revision: 1 });
  await call("remove_slot", { id: now.id, revision: now.revision });
  // A form left open past midnight saves its meal on the day before. Chat can't.
  const late = {
    ...food,
    id: randomUUID(),
    eaten: new Date(Date.now() - 86400000),
  };
  const refused = await rpc("tools/call", {
    name: "log_meal",
    arguments: late,
  });
  assert.ok(refused.isError);
  assert.match(refused.content[0].text, /Only meals from today/);
  const saved = await read("/v1/log_meal", json(late, auth));
  assert.ok(!saved.entries.some((e) => e.id === late.id));
  console.log("Local MCP goal, write, retry, edit and undo passed");
}
{
  const logging = as(ann.log),
    favorites = as(ann.favorite);
  const post = async (route, headers, body = {}, status = 200) =>
    request("/v1/" + route, { ...json(body), headers }, status);
  for (const denied of [widget, limited, favorites]) {
    await post("voice_menu", denied, {}, 401);
    await post("voice_log", denied, {}, 401);
  }
  for (const denied of [logging, widget, limited])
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
  const otherMenu = await (await post("voice_menu", as(bob.log))).json();
  assert.ok(!otherMenu.favorites.some((f) => f.name === name));
  await post("voice_both", as(ann.favorite + "." + bob.log), {}, 401);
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
  {
    // Edited after Siri read it out: the person confirmed something else.
    // Bob, because Ann is close to the request limit here.
    const siri = as(bob.log);
    const edited = "Voice edited";
    const save = (calories) =>
      post("save_meal", bobAuth, {
        ...food,
        name: edited,
        protein: 10,
        calories,
      });
    await save(100);
    const read = await (await post("voice_menu", siri)).json();
    const { version } = read.favorites.find((f) => f.name === edited);
    await save(900);
    await post(
      "voice_log",
      siri,
      { day: read.day, id: randomUUID(), saved: { name: edited, version } },
      409,
    );
    await post("remove_saved", bobAuth, { name: edited });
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
{
  // A second person sees none of it, through REST, OAuth or a key.
  const meal = {
    id: "shared-" + randomUUID(),
    description: "Private soup",
    serving: "1 bowl",
    calories: 321,
    estimated: true,
  };
  await call("log_meal", meal);
  const theirs = await connect(other);
  const text = async (method, params, bearer) =>
    JSON.stringify(await rpc(method, params, bearer));
  const today = { name: "get_today", arguments: {} };
  const make = async (write, headers = bobAuth) =>
    read(
      "/v1/create_key",
      json({ name: write ? "Writer" : "Reader", write, days: 30 }, headers),
    );
  const writer = await make(true),
    reader = await make(false);
  for (const bearer of [theirs.access_token, writer.key, reader.key])
    assert.ok(
      !(await text("tools/call", today, bearer)).includes("Private soup"),
    );
  for (const path of ["/v1/today", "/v1/changes?after=0"])
    assert.ok(
      !(await (await request(path, { headers: bobAuth })).text()).includes(
        "Private soup",
      ),
    );
  const removal = {
    name: "remove_meal",
    arguments: { id: meal.id, revision: 1 },
  };
  assert.ok((await rpc("tools/call", removal, writer.key)).isError);
  // Bob can reuse the id for his own meal without touching Ann's.
  const same = await rpc(
    "tools/call",
    { name: "log_meal", arguments: { ...meal, calories: 1 } },
    writer.key,
  );
  assert.equal(same.structuredContent.calories, 1);
  assert.equal(
    (await read("/v1/today", { headers: auth })).calories,
    initial.calories + 321,
  );
  // Read-only access lists and runs only the tools that read.
  const names = async (bearer) =>
    (await rpc("tools/list", {}, bearer)).tools.map((t) => t.name).sort();
  // An approval isn't a connection until the client finishes, and its 30 days
  // start then.
  let finishing;
  const connections = async () =>
    (await read("/v1/account", { headers: bobAuth })).access.filter(
      (a) => a.kind === "connection",
    );
  const before = (await connections()).map((a) => a.id);
  const readonly = await connect(
    other,
    "diary:read offline_access",
    undefined,
    async () => {
      assert.deepEqual(
        (await connections()).map((a) => a.id),
        before,
        "an unfinished approval isn't listed",
      );
      finishing = Date.now();
    },
  );
  const made = (await connections()).find((a) => !before.includes(a.id));
  assert.ok(made.createdAt >= finishing, "dates start at the exchange");
  assert.equal(made.usedAt, made.createdAt);
  for (const bearer of [reader.key, readonly.access_token]) {
    const allowed = await names(bearer);
    assert.deepEqual(allowed, ["get_today", "suggest_pantry"]);
    const { mcpCatalog } = (await rpc("tools/call", today, bearer))
      .structuredContent;
    assert.deepEqual(mcpCatalog.tools, allowed);
    assert.equal(mcpCatalog.version, versions.read);
    assert.notEqual(mcpCatalog.version, summary.mcpCatalog.version);
    const attempt = await fetch(base + "/mcp", {
      ...json(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "log_meal",
            arguments: { ...meal, id: randomUUID() },
          },
        },
        { ...as(bearer), Accept: "application/json, text/event-stream" },
      ),
    });
    await attempt.text();
  }
  assert.equal((await read("/v1/today", { headers: bobAuth })).calories, 1);
  {
    // A chat can turn activity on. Only the app can say how much there was.
    await read("/v1/set_goals", json({ calories: 1800 }, bobAuth));
    const level = {
      name: "set_activity",
      arguments: { level: "standard", calories: 1800 },
    };
    await rpc("tools/call", level, writer.key);
    const { tools } = await rpc("tools/list", {}, writer.key);
    assert.ok(!tools.some((t) => t.name === "activity"));
    const tool = tools.find((t) => t.name === "set_activity");
    assert.equal(tool.annotations.destructiveHint, true);
    const now = await read("/v1/today", { headers: bobAuth });
    const { id } = now.activity;
    const reading = { moving: 600, other: 200 };
    const total = { id, day: now.day, zone: now.zone, reading };
    for (const token of [bob.widget, bob.log, bob.favorite, writer.key])
      await request("/v1/activity", json(total, as(token)), 401);
    const sent = await read("/v1/activity", json(total, bobAuth));
    assert.deepEqual(sent.activity, {
      id,
      level: "standard",
      calories: 640,
      goal: 2440,
    });
    const chat = (await rpc("tools/call", today, writer.key)).structuredContent;
    assert.deepEqual(
      [chat.goals.calories, chat.activity.goal, chat.remaining.calories],
      [1800, 2440, 2439],
    );
    const shown = await read("/v1/widget", { headers: as(bob.widget) });
    assert.deepEqual([shown.goals.calories, shown.goals.activity], [2440, 640]);
    assert.ok(!("activity" in shown));
    const more = { ...total, reading: { moving: 600, other: 320 } };
    // The hourly update has only Siri's key for goals, and gets the day's total back.
    const hourly = await read("/v1/activity", json(more, as(bob.targets)));
    assert.equal(hourly.goals.calories, 2500);
    assert.ok(!("entries" in hourly) && !("activity" in hourly));
    await read("/v1/activity", json(total, bobAuth));
    // Turned off from chat. The phone has to hear that, or it would keep sending.
    await read("/v1/set_activity", json({ level: "off" }, bobAuth));
    await request("/v1/activity", json(more, as(bob.targets)), 409);
    // On again is a new choice, which a phone that slept through it hasn't made.
    const again = await read(
      "/v1/set_activity",
      json({ level: "standard", calories: 1800 }, bobAuth),
    );
    await request("/v1/activity", json(more, as(bob.targets)), 409);
    const fresh = { ...total, id: again.activity.id };
    await read("/v1/activity", json(fresh, bobAuth));
    // Siri changes the base, and hears the day's total.
    const target = { key: "calories", amount: 1700, direction: "max" };
    const siri = await read("/v1/set_target", json(target, as(bob.targets)));
    assert.equal(siri.goals.calories, 2340);
  }
  // Keys stay out of the private API, and app tokens stay out of MCP.
  for (const path of ["/v1/today", "/v1/account", "/v1/diagnostics"])
    await request(path, { headers: as(writer.key) }, 401);
  await request("/v1/create_key", json({}, as(writer.key)), 401);
  await request("/operator/invites", { headers: as(writer.key) }, 401);
  for (const bearer of [
    bob.token,
    bob.widget,
    bob.targets,
    bob.log,
    bob.favorite,
  ])
    await rpc("tools/list", {}, bearer, 401);
  console.log("Two people, OAuth and keys stay separate and scoped");

  // Revocation holds on the very next request.
  const access = async (headers) =>
    (await read("/v1/account", { headers })).access;
  const revoke = (id, headers = bobAuth) =>
    read("/v1/revoke_access", json({ id }, headers));
  const mine = (await access(auth)).find((a) => a.kind === "connection");
  assert.equal(mine.expiresAt, mine.createdAt + 30 * 86400000);
  await revoke(mine.id);
  await rpc("tools/list", {});
  await revoke(writer.id);
  await rpc("tools/list", {}, writer.key, 401);
  // Reconnecting from the same client replaces its earlier approval.
  const again = await connect(other, undefined, theirs);
  await rpc("tools/list", {}, theirs.access_token, 401);
  const list = (await access(bobAuth)).filter((a) => a.kind === "connection");
  assert.equal(list.length, 2);
  for (const { id } of list) await revoke(id);
  await rpc("tools/list", {}, again.access_token, 401);
  await rpc("tools/list", {}, readonly.access_token, 401);
  const refresh = () =>
    fetch(base + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: again.client_id,
        refresh_token: again.refresh_token,
        resource,
      }),
    });
  let ended = await refresh();
  for (let i = 0; i < 10 && ended.ok; i++) {
    await new Promise((r) => setTimeout(r, 200));
    ended = await refresh();
  }
  assert.equal((await ended.json()).error, "invalid_grant");

  const second = await session(other);
  await request(
    "/v1/voice_both",
    json({}, as(bob.favorite + "." + second.log)),
    401,
  );
  await read("/v1/sign_out", json({}, as(second.token)));
  await request("/v1/voice_menu", json({}, as(second.log)), 401);
  await request("/v1/voice_favorite", json({}, as(second.favorite)), 401);
  for (const [path, token] of [
    ["/v1/today", second.token],
    ["/v1/widget", second.widget],
  ])
    await request(path, { headers: as(token) }, 401);
  await request("/v1/today", { headers: bobAuth });

  const profile = await read(
    "/v1/profile",
    json({ zone: "Pacific/Kiritimati", firstName: "Bob" }, bobAuth),
  );
  assert.equal(profile.zone, "Pacific/Kiritimati");
  assert.equal(profile.firstName, "Bob");
  const last = await connect(other);
  await request("/v1/delete_account", json({}, bobAuth), 400);
  await read(
    "/v1/delete_account",
    json({ confirm: "delete my account" }, bobAuth),
  );
  await request("/v1/today", { headers: bobAuth }, 401);
  await request("/v1/widget", { headers: as(bob.widget) }, 401);
  await rpc("tools/list", {}, reader.key, 401);
  await rpc("tools/list", {}, last.access_token, 401);
  assert.equal((await session(other, {}, 403)).code, "invite_required");
  for (let i = 0; i < 20 && apple.revoked.length < 3; i++)
    await new Promise((r) => setTimeout(r, 100));
  // Include the refused web exchange that never attached to a diary.
  assert.deepEqual(
    apple.revoked.map(([, t]) => apple.tokens.get(t)).sort(),
    [stranger, other, other].sort(),
  );
  assert.equal(
    (await read("/v1/today", { headers: auth })).calories,
    initial.calories + 321,
  );
  await read(
    "/v1/delete_account",
    json({ confirm: "delete my account" }, auth),
  );
  console.log("Revocation, sign-out and account deletion passed");
}
// Guessing at sign-in is cut off per address, without affecting signed-in use.
const statuses = [];
for (let i = 0; i < 40; i++)
  statuses.push((await fetch(base + "/v1/session", json({}))).status);
assert.equal(statuses[0], 400);
assert.equal(statuses.at(-1), 429);
const register = async () =>
  (
    await fetch(
      base + "/oauth/register",
      json({
        client_name: "Flood",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
      }),
    )
  ).status;
move();
const flood = [];
for (let i = 0; i < 14; i++) flood.push(await register());
assert.deepEqual(flood, [...Array(12).fill(201), 429, 429]);
move();
assert.equal(await register(), 201, "another network is unaffected");
console.log("Sign-in rate limit passed");
apple.close();
