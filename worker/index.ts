import { createHash } from "node:crypto";
import {
  OAuthAuthorizationServer,
  OAuthResourceServer,
} from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { authorize, matches } from "./auth.mjs";
import { server } from "./mcp.mjs";
import { diary, Conflict, schemas, type Action } from "./diary.ts";
import { chat } from "./chat.ts";
type Env = {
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
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url),
      path = url.pathname;
    if (url.origin !== env.ORIGIN) return json({ error: "Invalid host" }, 421);
    if (path === "/health")
      return json({ service: "today", ready: !!env.OWNER_KEY });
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
        const key = request.headers
          .get("Authorization")
          ?.match(/^Bearer (.+)$/)?.[1];
        if (
          path === "/v1/widget" &&
          env.OWNER_KEY &&
          matches(
            createHash("sha256")
              .update("widget:" + env.OWNER_KEY)
              .digest("hex"),
            key,
          )
        ) {
          const { day, zone, asOf, goals, calories, protein } =
            await store.today();
          return json({ day, zone, asOf, goals, calories, protein });
        }
        if (!matches(env.OWNER_KEY, key))
          return json({ error: "Check your owner key." }, 401);
        if (request.method === "GET" && path === "/v1/today")
          return json({
            ...(await store.today()),
            chatEnabled: !!env.OPENAI_API_KEY,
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
          if (
            Number(request.headers.get("content-length")) >
            (action === "chat" ? 4500000 : 16000)
          )
            return json({ error: "Request too large" }, 413);
          const input = await request.json();
          if (action === "chat")
            return json(await chat(env, input, await store.today()));
          if (Object.hasOwn(schemas, action))
            return json({
              ...(await store.apply(action as Action, input)),
              chatEnabled: !!env.OPENAI_API_KEY,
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
              return createMcpHandler(
                () => server(store, context.auth.scope.includes("diary:write")),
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
