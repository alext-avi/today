// One Worker on two addresses, as during a move to a new one.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { fakeApple } from "./apple.mjs";
import { database } from "./database.mjs";
import { account, invites, signIn } from "../worker/accounts.ts";
import { authenticate } from "../worker/credentials.ts";
// Platform modules that Node doesn't have. Reaching the tools is enough here.
const platform = new Map([
  ["cloudflare:workers", "export class WorkerEntrypoint {}"],
  [
    "agents/mcp/server",
    "export const createMcpHandler = () => async () => new Response('tools')",
  ],
]);
const hooks = registerHooks({
  resolve: (name, context, next) =>
    platform.has(name)
      ? {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(platform.get(name)),
        }
      : next(name, context),
});
const { default: worker } = await import("../worker/index.ts");
hooks.deregister();
const first = "https://today.test",
  second = "https://food.example";
// The Worker keeps Apple's public keys between requests, so all tests share these.
const apple = await fakeApple();
function store() {
  const items = new Map();
  const read = (key, type) => {
    const value = items.get(key)?.value ?? null;
    return value && (type?.type ?? type) === "json" ? JSON.parse(value) : value;
  };
  return {
    get: async (key, type) => read(key, type),
    getWithMetadata: async (key, type) => ({
      value: read(key, type),
      metadata: items.get(key)?.metadata ?? null,
    }),
    put: async (key, value, { metadata } = {}) =>
      void items.set(key, { value, metadata }),
    delete: async (key) => void items.delete(key),
    list: async ({ prefix = "" } = {}) => ({
      keys: [...items]
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, { metadata }]) => ({ name, metadata })),
      list_complete: true,
    }),
  };
}
async function setup(t, extra = { OTHER_ORIGIN: second }) {
  t.mock.method(globalThis, "fetch", (url, options) =>
    apple.handle(url, options),
  );
  const env = {
    DB: database(),
    OAUTH_KV: store(),
    ORIGIN: first,
    HASH_KEY: "h".repeat(40),
    ENCRYPTION_KEY: "e".repeat(40),
    OPERATOR_KEY: "o".repeat(40),
    ...apple.env,
    ...extra,
  };
  const { code } = await invites(env).create({});
  const session = await signIn(
    env,
    await apple.native("demo", { invite: code }),
  );
  const call = (url, options) =>
    worker.fetch(new Request(url, { redirect: "manual", ...options }), env, {
      waitUntil() {},
    });
  return { apple, env, session, call };
}
const bearer = (token, options) => ({
  ...options,
  headers: { authorization: "Bearer " + token },
});
const cookies = (response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
// A chat app's whole sign-in, from registration to its tokens.
async function connect({ apple, call }, base) {
  const redirect_uri = "https://client.example/callback";
  const registered = await call(base + "/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Chat app",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = createHash("sha256")
    .update(randomUUID())
    .digest("base64url");
  const page = await call(
    base +
      "/authorize?" +
      new URLSearchParams({
        response_type: "code",
        redirect_uri,
        client_id,
        state: "state",
        resource: base + "/mcp",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        scope: "diary:read offline_access",
      }),
  );
  const handle = (await page.text()).match(/name="handle" value="([^"]+)"/)[1];
  const consent = (origin) =>
    call(base + "/authorize", {
      method: "POST",
      headers: { origin, cookie: cookies(page) },
      body: new URLSearchParams({ handle, decision: "allow" }),
    });
  // A page on the other address can't approve this one.
  assert.equal((await consent(base === first ? second : first)).status, 403);
  const toApple = await consent(base);
  const target = new URL(toApple.headers.get("location"));
  assert.equal(
    target.searchParams.get("redirect_uri"),
    base + "/apple/callback",
  );
  const back = await apple.handle(target.href, { sub: "demo" });
  const done = await call(back.headers.get("location"), {
    headers: { cookie: cookies(toApple) },
  });
  assert.equal(done.status, 302);
  const exchange = (body, at = base) =>
    call(at + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ client_id, ...body }),
    });
  const token = await exchange({
    grant_type: "authorization_code",
    code: new URL(done.headers.get("location")).searchParams.get("code"),
    redirect_uri,
    resource: base + "/mcp",
    code_verifier: verifier,
  });
  assert.equal(token.status, 200);
  return { ...(await token.json()), exchange };
}
test("the iPhone, its widgets and secret keys work on both addresses", async (t) => {
  const { env, session, call } = await setup(t);
  const { key } = await account(
    env,
    await authenticate(env, session.token),
  ).createKey({ name: "Tool", write: false, days: 30 });
  for (const base of [first, second]) {
    const today = await call(base + "/v1/today", bearer(session.token));
    assert.equal(today.status, 200);
    const widget = await call(base + "/v1/widget", bearer(session.widget));
    assert.equal(widget.status, 200);
    const tools = await call(
      base + "/mcp",
      bearer(key, { method: "POST", body: "{}" }),
    );
    assert.equal(await tools.text(), "tools");
    const refused = await call(base + "/mcp", bearer("today_wrong"));
    assert.equal(refused.status, 401);
    assert.ok(refused.headers.get("www-authenticate").includes(base + "/"));
  }
});
test("a chat app signs in on either address, and its token works only there", async (t) => {
  const today = await setup(t);
  for (const [base, other] of [
    [first, second],
    [second, first],
  ]) {
    const metadata = await today.call(
      base + "/.well-known/oauth-protected-resource/mcp",
    );
    assert.deepEqual(
      (({ resource, authorization_servers }) => ({
        resource,
        authorization_servers,
      }))(await metadata.json()),
      { resource: base + "/mcp", authorization_servers: [base] },
    );
    const issuer = await today.call(
      base + "/.well-known/oauth-authorization-server",
    );
    assert.equal((await issuer.json()).issuer, base);
    const token = await connect(today, base);
    const reach = (at, value = token.access_token) =>
      today.call(at + "/mcp", bearer(value, { method: "POST", body: "{}" }));
    assert.equal(await (await reach(base)).text(), "tools");
    assert.equal((await reach(other)).status, 401);
    const elsewhere = await token.exchange(
      { grant_type: "refresh_token", refresh_token: token.refresh_token },
      other,
    );
    assert.equal(elsewhere.status, 400);
    const renewed = await token.exchange({
      grant_type: "refresh_token",
      refresh_token: token.refresh_token,
    });
    assert.equal(renewed.status, 200);
    const { access_token } = await renewed.json();
    assert.ok(access_token && access_token !== token.access_token);
    assert.equal(await (await reach(base, access_token)).text(), "tools");
    assert.equal((await reach(other, access_token)).status, 401);
  }
});
test("any other address is refused", async (t) => {
  const status = async (today, url) => (await today.call(url)).status;
  const both = await setup(t);
  assert.equal(await status(both, first + "/health"), 200);
  assert.equal(await status(both, second + "/health"), 200);
  assert.equal(await status(both, "https://else.example/health"), 421);
  assert.equal(await status(both, "http://food.example/health"), 421);
  // Without a second address, or with one that isn't https, only the first works.
  for (const OTHER_ORIGIN of [undefined, "", "http://localhost:8787"]) {
    const one = await setup(t, { OTHER_ORIGIN });
    assert.equal(await status(one, first + "/health"), 200);
    assert.equal(await status(one, second + "/health"), 421);
    assert.equal(await status(one, "http://localhost:8787/health"), 421);
  }
});
