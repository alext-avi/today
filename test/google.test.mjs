import test from "node:test";
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { googleReady, verifiedGoogle } from "../worker/google.ts";

const verifyGoogle = async (...args) => (await verifiedGoogle(...args)).sub;
const client = "123-web.apps.googleusercontent.com";
const env = { GOOGLE_SIGN_IN_ENABLED: "true", GOOGLE_CLIENT_ID: client };
const nonce = crypto.randomUUID();
const pair = await generateKeyPair("RS256");
const key = { ...(await exportJWK(pair.publicKey)), kid: "one", alg: "RS256" };
const now = Math.floor(Date.now() / 1000);
const signed = (changes = {}, privateKey = pair.privateKey, kid = "one") =>
  new SignJWT({
    iss: "https://accounts.google.com",
    aud: client,
    sub: "12345",
    nonce,
    iat: now,
    exp: now + 3600,
    ...changes,
  })
    .setProtectedHeader({ alg: "RS256", kid })
    .sign(privateKey);

test("Google is opt-in and never contacts Google when disabled", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected network call");
  });
  for (const config of [
    {},
    { GOOGLE_CLIENT_ID: client },
    { ...env, GOOGLE_SIGN_IN_ENABLED: "TRUE" },
    { ...env, GOOGLE_CLIENT_ID: " " },
    { GOOGLE_SIGN_IN_ENABLED: "true" },
  ]) {
    assert.equal(googleReady(config), false);
    await assert.rejects(verifyGoogle(config, await signed(), nonce), {
      status: 404,
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});
test("confirm a Google subject only for this audience and challenge", async (t) => {
  let status = 302;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ keys: [key] }, { status }),
  );
  const token = await signed({ email: "ignored@example.invalid" });
  assert.equal(googleReady(env), true);
  await assert.rejects(verifyGoogle(env, token, ""), { status: 401 });
  assert.equal(fetch.mock.callCount(), 0);
  for (status of [302, 503])
    await assert.rejects(verifyGoogle(env, token, nonce), { status: 503 });
  status = 200;
  assert.equal(await verifyGoogle(env, token, nonce), "12345");
  assert.equal(
    await verifyGoogle(
      env,
      await signed({ iss: "accounts.google.com" }),
      nonce,
    ),
    "12345",
  );
  for (const change of [
    { iss: "https://example.invalid" },
    { aud: "other" },
    { aud: [client, "other"] },
    { sub: "" },
    { sub: undefined },
    { nonce: undefined },
    { nonce: "other" },
    { exp: now - 60 },
    { exp: undefined },
    { iat: now + 600 },
    { iat: now - 3600 },
  ]) {
    await assert.rejects(verifyGoogle(env, await signed(change), nonce), {
      status: 401,
    });
  }
  const other = await generateKeyPair("RS256");
  for (const invalid of [
    await signed({}, other.privateKey),
    await signed({}, pair.privateKey, "unknown"),
    "invalid",
  ])
    await assert.rejects(verifyGoogle(env, invalid, nonce), { status: 401 });
  assert.equal(fetch.mock.callCount(), 3);
  for (const {
    arguments: [url, options],
  } of fetch.mock.calls) {
    assert.equal(String(url), "https://www.googleapis.com/oauth2/v3/certs");
    assert.equal(options.redirect, "manual");
  }
});

import { database } from "./database.mjs";
import { authenticate } from "../worker/credentials.ts";
import {
  googleChallenge,
  googleSession,
  invites,
  cleanUp,
  account,
} from "../worker/accounts.ts";

