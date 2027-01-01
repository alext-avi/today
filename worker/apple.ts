import {
  createLocalJWKSet,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JSONWebKeySet,
} from "jose";
import { createHash } from "node:crypto";
import { strong } from "./credentials.ts";
export type AppleEnv = {
  ORIGIN: string;
  APPLE_BUNDLE_ID?: string;
  APPLE_SERVICES_ID?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
  APPLE_TEST_ORIGIN?: string;
};
// Carries a message that is safe to show, and a code the app can act on.
export class Denied extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 401, code = "denied") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const ISSUER = "https://appleid.apple.com";
export const bundle = (env: Pick<AppleEnv, "APPLE_BUNDLE_ID">) =>
  env.APPLE_BUNDLE_ID || "com.alexanderjthomas.today";
export const appleReady = (env: AppleEnv) =>
  !!(
    env.APPLE_SERVICES_ID &&
    env.APPLE_TEAM_ID &&
    env.APPLE_KEY_ID &&
    strong(env.APPLE_PRIVATE_KEY)
  );
// A stand-in for Apple is honored only when it and the Worker are both on this computer.
const host = (env: AppleEnv) =>
  env.APPLE_TEST_ORIGIN === "http://127.0.0.1:8790" &&
  env.ORIGIN === "http://localhost:8787"
    ? env.APPLE_TEST_ORIGIN
    : ISSUER;
const request = (env: AppleEnv, path: string, body?: URLSearchParams) =>
  fetch(host(env) + path, {
    method: body ? "POST" : "GET",
    body,
    redirect: "manual", // Workers has no "error" mode. A 3xx is not ok.
    signal: AbortSignal.timeout(8000),
  });
const unavailable = () =>
  new Denied("Apple sign-in is unavailable. Try again.", 503, "unavailable");
let keys: { from: string; at: number; set: JSONWebKeySet } | undefined;
async function appleKeys(env: AppleEnv, fresh = false) {
  const now = Date.now();
  if (
    !keys ||
    keys.from !== host(env) ||
    now - keys.at > 3600000 ||
    // An unknown key id refetches, at most once a minute.
    (fresh && now - keys.at > 60000)
  ) {
    const response = await request(env, "/auth/keys").catch(() => null);
    if (!response?.ok) throw unavailable();
    keys = { from: host(env), at: now, set: await response.json() };
  }
  return createLocalJWKSet(keys.set);
}
export const nonceFor = (raw: string) =>
  createHash("sha256").update(raw).digest("hex");
export async function verifiedApple(
  env: AppleEnv,
  token: string,
  audience: string,
  nonce: string | null,
) {
  const check = async (fresh: boolean) =>
    jwtVerify(token, await appleKeys(env, fresh), {
      issuer: ISSUER,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "exp", "iat"],
    });
  let claims;
  try {
    claims = (
      await check(false).catch((e) => {
        if (e?.code === "ERR_JWKS_NO_MATCHING_KEY") return check(true);
        throw e;
      })
    ).payload;
  } catch (e) {
    if (e instanceof Denied) throw e;
    throw new Denied("Apple could not confirm this sign-in. Try again.");
  }
  if (nonce !== null && claims.nonce !== nonce)
    throw new Denied("Apple could not confirm this sign-in. Try again.");
  if (typeof claims.sub !== "string" || claims.sub.startsWith("!unlinked:"))
    throw new Denied("Apple could not confirm this sign-in. Try again.");
  return {
    sub: claims.sub,
    email:
      (claims.email_verified === true || claims.email_verified === "true") &&
      claims.is_private_email !== true &&
      claims.is_private_email !== "true"
        ? claims.email
        : undefined,
  };
}

export async function verifyIdentity(
  ...args: Parameters<typeof verifiedApple>
) {
  return (await verifiedApple(...args)).sub;
}
async function clientSecret(env: AppleEnv, client: string) {
  const key = await importPKCS8(
    env.APPLE_PRIVATE_KEY!.replaceAll("\\n", "\n"),
    "ES256",
  );
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: env.APPLE_KEY_ID! })
    .setIssuer(env.APPLE_TEAM_ID!)
    .setSubject(client)
    .setAudience(ISSUER)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}
// Apple accepts each code once, so a captured identity token cannot be replayed.
export async function exchange(
  env: AppleEnv,
  client: string,
  code: string,
  redirect?: string,
) {
  if (!appleReady(env)) throw unavailable();
  const body = new URLSearchParams({
    client_id: client,
    client_secret: await clientSecret(env, client),
    grant_type: "authorization_code",
    code,
  });
  if (redirect) body.set("redirect_uri", redirect);
  const response = await request(env, "/auth/token", body).catch(() => null);
  if (!response || response.status >= 500) throw unavailable();
  const result = (await response.json().catch(() => ({}))) as {
    error?: string;
    refresh_token?: string;
    id_token?: string;
  };
  // Only a spent or expired code is the person's to retry. The rest is our setup.
  if (result.error === "invalid_grant")
    throw new Denied("This sign-in expired. Try again.");
  if (!response.ok || !result.refresh_token || !result.id_token)
    throw unavailable();
  return { refreshToken: result.refresh_token, idToken: result.id_token };
}
export async function revokeToken(
  env: AppleEnv,
  client: string,
  token: string,
) {
  if (!appleReady(env)) return false;
  const response = await request(
    env,
    "/auth/revoke",
    new URLSearchParams({
      client_id: client,
      client_secret: await clientSecret(env, client),
      token,
      token_type_hint: "refresh_token",
    }),
  );
  if (response.ok) return true;
  const { error } = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  return error === "invalid_grant";
}
export function authorizeUrl(env: AppleEnv, state: string, nonce: string) {
  // No scopes: accounts are created on iPhone, which is where the name is asked for.
  // Without scopes Apple can return by GET, so the browser-binding cookie is sent.
  return (
    host(env) +
    "/auth/authorize?" +
    new URLSearchParams({
      client_id: env.APPLE_SERVICES_ID!,
      redirect_uri: env.ORIGIN + "/apple/callback",
      response_type: "code",
      response_mode: "query",
      state,
      nonce,
    })
  );
}
