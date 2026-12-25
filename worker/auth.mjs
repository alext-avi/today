import {
  AuthorizationError,
  authorizationErrorRedirect,
} from "@cloudflare/workers-oauth-provider";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
export function matches(key, value) {
  if (!key || key.length < 32 || !value) return false;
  const digest = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(key), digest(value));
}
const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
export async function authorize(request, env, oauth, fetcher = fetch) {
  const url = new URL(request.url);
  const github = !!(
    env.GITHUB_CLIENT_ID &&
    env.GITHUB_CLIENT_SECRET &&
    env.OWNER_GITHUB_ID
  );
  async function finish(auth, headers) {
    const userId = env.OWNER_GITHUB_ID || "owner";
    // Keep only a coarse client label, never a callback URL or account identifier in telemetry.
    const host = new URL(auth.redirectUri).hostname;
    const source = /(^|\.)chatgpt\.com$/.test(host)
      ? "chatgpt"
      : /(^|\.)claude\.(ai|com)$/.test(host)
        ? "claude"
        : "mcp";
    const result = await oauth.completeAuthorization({
      request: auth,
      userId,
      metadata: { label: "Today" },
      scope: auth.scope,
      props: { userId, source },
    });
    headers.set("Location", result.redirectTo);
    return new Response(null, { headers, status: 302 });
  }
  try {
    if (url.pathname === "/authorize" && request.method === "GET") {
      const auth = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(auth);
      const consent = await oauth.beginConsent(auth);
      const headers = new Headers(consent.headers);
      headers.set("Content-Type", "text/html; charset=utf-8");
      headers.set("Cache-Control", "no-store");
      headers.set(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      );
      return new Response(
        `<!doctype html><meta name="viewport" content="width=device-width"><title>Connect Today</title><style>body{background:#f7f6ef;color:#153e34;font:17px/1.6 system-ui;margin:12vh auto;max-width:420px;padding:24px}input,button{box-sizing:border-box;width:100%;border:1px solid #b5c8bf;border-radius:16px;padding:15px;font:inherit;margin:5px 0}button{background:#174d40;color:white}code{overflow-wrap:anywhere}@media(prefers-color-scheme:dark){body{color-scheme:dark;background:#000;color:#eaf5ff}input,button{background:#101923;color:inherit;border-color:#486078}button[value=allow]{background:#095fab;color:white}code{color:#59bdff}}</style><h1>Connect Today</h1><p>Allow <strong>${escape(details.clientName)}</strong> to view your food diary, add, edit and remove meals, and change goals?</p><p>Check this return address before continuing.<br><code>${escape(auth.redirectUri)}</code></p><p>Complete sign-in within 10 minutes in this browser. If the page expires, reconnect from your client.</p><form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(consent.handle)}">${github ? "" : '<label>Private owner key<input type="password" name="key" autocomplete="current-password"></label>'}<button name="decision" value="allow">${github ? "Continue with GitHub" : "Allow access"}</button><button name="decision" value="deny">Cancel</button></form>`,
        { headers },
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
      if (!github && !matches(env.OWNER_KEY, form.get("key")))
        return new Response("Invalid owner key", { status: 403 });
      const approved = await oauth.approveConsent(request, handle, {
        scope: ["diary:read", "diary:write", "offline_access"],
      });
      if (!github)
        return await finish(approved.request, new Headers(approved.headers));
      const verifier = randomBytes(32).toString("base64url");
      const state = await oauth.beginUpstream(approved.request, {
        data: { verifier },
        headers: approved.headers,
      });
      const params = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        redirect_uri: env.ORIGIN + "/callback",
        state: state.state,
        scope: "",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      });
      state.headers.set(
        "Location",
        "https://github.com/login/oauth/authorize?" + params,
      );
      return new Response(null, { headers: state.headers, status: 302 });
    }
    if (github && url.pathname === "/callback" && request.method === "GET") {
      const state = await oauth.finishUpstream(request);
      const deny = () => {
        state.headers.set(
          "Location",
          authorizationErrorRedirect(state.request, "access_denied"),
        );
        return new Response(null, { headers: state.headers, status: 302 });
      };
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error")) return deny();
      const response = await fetcher(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: { Accept: "application/json" },
          body: new URLSearchParams({
            client_id: env.GITHUB_CLIENT_ID,
            client_secret: env.GITHUB_CLIENT_SECRET,
            redirect_uri: env.ORIGIN + "/callback",
            code,
            code_verifier: state.data.verifier,
          }),
          redirect: "error",
        },
      );
      if (!response.ok) return deny();
      const token = (await response.json()).access_token;
      if (!token) return deny();
      const identity = await fetcher("https://api.github.com/user", {
        headers: {
          Authorization: "Bearer " + token,
          "User-Agent": "today-nutrition",
        },
        redirect: "error",
      });
      if (
        !identity.ok ||
        String((await identity.json()).id) !== env.OWNER_GITHUB_ID
      )
        return deny();
      return await finish(state.request, state.headers);
    }
    return new Response("Not found", { status: 404 });
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectTo)
      return Response.redirect(err.redirectTo, 302);
    const stale =
      request.method === "POST" &&
      err instanceof AuthorizationError &&
      err.code === "invalid_request";
    return new Response(
      stale
        ? "This sign-in expired, was already used, or belongs to another browser. Reconnect to Today from your MCP client and approve within 10 minutes in the same browser. In ChatGPT, open Plugins, select Today, and connect again."
        : "Sign-in failed. Restart from your MCP client.",
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      },
    );
  }
}