test("Android needs one fresh challenge per login and an invite only at enrollment", async (t) => {
  const config = {
    ...env,
    DB: database(),
    HASH_KEY: "h".repeat(40),
    ENCRYPTION_KEY: "e".repeat(40),
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ keys: [key] }),
  );
  const attempt = async (sub, invite) => {
    const { nonce, clientId } = await googleChallenge(config);
    assert.equal(clientId, client);
    return {
      nonce,
      identityToken: await signed({ nonce, sub }),
      zone: "UTC",
      invite,
    };
  };
  await assert.rejects(
    googleChallenge({ ...config, GOOGLE_SIGN_IN_ENABLED: "false" }),
    { status: 404 },
  );
  await assert.rejects(googleSession(config, await attempt("first")), {
    code: "invite_required",
  });
  const { code } = await invites(config).create({});
  const input = await attempt("first", code);
  const first = await googleSession(config, input);
  assert.equal(first.created, true);
  const person = await authenticate(config, first.token);
  assert.equal(person.kind, "session");
  await assert.rejects(googleSession(config, input), { status: 401 });
  const repeat = await googleSession(config, await attempt("first"));
  assert.equal(repeat.created, false);
  assert.equal(
    (await authenticate(config, repeat.token)).userId,
    person.userId,
  );
  await assert.rejects(googleSession(config, await attempt("second", code)), {
    code: "invite_invalid",
  });
  const expired = await attempt("first");
  await cleanUp(config, Date.now() + 600000);
  await assert.rejects(googleSession(config, expired), { status: 401 });
  await account(config, person).remove({ confirm: "delete my account" });
  assert.equal(await authenticate(config, repeat.token), null);
});

import { fakeApple, bundleId } from "./apple.mjs";
import { createHash } from "node:crypto";
import { signIn } from "../worker/accounts.ts";

test("only a recent unique verified Gmail match opens the Apple diary on Android", async (t) => {
  const apple = await fakeApple();
  const config = {
    ...env,
    ...apple.env,
    DB: database(),
    HASH_KEY: "h".repeat(40),
    ENCRYPTION_KEY: "e".repeat(40),
  };
  t.mock.method(globalThis, "fetch", async (url, options) =>
    String(url).startsWith("https://www.googleapis.com/")
      ? Response.json({ keys: [key] })
      : apple.handle(url, options),
  );
  const gmail = "synthetic.example@gmail.com";
  async function enroll(who, claims) {
    const { code } = await invites(config).create({});
    const input = await apple.native(who, { invite: code });
    input.identityToken = await apple.identity(
      who,
      bundleId,
      createHash("sha256").update(input.nonce).digest("hex"),
      { claims },
    );
    return (await authenticate(config, (await signIn(config, input)).token))
      .userId;
  }
  async function login(sub, email, verified = true) {
    const { nonce } = await googleChallenge(config);
    const session = await googleSession(config, {
      nonce,
      zone: "UTC",
      identityToken: await signed({
        nonce,
        sub,
        email,
        email_verified: verified,
      }),
    });
    return (await authenticate(config, session.token)).userId;
  }
  const owner = await enroll("first", { email: gmail, email_verified: "true" });
  await assert.rejects(login("google", gmail, false), {
    code: "invite_required",
  });
  await assert.rejects(login("google", "syntheticexample@gmail.com"), {
    code: "invite_required",
  });
  assert.equal(await login("google", gmail), owner);
  await assert.rejects(login("different", gmail), { code: "invite_required" });
  assert.equal(await login("google", "changed@example.invalid"), owner);
  for (const [i, claims] of [
    {
      email: "a@privaterelay.appleid.com",
      email_verified: true,
      is_private_email: "true",
    },
    { email: "test@example.invalid", email_verified: true },
    { email: "missing@gmail.com", email_verified: false },
  ].entries()) {
    await enroll("apple" + i, claims);
    await assert.rejects(login("g" + i, claims.email), {
      code: "invite_required",
    });
  }
  const two = { email: "two@gmail.com", email_verified: true };
  await enroll("second", two);
  await enroll("third", two);
  await assert.rejects(login("ambiguous", two.email), {
    code: "invite_required",
  });
  const old = { email: "expired@gmail.com", email_verified: true };
  await enroll("fourth", old);
  await cleanUp(config, Date.now() + 3600000);
  await assert.rejects(login("later", old.email), { code: "invite_required" });
});
