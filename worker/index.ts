import { voice, voiceRoute, voiceRoutes } from "./voice.ts";
import { type PushEnv, configured, dispatch, register } from "./push.ts";
import {
  refreshWidgets,
  registerWidget,
  watched,
  widgetInput,
  widgetsChanged,
} from "./widgets.ts";
import {
  insufficientScope,
  OAuthAuthorizationServer,
  OAuthError,
  OAuthResourceServer,
} from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { authorize, canWrite } from "./auth.ts";
import { stopPage } from "./pages.ts";
import {
  account,
  allowed as within,
  cleanUp,
  CONNECTION_LIFE,
  flushRevocations,
  invites,
  googleChallenge,
  googleSession,
  signIn,
  oldHashes,
  unsealed,
  type AccountEnv,
} from "./accounts.ts";
import { googleReady } from "./google.ts";
import { appleReady, Denied } from "./apple.ts";
import { authenticate, bearer, matches, strong } from "./credentials.ts";
import { server } from "./mcp.mjs";
import { diary, Conflict, schemas, type Action } from "./diary.ts";
import { begin, diagnostics, widgetReceipt } from "./diagnostics.ts";
import { asShown } from "../mobile/activity.ts";
import { chat, chatOn, type ChatEnv } from "./chat.ts";
type Env = PushEnv &
  AccountEnv &
  ChatEnv & {
    OAUTH_KV: KVNamespace;
    OPERATOR_KEY: string;
    USER_LIMIT?: RateLimit;
    IP_LIMIT?: RateLimit;
  };
type Connection = { userId?: string; connection?: string; source?: string };
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
class TooLarge extends Error {}
class TooMany extends Error {}
async function limit(limiter: RateLimit | undefined, key: string) {
  if (limiter && !(await limiter.limit({ key })).success) throw new TooMany();
}
const ready = (env: Env) =>
  strong(env.HASH_KEY) &&
  strong(env.ENCRYPTION_KEY) &&
  strong(env.OPERATOR_KEY) &&
  appleReady(env);
