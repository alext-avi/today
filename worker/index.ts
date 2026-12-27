import { voice, voiceAuthorized, voiceRoute } from "./voice.ts";
import { type PushEnv, configured, dispatch, register } from "./push.ts";
import {
  OAuthAuthorizationServer,
  OAuthResourceServer,
} from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { authorize } from "./auth.mjs";
import {
  matches,
  matchesTargets,
  matchesWidget,
  validOwnerKey,
} from "./credentials.mjs";
import { server } from "./mcp.mjs";
import { diary, Conflict, schemas, type Action } from "./diary.ts";
import { begin, diagnostics } from "./diagnostics.ts";
import { chat } from "./chat.ts";
type Env = PushEnv & {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  ORIGIN: string;
  OWNER_GITHUB_ID?: string;
  OWNER_KEY: string;
  ZONE: string;
  OPENAI_API_KEY?: string;
  CHAT_MODEL?: string;
};
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
class TooLarge extends Error {}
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
    if (new Date(controller.scheduledTime).getUTCMinutes() === 0)
      ctx.waitUntil(
        diagnostics(env.DB)
          .prune(controller.scheduledTime)
          .catch(() => console.warn("diagnostic cleanup failed")),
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
      ctx.waitUntil(
        diagnostics(env.DB)
          .record(
            trace.id,
            trace.source,
            trace.operation,
            response.status,
            duration,
          )
          .catch(() => console.warn("diagnostic write failed")),
      );
    }
    const out = new Response(response.body, response);
    out.headers.set("X-Today-Request-Id", trace.id);
    return out;
  },
};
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
      // matches() rejects keys under 32 characters, so readiness must too.
      return json({
        service: "today",
        ready: validOwnerKey(env.OWNER_KEY),
      });
    const origin = request.headers.get("origin");
    if (
      path === "/mcp" &&
      origin &&
      ![env.ORIGIN, "https://chatgpt.com"].includes(origin)
    )
      return json({ error: "Invalid origin" }, 403);
    const store = diary(env.DB, env.ZONE);
    try {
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
        const key = request.headers
          .get("Authorization")
          ?.match(/^Bearer (.+)$/)?.[1];
        const operation = path.slice(4);
        if (voiceRoute(operation)) {
          if (!voiceAuthorized(operation, env.OWNER_KEY, key))
            return json({ error: "Unauthorized" }, 401);
          trace.authenticated = true;
          if (request.method !== "POST")
            return json({ error: "Invalid method" }, 405);
          return json(
            await voice(env.DB, store)(
              operation,
              await readJson(request, 8192),
            ),
          );
        }
        if (path === "/v1/widget" && matchesWidget(env.OWNER_KEY, key)) {
          trace.authenticated = true;
          return json(nativeSummary(await store.totals()));
        }
        if (
          request.method === "POST" &&
          (path === "/v1/set_target" || path === "/v1/remove_target") &&
          matchesTargets(env.OWNER_KEY, key)
        ) {
          trace.authenticated = true;
          const result = await store.apply(
            path === "/v1/set_target" ? "set_target" : "remove_target",
            await readJson(request, 1024),
          );
          if (!("day" in result)) throw new Error();
          const { day, zone, asOf, goals, calories, protein, targets } = result;
          return json({ day, zone, asOf, goals, calories, protein, targets });
        }
        if (!matches(env.OWNER_KEY, key))
          return json({ error: "Check your owner key." }, 401);
        trace.authenticated = true;
        if (path === "/v1/push" && request.method === "POST") {
          return (await register(env, await readJson(request, 1024)))
            ? json({ ok: true })
            : json({ error: "Remote notifications are not configured." }, 503);
        }
        if (path === "/v1/diagnostics") {
          if (request.method === "GET")
            return json({
              events: await diagnostics(env.DB).recent(
                url.searchParams.get("ref") ?? "",
                url.searchParams.get("issues") === "1",
              ),
            });
          if (request.method === "POST") {
            await diagnostics(env.DB).receive(await readJson(request, 8192));
            return json({ ok: true });
          }
          return json({ error: "Invalid method" }, 405);
        }
        if (request.method === "GET" && path === "/v1/today")
          return json({
            ...nativeSummary(await store.today()),
            chatEnabled: !!env.OPENAI_API_KEY,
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
          const input = await readJson(
            request,
            action === "chat" ? 4500000 : 16000,
          );
          if (action === "chat")
            return json(await chat(env, input, await store.today()));
          if (Object.hasOwn(schemas, action))
            return json({
              ...nativeSummary(await store.apply(action as Action, input)),
              chatEnabled: !!env.OPENAI_API_KEY,
              pushAvailable: configured(env),
            });
        }
        return json({ error: "Unknown operation" }, 404);
      }
      const resource = env.ORIGIN + "/mcp";
      const oauth = new OAuthAuthorizationServer({
        issuer: env.ORIGIN,
        resources: [resource],
        defaultResource: resource,
        scopesSupported: ["diary:read", "diary:write", "offline_access"],
        accessTokenTTL: 600,
        refreshTokenTTL: 2592000,
        clientRegistrationEndpoint: "/oauth/register",
        clientRegistrationTTL: 86400,
        clientIdMetadataDocumentEnabled: true,
      });
      if (path === "/authorize" || path === "/callback")
        return await authorize(request, env, oauth.getOAuthApi(env));
      if (
        path === "/mcp" ||
        path.startsWith("/.well-known/oauth-protected-resource")
      ) {
        const api = new OAuthResourceServer({
          resourceMetadata: { resource, authorization_servers: [env.ORIGIN] },
          requiredScopes: ["diary:read", "diary:write"],
          validateToken: () => (r, t) => oauth.validateToken(r, t, env),
          handler: {
            async fetch(req, _, context) {
              if (
                context.auth.userId !== (env.OWNER_GITHUB_ID || "owner") ||
                !context.auth.scope.includes("diary:read")
              )
                return json({ error: "Forbidden" }, 403);
              trace.authenticated = true;
              const client = (context.props as { source?: string } | undefined)
                ?.source;
              if (client === "chatgpt" || client === "claude")
                trace.source = client;
              const measured = {
                async apply(action: Action, args: unknown) {
                  const started = Date.now();
                  let status = 200;
                  try {
                    return await store.apply(action, args);
                  } catch (e) {
                    status =
                      e instanceof Conflict
                        ? 409
                        : e instanceof z.ZodError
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
                        )
                        .catch(() => console.warn("diagnostic write failed")),
                    );
                  }
                },
              };
              return createMcpHandler(
                () =>
                  server(
                    measured,
                    context.auth.scope.includes("diary:write"),
                    trace.id,
                  ),
                { route: "/mcp" },
              )(req, env, context);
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
      if (e instanceof Conflict) return json({ error: e.message }, 409);
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        return json({ error: "Check the fields and portion amounts." }, 400);
      return json(
        { error: "Service unavailable. Refresh before retrying." },
        503,
      );
    }
  },
};
