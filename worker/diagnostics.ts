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
export const incoming = z
  .object({ events: z.array(clientEvent).min(1).max(20) })
  .strict();
export function diagnostics(db: D1Database) {
  const insert = (
    id: string,
    at: number,
    source: string,
    operation: string,
    status: number,
    ms: number,
  ) =>
    db
      .prepare(
        "INSERT INTO diagnostics(request_id,at,source,operation,status,duration) VALUES(?,?,?,?,?,?)",
      )
      .bind(id, at, source, operation, status, ms);
  return {
    // The insert trigger caps the row count. This keeps the seven-day limit.
    async prune(now: number) {
      await db
        .prepare("DELETE FROM diagnostics WHERE at<?")
        .bind(now - 604800000)
        .run();
    },
    async recent(ref = "", issues = false) {
      z.string()
        .regex(/^(?:[a-f0-9]{8})?$/)
        .parse(ref);
      return (
        await db
          .prepare(
            "SELECT request_id AS id,at,source,operation,status,duration FROM diagnostics WHERE at>=? AND (?=0 OR status>=400 OR status=204) AND request_id LIKE ? ORDER BY seq DESC LIMIT 100",
          )
          .bind(Date.now() - 604800000, +issues, ref + "%")
          .all()
      ).results;
    },
    async receive(raw: unknown) {
      const { events } = incoming.parse(raw);
      const now = Date.now();
      const valid = events.filter(
        (e) => e.at >= now - 604800000 && e.at <= now + 60000,
      );
      if (valid.length)
        await db.batch(
          valid.map((e) =>
            insert(
              crypto.randomUUID(),
              Math.min(e.at, now),
              e.source,
              e.operation,
              e.status,
              0,
            ),
          ),
        );
    },
    async record(
      id: string,
      source: string,
      operation: string,
      status: number,
      ms: number,
    ) {
      await insert(id, Date.now(), source, operation, status, ms).run();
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
        ? hint === "app" || hint === "stdio" || hint === "siri"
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
          "voice_menu",
          "voice_log",
          "voice_favorite",
          "voice_both",
        ].includes(name)
        ? name
        : "other"
      : path === "/authorize"
        ? "authorize"
        : path === "/callback"
          ? "callback"
          : path === "/oauth/token"
            ? "token"
            : "other";
  return {
    source,
    operation,
    id: crypto.randomUUID(),
    started: Date.now(),
    authenticated: false,
  };
}