// Paths that cost a write or a call to Apple before anyone is identified.
const guarded = [
  "/v1/google/challenge",
  "/v1/google/session",
  "/v1/session",
  "/authorize",
  "/apple/callback",
  "/oauth/register",
  "/oauth/token",
];
// One home or phone usually holds a whole IPv6 /64, so count that as one address.
export function network(address: string | null) {
  const ip = address?.replace(/^::ffff:(?=[\d.]+$)/i, "");
  if (!ip?.includes(":")) return ip ?? "unknown";
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap =
    tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array(gap).fill("0"), ...right]
    .slice(0, 4)
    .map((part) => part.replace(/^0+(?=.)/, "").toLowerCase())
    .join(":");
}
// Enforce limits on the bytes received, not a client-supplied Content-Length.
async function readJson(request: Request, limit: number): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > limit)
    throw new TooLarge();
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader?.read();
    if (!next || next.done) break;
    size += next.value.byteLength;
    if (size > limit) {
      await reader!.cancel();
      throw new TooLarge();
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
// A fixed set of source/operation labels bounds the per-isolate sampling map.
const sampled = new Map<string, number>();
type Trace = ReturnType<typeof begin>;
export default {
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    // The cron runs every minute for reminders. Hourly is enough for cleanup.
    if (new Date(controller.scheduledTime).getUTCMinutes() === 0) {
      ctx.waitUntil(
        cleanUp(env, controller.scheduledTime).catch(() =>
          console.warn("account cleanup failed"),
        ),
      );
      ctx.waitUntil(
        diagnostics(env.DB)
          .prune(controller.scheduledTime)
          .catch(() => console.warn("diagnostic cleanup failed")),
      );
    }
    ctx.waitUntil(
      refreshWidgets(env, Date.now()).catch(() =>
        console.warn("widget refresh failed"),
      ),
    );
    await dispatch(env, new Date());
  },
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const trace = begin(request);
    const response = await routes.fetch(request, env, ctx, trace);
    const duration = Date.now() - trace.started;
    const bucket = trace.source + "/" + trace.operation;
    const sampledFailure =
      !trace.authenticated &&
      response.status >= 400 &&
      Date.now() - (sampled.get(bucket) ?? 0) >= 300000;
    if (sampledFailure) sampled.set(bucket, Date.now());
    if (
      (trace.authenticated || sampledFailure) &&
      trace.operation !== "other"
    ) {
      const recorded = diagnostics(env.DB)
        .record(
          trace.id,
          trace.source,
          trace.operation,
          response.status,
          duration,
          trace.user,
        )
        .catch(() => console.warn("diagnostic write failed"));
      ctx.waitUntil(recorded);
    }
    const out = new Response(response.body, response);
    out.headers.set("X-Today-Request-Id", trace.id);
    if (
      trace.authenticated &&
      trace.source === "widget" &&
      request.headers.get("X-Today-Receipt") === "1"
    )
      out.headers.set("X-Today-Receipt", "supported");
    return out;
  },
};
function authorizationServer(env: Env) {
  const resource = env.ORIGIN + "/mcp";
  return new OAuthAuthorizationServer({
    issuer: env.ORIGIN,
    resources: [resource],
    defaultResource: resource,
    scopesSupported: ["diary:read", "diary:write", "offline_access"],
    accessTokenTTL: 600,
    refreshTokenTTL: CONNECTION_LIFE / 1000,
    clientRegistrationEndpoint: "/oauth/register",
    clientRegistrationTTL: 86400,
    clientIdMetadataDocumentEnabled: true,
    // The default keeps a copy of any document a stranger names, one KV write each.
    clientIdMetadataDocumentFallback: false,
    // Ends the grant itself once its approval is gone, including grants from the
    // single-owner version, so clients reconnect instead of refreshing forever.
    tokenExchangeCallback: async ({ props, grantType }) => {
      const active =
        grantType === "authorization_code"
          ? await finished(env, props)
          : await connected(env, props);
      if (!active)
        throw new OAuthError("invalid_grant", {
          description: "Access was revoked. Reconnect.",
        });
    },
  });
}
// The client now holds its tokens, and their fixed lifetime starts here.
async function finished(env: Env, props: Connection) {
  if (!props?.connection || !props.userId) return false;
  const now = Date.now();
  const { meta } = await env.DB.prepare(
    "UPDATE connections SET created_at=?,used_at=? WHERE id=? AND user_id=?",
  )
    .bind(now, now, props.connection, props.userId)
    .run();
  return meta.changes > 0;
}
// Returns the person's time zone when the approval still stands.
async function connected(env: Env, props: Connection) {
  if (!props?.connection || !props.userId) return null;
  const row = (
    await env.DB.prepare(
      "SELECT c.used_at,u.zone FROM connections c JOIN users u ON u.id=c.user_id WHERE c.id=? AND c.user_id=?",
    )
      .bind(props.connection, props.userId)
      .all<{ used_at: number; zone: string }>()
  ).results[0];
  if (row && row.used_at < Date.now() - 3600000)
    // Only bookkeeping: a full write quota must not stop someone reading.
    try {
      await env.DB.prepare("UPDATE connections SET used_at=? WHERE id=?")
        .bind(Date.now(), props.connection)
        .run();
    } catch {}
  return row?.zone ?? null;
}
// Ends grants in KV so clients are told to reconnect instead of refreshing forever.
// Access has already ended: the D1 rows checked on every request are gone.
async function endGrants(env: Env, userId: string, connection?: string) {
  try {
    const oauth = authorizationServer(env).getOAuthApi(env);
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await oauth.listUserGrants(userId, { cursor });
      for (const { id, metadata } of page.items)
        if (!connection || metadata?.connection === connection) ids.push(id);
      cursor = page.cursor;
    } while (cursor);
    for (const id of ids) await oauth.revokeGrant(id, userId);
  } catch {
    console.warn("grant cleanup failed");
  }
}
const routes = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
    trace: Trace,
  ): Promise<Response> {
    const url = new URL(request.url),
      path = url.pathname;
    if (url.origin !== env.ORIGIN) return json({ error: "Invalid host" }, 421);
    if (path === "/health")
      return json({ service: "today", ready: ready(env) });
    const origin = request.headers.get("origin");
    if (
      path === "/mcp" &&
      origin &&
      ![env.ORIGIN, "https://chatgpt.com"].includes(origin)
    )
      return json({ error: "Invalid origin" }, 403);
    // Everything a principal can reach is bound to their user id here.
    const enter = async (who: {
      userId: string;
      zone: string;
      id?: string;
      parent?: string;
    }) => {
      // Refused requests stay unidentified, so they are sampled, not stored one by one.
      await limit(env.USER_LIMIT, who.userId);
      trace.authenticated = true;
      trace.user = who.userId;
      // Every change passes through here, whoever makes it.
      return watched(diary(env.DB, who.userId, who.zone), () => changed(who));
    };
    const changed = (who: { userId: string; id?: string; parent?: string }) =>
      ctx.waitUntil(
        widgetsChanged(env, who.userId, who.parent ?? who.id).catch(() =>
          console.warn("widget refresh failed"),
        ),
      );
    try {
      const operator = path.startsWith("/operator/");
      const from = network(request.headers.get("cf-connecting-ip"));
      if (operator || guarded.includes(path))
        await limit(env.IP_LIMIT, from + (operator ? "/operator" : path));
      // Open to anyone, and each one is a KV write. The free plan allows 1,000 a day,
      // so no single network may use more than 800. Hosted
      // clients register from their vendor's address, which many people share.
      const budget =
        path === "/oauth/register" && request.method === "POST"
          ? 12
          : path === "/authorize" && ["GET", "POST"].includes(request.method)
            ? 20
            : 0;
      if (budget && !(await within(env, path, from, budget)))
        return path === "/authorize"
          ? stopPage("hour")
          : json({ error: "Too many tries. Wait an hour." }, 429);
      if (operator) {
        // Issues invites and reads telemetry. It has no route to anyone's diary.
        if (!matches(env.OPERATOR_KEY, bearer(request)))
          return json({ error: "Check your operator key." }, 401);
        if (path === "/operator/diagnostics" && request.method === "GET")
          return json({
            events: await diagnostics(env.DB).recent(
              null,
              url.searchParams.get("ref") ?? "",
              url.searchParams.get("issues") === "1",
            ),
            oldKeyTokens: await unsealed(env),
            oldKeyHashes: await oldHashes(env),
          });
        if (path === "/operator/invites" && request.method === "GET")
          return json({ invites: await invites(env).list() });
        if (path === "/operator/invites" && request.method === "POST")
          return json(await invites(env).create(await readJson(request, 1024)));
        if (path === "/operator/revoke_invite" && request.method === "POST") {
          await invites(env).revoke(await readJson(request, 1024));
          return json({ ok: true });
        }
        return json({ error: "Not found" }, 404);
      }
      if (path === "/v1/google/challenge" || path === "/v1/google/session") {
        if (!googleReady(env))
          return json({ error: "Google sign-in is unavailable." }, 404);
        if (request.method !== "POST")
          return json({ error: "Invalid method" }, 405);
        if (path === "/v1/google/challenge") {
          z.strictObject({}).parse(await readJson(request, 128));
          if (!(await within(env, path, from, 60))) throw new TooMany();
          return json(await googleChallenge(env));
        }
        return json(await googleSession(env, await readJson(request, 16000)));
      }
      if (path === "/v1/session") {
        if (request.method !== "POST")
          return json({ error: "Invalid method" }, 405);
        return json(await signIn(env, await readJson(request, 16000)));
      }
      if (path.startsWith("/v1/")) {
        // Older native clients divide by the protein goal. Fall back to their
        // unconfigured state when the owner has disabled that goal.
        const nativeSummary = (data: object) => {
          if (
            request.headers.has("X-Today-Source") &&
            request.headers.get("X-Today-Targets") !== "1" &&
            "goals" in data &&
            data.goals &&
            typeof data.goals === "object" &&
            "protein" in data.goals &&
            data.goals.protein === 0
          )
            return { ...data, goals: null };
          return data;
        };
        const operation = path.slice(4);
        if (voiceRoute(operation)) {
          const parts = bearer(request)?.split(".") ?? [];
          const both = operation === "voice_both";
          if (parts.length !== (both ? 2 : 1))
            return json({ error: "Unauthorized" }, 401);
          const who = await authenticate(env, parts[0]);
          if (!who || who.kind !== voiceRoutes[operation])
            return json({ error: "Unauthorized" }, 401);
          if (both) {
            const logging = await authenticate(env, parts[1]);
            if (
              logging?.kind !== "log" ||
              logging.userId !== who.userId ||
              !who.parent ||
              logging.parent !== who.parent
            )
              return json({ error: "Unauthorized" }, 401);
          }
          if (request.method !== "POST")
            return json({ error: "Invalid method" }, 405);
          return json(
            await voice(env.DB, await enter(who))(
              operation,
              await readJson(request, 8192),
            ),
          );
        }
        const who = await authenticate(env, bearer(request));
        // Widgets may acknowledge only their own user’s widget requests.
        // Never disclose whether an ID exists or return diagnostic records.
        if (
          path === "/v1/widget" &&
          request.headers.get("X-Today-Receipt") === "report" &&
          request.method === "POST" &&
          who?.kind === "widget"
        ) {
          await limit(env.USER_LIMIT, "widget-report:" + who.userId);
          const event = widgetReceipt.parse(await readJson(request, 512));
          await diagnostics(env.DB).receive(
            who.userId,
            { events: [event] },
            ctx,
          );
          return json({ ok: true });
        }
        // Each kind of credential reaches only its own routes. MCP keys reach none.
        const allowed =
          who?.kind === "session" ||
          (who?.kind === "widget" && path === "/v1/widget") ||
          (who?.kind === "targets" &&
            request.method === "POST" &&
            (path === "/v1/set_target" ||
              path === "/v1/remove_target" ||
              path === "/v1/activity"));
        if (!who || !allowed)
          return json({ error: "Sign in again.", code: "signed_out" }, 401);
        const store = await enter(who);
        if (path === "/v1/widget") {
          // A widget that can receive pushes posts its token. An older Worker
          // ignores the body, so a newer app still gets its totals there. A token
          // this one can't read must not cost the widget its totals either.
          const device =
            who.kind === "widget" && request.method === "POST"
              ? widgetInput.safeParse(await readJson(request, 1024)).data
              : null;
          const totals = await store.totals(true);
          if (who.kind === "widget" && request.method === "POST") {
            const registration =
              device && who.parent
                ? await registerWidget(
                    env,
                    { userId: who.userId, session: who.parent },
                    device,
                    totals,
                  ).catch(() => "registration_failed")
                : "registration_invalid";
            const status =
              registration === "registration_failed"
                ? 503
                : registration === "registration_invalid"
                  ? 400
                  : 200;
            // The totals response still succeeds even when registration fails.
            if (status === 200) trace.operation = registration;
            else
              ctx.waitUntil(
                diagnostics(env.DB)
                  .record(
                    crypto.randomUUID(),
                    "widget",
                    registration,
                    status,
                    Date.now() - trace.started,
                    who.userId,
                  )
                  .catch(() => console.warn("diagnostic write failed")),
              );
            console.info("Widget delivery", registration, status);
          }
          return json(nativeSummary(totals));
        }
        if (who.kind === "targets") {
          const input = await readJson(request, 1024);
          if (path === "/v1/activity") {
            const saved = await store.saveActivity(input);
            // Tells a closed app to stop its hourly updates.
            if (saved.activity?.id !== (input as { id?: string }).id)
              throw new Conflict("Activity isn't counted.");
            return json({
              ...asShown(saved),
              hasEntries: saved.entries.length > 0,
            });
          }
          const result = await store.apply(
            path === "/v1/set_target" ? "set_target" : "remove_target",
            input,
          );
          if (!("day" in result)) throw new Error();
          return json({
            ...asShown(result),
            hasEntries: result.entries.length > 0,
          });
        }
        const me = account(env, who);
        if (path === "/v1/account" && request.method === "GET")
          return json(await me.read());
        if (request.method === "POST")
          switch (path) {
            case "/v1/welcome_goals":
              return json({
                ...nativeSummary(
                  await store.welcomeGoals(await readJson(request, 1024)),
                ),
                chatEnabled: chatOn(env),
                pushAvailable: configured(env),
              });
            case "/v1/activity":
              return json({
                ...nativeSummary(
                  await store.saveActivity(await readJson(request, 1024)),
                ),
                chatEnabled: chatOn(env),
                pushAvailable: configured(env),
              });
            case "/v1/profile": {
              const profile = await me.update(await readJson(request, 1024));
              // Another time zone can mean another day, with other meals.
              changed(who);
              return json(profile);
            }
            case "/v1/create_key":
              return json(await me.createKey(await readJson(request, 1024)));
            case "/v1/revoke_access": {
              const { id, account } = await me.revoke(
                await readJson(request, 1024),
              );
              ctx.waitUntil(endGrants(env, who.userId, id));
              return json(account);
            }
            case "/v1/sign_out":
              await me.signOut();
              return json({ ok: true });
            case "/v1/delete_account":
              await me.remove(await readJson(request, 1024));
              // The account's events are gone, so don't write one for it.
              trace.authenticated = false;
              ctx.waitUntil(endGrants(env, who.userId));
              ctx.waitUntil(
                flushRevocations(env).catch(() =>
                  console.warn("Apple revocation will retry"),
                ),
              );
              return json({ ok: true });
          }
        if (path === "/v1/push" && request.method === "POST") {
          return (await register(env, who, await readJson(request, 1024)))
            ? json({ ok: true })
            : json({ error: "Remote notifications are not configured." }, 503);
        }
        if (path === "/v1/diagnostics") {
          if (request.method === "GET")
            return json({
              events: await diagnostics(env.DB).recent(
                who.userId,
                url.searchParams.get("ref") ?? "",
                url.searchParams.get("issues") === "1",
              ),
            });
          if (request.method === "POST") {
            await diagnostics(env.DB).receive(
              who.userId,
              await readJson(request, 8192),
              ctx,
            );
            return json({ ok: true });
          }
          return json({ error: "Invalid method" }, 405);
        }
        if (request.method === "GET" && path === "/v1/today")
          return json({
            ...nativeSummary(await store.today()),
            chatEnabled: chatOn(env),
            pushAvailable: configured(env),
          });
        if (request.method === "GET" && path === "/v1/changes")
          return json(
            await store.changes(
              z.coerce
                .number()
                .int()
                .nonnegative()
                .parse(url.searchParams.get("after")),
            ),
          );
        if (request.method === "POST") {
          const action = path.slice(4);
          // Refuse before reading a photo or touching the diary.
          if (action === "chat" && !chatOn(env))
            throw new Conflict("Chat is turned off.");
          const input = await readJson(
            request,
            action === "chat"
              ? 4500000
              : // Twenty foods with long labels in any script.
                action === "log_items" || action === "save_items"
                ? 64000
                : 16000,
          );
          if (action === "chat")
            return json(await chat(env, input, await store.today()));
          if (Object.hasOwn(schemas, action))
            return json({
              ...nativeSummary(
                await store.apply(
                  action as Action,
                  input,
                  undefined,
                  false,
                  true,
                ),
              ),
              chatEnabled: chatOn(env),
              pushAvailable: configured(env),
            });
        }
        return json({ error: "Unknown operation" }, 404);
      }
      const resource = env.ORIGIN + "/mcp";
      const oauth = authorizationServer(env);
      if (path === "/authorize" || path === "/apple/callback")
        return await authorize(request, env, oauth.getOAuthApi(env), trace);
      const tools = async (
        req: Request,
        context: ExecutionContext,
        who: { userId: string; zone: string; write: boolean; source?: string },
      ) => {
        const store = await enter(who);
        if (who.source === "chatgpt" || who.source === "claude")
          trace.source = who.source;
        const measured = {
          async apply(action: Action, args: unknown) {
            const started = Date.now();
            let status = 200;
            try {
              return await store.apply(action, args, undefined, true);
            } catch (e) {
              status =
                e instanceof Conflict
                  ? 409
                  : e instanceof z.ZodError || e instanceof SyntaxError
                    ? 400
                    : 503;
              throw e;
            } finally {
              ctx.waitUntil(
                diagnostics(env.DB)
                  .record(
                    trace.id,
                    trace.source,
                    action,
                    status,
                    Date.now() - started,
                    who.userId,
                  )
                  .catch(() => console.warn("diagnostic write failed")),
              );
            }
          },
        };
        return createMcpHandler(() => server(measured, who.write, trace.id), {
          route: "/mcp",
        })(req, env, context);
      };
      const token = bearer(request);
      if (path === "/mcp" && token?.startsWith("today_")) {
        const who = await authenticate(env, token);
        if (who?.kind !== "mcp") {
          const response = json({ error: "Key not accepted" }, 401);
          response.headers.set(
            "WWW-Authenticate",
            `Bearer error="invalid_token", resource_metadata="${env.ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
          );
          return response;
        }
        return await tools(request, ctx, who);
      }
      if (
        path === "/mcp" ||
        path.startsWith("/.well-known/oauth-protected-resource")
      ) {
        const api = new OAuthResourceServer({
          resourceMetadata: {
            resource,
            resource_name: "nackly",
            authorization_servers: [env.ORIGIN],
          },
          requiredScopes: ["diary:read"],
          // KV can keep accepting a revoked grant for a minute or more, so the
          // connection must also exist in D1 on every request.
          validateToken: () => async (r, t) => {
            const valid = await oauth.validateToken<Connection>(r, t, env);
            const zone = valid && (await connected(env, valid.props));
            return zone ? { ...valid, props: { ...valid.props, zone } } : null;
          },
          handler: {
            async fetch(req, _, context) {
              // A client can narrow a token when it refreshes.
              if (!context.auth.scope.includes("diary:read"))
                return insufficientScope(context.auth, ["diary:read"]);
              const { userId, zone, source } =
                context.props as unknown as Connection & { zone: string };
              return tools(req, context, {
                userId: userId!,
                zone,
                source,
                write: canWrite(context.auth.scope),
              });
            },
          },
        });
        return await api.fetch(request, env, ctx);
      }
      if (path.startsWith("/.well-known/") || path.startsWith("/oauth/"))
        return await oauth.fetch(request, env, ctx);
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof TooLarge)
        return json({ error: "Request too large" }, 413);
      if (e instanceof TooMany)
        return path === "/authorize" || path === "/apple/callback"
          ? stopPage("minute")
          : json({ error: "Too many requests. Wait a minute." }, 429);
      if (e instanceof Denied)
        return json({ error: e.message, code: e.code }, e.status);
      if (e instanceof Conflict) return json({ error: e.message }, 409);
      if (
        path.startsWith("/v1/google/") &&
        (e instanceof z.ZodError || e instanceof SyntaxError)
      )
        return json({ error: "Check your sign-in and try again." }, 400);
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        return json(
          {
            error: ["/v1/session", "/v1/profile", "/v1/create_key"].includes(
              path,
            )
              ? "Check what you entered. Names can be up to 60 characters."
              : "Check the fields and portion amounts.",
          },
          400,
        );
      return json(
        { error: "Service unavailable. Refresh before retrying." },
        503,
      );
    }
  },
};
