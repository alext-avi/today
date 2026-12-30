import { z } from "zod";
import { schemas } from "./diary.ts";

// Never store headers, URLs, arbitrary strings, message bodies, or exception text.
const clientEvent = z
  .object({
    source: z.enum([
      "app",
      "watch",
      "watch-face",
      "widget",
      "siri",
      "watch-siri",
      "health",
    ]),
    operation: z.enum([
      "refresh",
      "sync",
      "snapshot",
      "activity",
      "export",
      "connection",
      "budget",
      "protein",
      "target",
      "meal",
      "favorite",
      "network",
      "authorize",
    ]),
    status: z.union([
      z.literal(200),
      z.literal(204),
      z.literal(304),
      z.literal(408),
      z.literal(503),
    ]),
    at: z.int().nonnegative(),
  })
  .strict();
export const widgetReceipt = z.strictObject({
  source: z.literal("widget"),
  requestId: z.uuidv4(),
  result: z.enum(["timeline", "superseded", "cached", "unavailable"]),
  at: z.int().nonnegative(),
  ms: z.int().min(0).max(120000),
});
const receipt = z.union([
  widgetReceipt,
  widgetReceipt.extend({
    source: z.literal("app"),
    result: z.enum([
      "decoded",
      "http_error",
      "decode_error",
      "network_error",
      "timeout",
    ]),
  }),
]);
export const incoming = z
  .object({
    events: z
      .array(z.union([clientEvent, receipt]))
      .min(1)
      .max(20),
  })
  .strict();
export function diagnostics(db: D1Database) {
  const insert = (
    id: string,
    at: number,
    source: string,
    operation: string,
    status: number,
    ms: number,
    user: string | null,
  ) =>
    db
      .prepare(
        "INSERT INTO events(request_id,at,source,operation,status,duration,user_id) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(id, at, source, operation, status, ms, user);
  return {
    // The insert trigger caps the row count. This keeps the seven-day limit.
    async prune(now: number) {
      await db
        .prepare("DELETE FROM events WHERE at<?")
        .bind(now - 604800000)
        .run();
    },
    // A person sees only their own events. The operator's view passes null and
    // sees all of them, without user ids, including failures before sign-in.
    async recent(user: string | null, ref = "", issues = false) {
      z.string()
        .regex(/^(?:[a-f0-9]{8})?$/)
        .parse(ref);
      return (
        await db
          .prepare(
            // The inner limit keeps a search that finds nothing from reading everything.
            "SELECT request_id AS id,at,source,operation,status,duration,client_at AS clientAt,client_ms AS clientMs,client_result AS clientResult FROM (SELECT * FROM events WHERE " +
              (user === null ? "?1 IS NULL" : "user_id=?1") +
              " ORDER BY seq DESC LIMIT " +
              (user === null ? 20000 : 2000) +
              ") WHERE at>=? AND (?=0 OR status>=400 OR status=204 OR client_result IN ('cached','unavailable','decode_error','network_error','http_error','timeout')) AND request_id LIKE ? ORDER BY seq DESC LIMIT 100",
          )
          .bind(user, Date.now() - 604800000, +issues, ref + "%")
          .all()
      ).results;
    },
    async receive(
      user: string,
      raw: unknown,
      ctx?: Pick<ExecutionContext, "waitUntil">,
    ) {
      const { events } = incoming.parse(raw);
      const now = Date.now();
      const valid = events.filter(
        (e) => e.at >= now - 604800000 && e.at <= now + 60000,
      );
      if (!valid.length) return;
      const statements = valid.map((e) =>
        "requestId" in e
          ? db
              .prepare(
                "UPDATE events SET client_at=?,client_ms=?,client_result=? WHERE source IN ('app','widget') AND (operation!='changes' OR status>=400) AND request_id=? AND user_id=? AND source=? AND client_at IS NULL AND at>=? AND (source='app' OR operation IN ('widget','register','unregister','unconfigured'))",
              )
              .bind(
                Math.min(e.at, now),
                e.ms,
                e.result,
                e.requestId,
                user,
                e.source,
                now - 604800000,
              )
          : insert(
              crypto.randomUUID(),
              Math.min(e.at, now),
              e.source,
              e.operation,
              e.status,
              0,
              user,
            ),
      );
      const writes = await db.batch(statements);
      if (!ctx) return;
      // Request rows are written asynchronously. Retry only unmatched updates
      // once. Replaying the whole batch would duplicate standalone failures.
      const missed = statements.filter(
        (_, i) => "requestId" in valid[i] && writes[i].meta.changes === 0,
      );
      if (missed.length)
        ctx.waitUntil(
          new Promise<void>((resolve) => setTimeout(resolve, 1000))
            .then(() => db.batch(missed))
            .catch(() => console.warn("diagnostic retry failed")),
        );
    },
    async record(
      id: string,
      source: string,
      operation: string,
      status: number,
      ms: number,
      user: string | null,
    ) {
      await insert(id, Date.now(), source, operation, status, ms, user).run();
    },
  };
}
export function begin(request: Request) {
  const path = new URL(request.url).pathname;
  const hint = request.headers.get("x-today-source");
  const agent = request.headers.get("user-agent") || "";
  const mcp = path === "/mcp";
  const source = mcp
    ? request.headers.get("origin") === "https://chatgpt.com" ||
      /chatgpt|openai/i.test(agent)
      ? "chatgpt"
      : /claude|anthropic/i.test(agent)
        ? "claude"
        : "mcp"
    : path === "/v1/widget"
      ? hint === "siri" || hint === "watch"
        ? hint
        : "widget"
      : path.startsWith("/v1/")
        ? hint === "app" || hint === "siri" || hint === "health"
          ? hint
          : "api"
        : "oauth";
  const name = path.slice(4);
  const operation = mcp
    ? "transport"
    : path.startsWith("/v1/")
      ? Object.hasOwn(schemas, name) ||
        [
          "today",
          "widget",
          "chat",
          "changes",
          "push",
          "session",
          "account",
          "welcome_goals",
          "activity",
          "profile",
          "create_key",
          "revoke_access",
          "sign_out",
          "delete_account",
          "voice_menu",
          "voice_log",
          "voice_favorite",
          "voice_both",
        ].includes(name)
        ? name
        : "other"
      : path === "/authorize"
        ? "authorize"
        : path === "/apple/callback"
          ? "callback"
          : path === "/oauth/token"
            ? "token"
            : path === "/oauth/register"
              ? "register"
              : "other";
  return {
    source,
    operation,
    id: crypto.randomUUID(),
    started: Date.now(),
    authenticated: false,
    user: null as string | null,
  };
}
