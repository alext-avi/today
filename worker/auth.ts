import {
  AuthorizationError,
  authorizationErrorRedirect,
  type AuthRequest,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { createHash, randomBytes } from "node:crypto";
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
import { consentPage, stopPage } from "./pages.ts";
export const canWrite = (scope: string[]) => scope.includes("diary:write");
// A client that names diary scopes gets no more than it asked for.
const granted = (scope: string[]) =>
  scope.includes("diary:read") && !canWrite(scope)
    ? ["diary:read", "offline_access"]
    : ["diary:read", "diary:write", "offline_access"];
// A client may ask before its registration reaches this copy of KV, which can take a
// minute. Opening the page again is safe: nothing is stored until the client is known.
// Each opening uses up one of the network's tries for this hour, so there are only two.
function unknownClient(url: URL) {
  const tries = ["1", "2"].indexOf(url.searchParams.get("today_try")!) + 1;
  const here = url.pathname + url.search;
  if (tries === 2)
    return stopPage("unknown", { next: { href: here, text: "Try now" } });
  url.searchParams.set("today_try", String(tries + 1));
  // Only the page's own reloads count, so an impatient tap doesn't use them up.
  return stopPage("early", {
    next: { href: here, text: "Try now" },
    reload: { href: url.pathname + url.search, after: 35 },
  });
}
// The browser's cookie ends when the sign-in does, so a missing one can mean either
// another browser or an expired link. The stored sign-in tells them apart. With a cookie,
// the library has already read it, so a made-up request costs one KV read at most.
const waiting = async (env: SignInEnv, handle: string) =>
  !!(await env.OAUTH_KV.get(
    "transaction:" + createHash("sha256").update(handle).digest("hex"),
  ));
type SignInEnv = AccountEnv & { OAUTH_KV: KVNamespace };
export async function authorize(
  request: Request,
  env: SignInEnv,
  oauth: OAuthHelpers,
  // Says in the records which failure it was.
  trace: { operation: string },
  now = Date.now(),
) {
  const url = new URL(request.url);
  // The sign-in this request continues, and its client's name once the page sent it.
  let handle = "",
    client = "";
  // The client still learns of the refusal, once the person has read this.
  const cancelled = (href: string, headers: Headers) => {
    headers.delete("Location");
    return stopPage("cancelled", {
      client,
      headers,
      next: { href, text: "Go back now" },
      reload: { href, after: 2 },
    });
  };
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
      return consentPage(
        {
          client: details.clientName,
          redirectUri: auth.redirectUri,
          write: canWrite(granted(auth.scope)),
          handle: consent.handle,
        },
        new Headers(consent.headers),
      );
    }
    if (url.pathname === "/authorize" && request.method === "POST") {
      if (request.headers.get("origin") !== env.ORIGIN)
        return new Response("Invalid origin", { status: 403 });
      const form = await request.formData();
      handle = String(form.get("handle") || "");
      client = String(form.get("client") || "");
      if (form.get("decision") !== "allow") {
        const denied = await oauth.denyConsent(request, handle);
        return cancelled(denied.redirectTo, denied.headers);
      }
      if (!appleReady(env))
        throw new Denied("Sign-in is not configured.", 503, "unavailable");
      const approved = await oauth.approveConsent(request, handle);
      const nonce = randomBytes(32).toString("base64url");
      const state = await oauth.beginUpstream(
        { ...approved.request, scope: granted(approved.request.scope) },
        {
          data: { nonce, client: client.slice(0, 80) },
          headers: approved.headers,
        },
      );
      state.headers.set(
        "Location",
        authorizeUrl(env, state.state, nonceFor(nonce)),
      );
      return new Response(null, { headers: state.headers, status: 302 });
    }
    if (url.pathname === "/apple/callback" && request.method === "GET") {
      handle = url.searchParams.get("state") || "";
      const state = await oauth.finishUpstream<{
        nonce: string;
        client?: string;
      }>(request);
      client = state.data.client ?? "";
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error"))
        return cancelled(
          authorizationErrorRedirect(state.request, "access_denied"),
          state.headers,
        );
      const service = env.APPLE_SERVICES_ID!;
      const apple = await exchange(
        env,
        service,
        code,
        env.ORIGIN + "/apple/callback",
      );
      const sub = await verifyIdentity(
        env,
        apple.idToken,
        service,
        nonceFor(state.data.nonce),
      );
      const userId = await findUser(env.DB, sub);
      // Accounts start on iPhone, where the invite code and name are collected.
      if (!userId) {
        await queueRevocation(env, service, apple.refreshToken);
        return stopPage("account", { headers: state.headers });
      }
      try {
        await saveAppleToken(env, userId, service, apple.refreshToken).run();
      } catch (error) {
        await queueRevocation(env, service, apple.refreshToken);
        throw error;
      }
      return await finish(state.request, state.headers, userId);
    }
    return new Response("Not found", { status: 404 });
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectTo)
      return Response.redirect(err.redirectTo, 302);
    if (err instanceof Denied)
      return stopPage("failed", {
        detail: err.message.replace(" Try again.", ""),
        client,
        status: err.status,
      });
    if (!(err instanceof AuthorizationError && err.code === "invalid_request"))
      return stopPage("failed", { client });
    if (err.description === "Invalid client_id") {
      trace.operation += "_unknown";
      return unknownClient(url);
    }
    if (!handle) return stopPage("failed");
    const why =
      / not started in this browser/.test(err.description) &&
      (await waiting(env, handle))
        ? "browser"
        : "expired";
    trace.operation += "_" + why;
    return stopPage(why, { client });
  }
}
