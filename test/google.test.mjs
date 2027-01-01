import test from "node:test";
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { googleReady, verifyGoogle } from "../worker/google.ts";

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
