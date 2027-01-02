// A stand-in for Apple's identity service. Real keys, codes and rules; fake people.
import {
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  jwtVerify,
  SignJWT,
} from "jose";
import { createHash, createPublicKey, randomUUID } from "node:crypto";
import { createServer } from "node:http";
export const bundleId = "com.alexanderjthomas.today";
// Serves the stand-in over HTTP for a local Worker.
export async function serveApple(privateKey, port = 8790) {
  const apple = await fakeApple(privateKey);
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const reply = await apple.handle("http://127.0.0.1" + req.url, { body });
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(await reply.text());
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { ...apple, close: () => server.close() };
}
export async function fakeApple(privateKey) {
  // Real key ids are unique, and the Worker caches keys by id.
  const kid = crypto.randomUUID();
  const signing = await generateKeyPair("RS256");
  const team = privateKey
    ? { publicKey: createPublicKey(privateKey) }
    : await generateKeyPair("ES256", { extractable: true });
  const codes = new Map(),
    tokens = new Map(),
    revoked = [];
  let down = false;
  const keys = {
    keys: [{ ...(await exportJWK(signing.publicKey)), kid, alg: "RS256" }],
  };
  const identity = (sub, audience, nonce, options = {}) =>
    new SignJWT({ ...options.claims, ...(nonce ? { nonce } : {}) })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuer(options.issuer ?? "https://appleid.apple.com")
      .setAudience(audience)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime(options.expires ?? "10m")
      .sign(options.key ?? signing.privateKey);
  function code(sub, client, extra = {}) {
    const value = "code-" + randomUUID();
    codes.set(value, { sub, client, ...extra });
    return value;
  }
  async function handle(url, options = {}) {
    const { pathname, searchParams } = new URL(url);
    if (down) return new Response("", { status: 503 });
    if (pathname === "/auth/keys") return Response.json(keys);
    if (pathname === "/auth/authorize") {
      // Signs in whoever the test names, as if they had approved in a browser.
      const client = searchParams.get("client_id");
      const redirect = searchParams.get("redirect_uri");
      const back = new URL(redirect);
      back.searchParams.set("state", searchParams.get("state"));
      back.searchParams.set(
        "code",
        code(options.sub, client, {
          redirect,
          nonce: searchParams.get("nonce"),
        }),
      );
      return new Response(null, {
        status: 302,
        headers: { location: back.href },
      });
    }
    const body = new URLSearchParams(String(options.body));
    const client = body.get("client_id");
    const fail = (error) => Response.json({ error }, { status: 400 });
    try {
      await jwtVerify(body.get("client_secret"), team.publicKey, {
        issuer: "TEAM",
        subject: client,
        audience: "https://appleid.apple.com",
      });
    } catch {
      return fail("invalid_client");
    }
    if (pathname === "/auth/token") {
      const grant = codes.get(body.get("code"));
      codes.delete(body.get("code"));
      if (
        !grant ||
        grant.client !== client ||
        (grant.redirect ?? null) !== body.get("redirect_uri")
      )
        return fail("invalid_grant");
      const refresh = "refresh-" + randomUUID();
      tokens.set(refresh, grant.sub);
      return Response.json({
        refresh_token: refresh,
        id_token: await identity(grant.sub, client, grant.nonce),
      });
    }
    if (pathname === "/auth/revoke") {
      revoked.push([client, body.get("token")]);
      return new Response(null);
    }
    return new Response("", { status: 404 });
  }
  return {
    handle,
    identity,
    code,
    revoked,
    tokens,
    outage: (value) => (down = value),
    env: {
      APPLE_TEAM_ID: "TEAM",
      APPLE_KEY_ID: "KEY",
      APPLE_SERVICES_ID: "com.example.today.web",
      APPLE_PRIVATE_KEY: privateKey ?? (await exportPKCS8(team.privateKey)),
    },
    // What the iPhone sends after a native sign-in.
    async native(sub, extra = {}) {
      const nonce = randomUUID() + randomUUID();
      return {
        identityToken: await identity(
          sub,
          bundleId,
          createHash("sha256").update(nonce).digest("hex"),
        ),
        authorizationCode: code(sub, bundleId),
        nonce,
        zone: "America/New_York",
        ...extra,
      };
    },
  };
}
