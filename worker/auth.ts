import {
  AuthorizationError,
  authorizationErrorRedirect,
  type AuthRequest,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { randomBytes } from "node:crypto";
import {
  queueRevocation,
  findUser,
  saveAppleToken,
  type AccountEnv,
} from "./accounts.ts";
import {
  appleReady,
  authorizeUrl,
  Denied,
  exchange,
  nonceFor,
  verifyIdentity,
} from "./apple.ts";
const escape = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
export const canWrite = (scope: string[]) => scope.includes("diary:write");
// A client that names diary scopes gets no more than it asked for.
const granted = (scope: string[]) =>
  scope.includes("diary:read") && !canWrite(scope)
    ? ["diary:read", "offline_access"]
    : ["diary:read", "diary:write", "offline_access"];
const page = (body: string, headers: Headers, status = 200) => {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  return new Response(
    `<!doctype html><meta name="viewport" content="width=device-width"><title>Connect Today</title><style>body{background:#f7f6ef;color:#153e34;font:17px/1.6 system-ui;margin:12vh auto;max-width:420px;padding:24px}button{box-sizing:border-box;width:100%;border:1px solid #b5c8bf;border-radius:16px;padding:15px;font:inherit;margin:5px 0}button[value=allow]{background:#000;color:white}code{overflow-wrap:anywhere}@media(prefers-color-scheme:dark){body{color-scheme:dark;background:#000;color:#eaf5ff}button{background:#101923;color:inherit;border-color:#486078}button[value=allow]{background:#fff;color:#000}code{color:#59bdff}}</style><h1>Connect Today</h1>${body}`,
    { headers, status },
  );
};
export async function authorize(
  request: Request,
  env: AccountEnv,
  oauth: OAuthHelpers,
  now = Date.now(),
) {
  const url = new URL(request.url);
  async function finish(auth: AuthRequest, headers: Headers, userId: string) {
    // Keep only a coarse client label, never a callback URL or account identifier in telemetry.
    const host = new URL(auth.redirectUri).hostname;
    const source = /(^|\.)chatgpt\.com$/.test(host)
      ? "chatgpt"
      : /(^|\.)claude\.(ai|com)$/.test(host)
        ? "claude"
        : "mcp";
    const { clientName } = await oauth.describeConsent(auth);
    const connection = crypto.randomUUID();
    const db = env.DB;
    // Record it first: a token without this row is refused. used_at stays 0 until
    // the client exchanges its code, which also restarts created_at.
    await db
      .prepare(
        "INSERT INTO connections(id,user_id,client_id,name,can_write,created_at,used_at) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        connection,
        userId,
        auth.clientId,
        String(clientName || "MCP client").slice(0, 80),
        +canWrite(auth.scope),
        now,
        0,
      )
      .run();
    const result = await oauth.completeAuthorization({
      request: auth,
      userId,
      metadata: { label: "Today", connection },
      scope: auth.scope,
      props: { userId, connection, source },
    });
    // The library just replaced a registered client's earlier grant, so drop its
    // row too. A URL client id is shared by every installation of that client, and
    // the library keeps their grants, so each keeps its own row.
    if (!auth.clientId.startsWith("https://"))
      await db
        .prepare(
          "DELETE FROM connections WHERE user_id=? AND client_id=? AND rowid<(SELECT rowid FROM connections WHERE id=?)",
        )
        .bind(userId, auth.clientId, connection)
        .run();
    headers.set("Location", result.redirectTo);
    return new Response(null, { headers, status: 302 });
  }
  try {
    if (url.pathname === "/authorize" && request.method === "GET") {
      const auth = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(auth);
      const consent = await oauth.beginConsent(auth);
      const write = canWrite(granted(auth.scope));
      return page(
        `<p>Allow <strong>${escape(details.clientName)}</strong> to view your food diary${write ? ", add, edit and remove meals, and change goals" : ""}?</p><p>Check this return address before continuing.<br><code>${escape(auth.redirectUri)}</code></p><p>Sign in with the Apple Account you use in the Today app. Finish within 10 minutes in this browser. If the page expires, reconnect from your client.</p><form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(consent.handle)}"><button name="decision" value="allow">Continue with Apple</button><button name="decision" value="deny">Cancel</button></form>`,
        new Headers(consent.headers),
      );
    }
    if (url.pathname === "/authorize" && request.method === "POST") {
      if (request.headers.get("origin") !== env.ORIGIN)
        return new Response("Invalid origin", { status: 403 });
      const form = await request.formData(),
        handle = String(form.get("handle") || "");
      if (form.get("decision") !== "allow")
        return new Response(null, {
          status: 302,
          headers: (await oauth.denyConsent(request, handle)).headers,
        });
      if (!appleReady(env))
        return new Response("Sign-in is not configured.", { status: 503 });
      const approved = await oauth.approveConsent(request, handle);
      const nonce = randomBytes(32).toString("base64url");
      const state = await oauth.beginUpstream(
        { ...approved.request, scope: granted(approved.request.scope) },
        { data: { nonce }, headers: approved.headers },
      );
      state.headers.set(
        "Location",
        authorizeUrl(env, state.state, nonceFor(nonce)),
      );
      return new Response(null, { headers: state.headers, status: 302 });
    }
    if (url.pathname === "/apple/callback" && request.method === "GET") {
      const state = await oauth.finishUpstream<{ nonce: string }>(request);
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error")) {
        state.headers.set(
          "Location",
          authorizationErrorRedirect(state.request, "access_denied"),
        );
        return new Response(null, { headers: state.headers, status: 302 });
      }
      const client = env.APPLE_SERVICES_ID!;
      const apple = await exchange(
        env,
        client,
        code,
        env.ORIGIN + "/apple/callback",
      );
      const sub = await verifyIdentity(
        env,
        apple.idToken,
        client,
        nonceFor(state.data.nonce),
      );
      const userId = await findUser(env.DB, sub);
      // Accounts start on iPhone, where the invite code and name are collected.
      if (!userId) {
        await queueRevocation(env, client, apple.refreshToken);
        return page(
          "<p>There's no Today account for this Apple Account yet. Create one in the Today app on your iPhone, then connect again from your client.</p>",
          state.headers,
          403,
        );
      }
      try {
        await saveAppleToken(env, userId, client, apple.refreshToken).run();
      } catch (error) {
        await queueRevocation(env, client, apple.refreshToken);
        throw error;
      }
      return await finish(state.request, state.headers, userId);
    }
    return new Response("Not found", { status: 404 });
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectTo)
      return Response.redirect(err.redirectTo, 302);
    const stale =
      err instanceof AuthorizationError && err.code === "invalid_request";
    return new Response(
      err instanceof Denied
        ? err.message + " Restart from your MCP client."
        : stale
          ? "This sign-in expired, was already used, or belongs to another browser. Reconnect to Today from your MCP client and approve within 10 minutes in the same browser. In ChatGPT, open Plugins, select Today, and connect again."
          : "Sign-in failed. Restart from your MCP client.",
      {
        status: err instanceof Denied ? err.status : 400,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      },
    );
  }
}
