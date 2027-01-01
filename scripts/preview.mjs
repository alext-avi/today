import { previewBody } from "./preview-body.mjs";
import { voice, voiceRoute } from "../worker/voice.ts";
import { join } from "node:path";
// Loopback only. The persistent simulator and ephemeral tests never use hosted credentials.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { database } from "../test/database.mjs";
import { diagnostics, widgetReceipt } from "../worker/diagnostics.ts";
import { account } from "../worker/accounts.ts";
import { asShown } from "../mobile/activity.ts";
import { Conflict, diary, schemas } from "../worker/diary.ts";
const persistent = process.argv.includes("--simulator");
const port = persistent
  ? 4189
  : process.argv.includes("--android")
    ? 4190
    : 4187;
const host = "127.0.0.1:" + port;
const db = database(
  persistent ? new URL("../today-preview.sqlite", import.meta.url) : ":memory:",
);
// The real account code, with a made-up person and keys that protect nothing.
const env = {
  DB: db,
  HASH_KEY: "d".repeat(32),
  ENCRYPTION_KEY: "d".repeat(32),
};
const hash = (s) => createHash("sha256").update(s).digest("hex");
const tokens = {
  token: "demo",
  widget: hash("widget:demo"),
  targets: hash("targets:demo"),
  log: hash("voice-log:demo"),
  favorite: hash("voice-favorite:demo"),
};
function person() {
  db.prepare(
    "INSERT OR IGNORE INTO users(id,apple_sub,first_name,zone,created_at) VALUES('demo','demo','Demo','America/New_York',0)",
  )
    .bind()
    .run();
  db.prepare(
    "INSERT OR IGNORE INTO credentials VALUES('demo-session','demo',NULL,'session','demo','demo','iPhone',1,?,?,NULL)",
  )
    .bind(Date.now(), Date.now())
    .run();
  const zone = db
    .prepare("SELECT zone FROM users WHERE id='demo'")
    .bind()
    .first("zone");
  return {
    id: "demo-session",
    kind: "session",
    userId: "demo",
    zone,
    write: true,
  };
}
const service = () => diary(db, "demo", person().zone);
const accountRoutes = {
  account: (me) => me.read(),
  profile: (me, body) => me.update(body),
  create_key: (me, body) => me.createKey(body),
  revoke_access: async (me, body) => (await me.revoke(body)).account,
  sign_out: async () => ({ ok: true }),
  delete_account: async (me, body) => {
    await me.remove(body);
    return { ok: true };
  },
};
if (!process.argv.includes("--empty") && !(await service().today()).goals) {
  await service().apply("set_goals", { calories: 2200, protein: 150 });
  for (const [description, serving, calories, protein] of [
    ["Eggs and toast", "2 eggs, 1 slice", 350, 20],
    ["Chicken salad", "1 bowl", 465, 42],
    ["Greek yogurt", "170 g", 135, 17],
  ]) {
    await service().apply("log_meal", {
      id: crypto.randomUUID(),
      description,
      serving,
      calories,
      protein,
      estimated: true,
    });
  }
}
const mime = {
  html: "text/html",
  js: "application/javascript",
  ttf: "font/ttf",
  png: "image/png",
  css: "text/css",
  ico: "image/x-icon",
};
createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1:4187").pathname;
  const started = Date.now();
  const widgetReport =
    path === "/v1/widget" &&
    req.headers["x-today-receipt"] === "report" &&
    req.method === "POST";
  const send = (status, data, type = "application/json") => {
    const op = path.slice(4);
    if (
      status === 200 &&
      !widgetReport &&
      (["widget", "today", "changes", "welcome_goals"].includes(op) ||
        Object.hasOwn(schemas, op))
    ) {
      const source =
        op === "widget"
          ? req.headers["x-today-source"] === "siri"
            ? "siri"
            : "widget"
          : "app";
      const id = crypto.randomUUID();
      res.setHeader("X-Today-Request-Id", id);
      if (source === "widget") res.setHeader("X-Today-Receipt", "supported");
      void diagnostics(db).record(
        id,
        source,
        op,
        status,
        Date.now() - started,
        "demo",
      );
    }
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
    });
    res.end(type === "application/json" ? JSON.stringify(data) : data);
  };
  try {
    if (req.headers.host !== host) return send(403, {});
    if (path.startsWith("/v1/")) {
      if (widgetReport) {
        if (req.headers.authorization !== "Bearer " + tokens.widget)
          return send(401, {});
        const data = await previewBody(req, 512);
        if (data === null) return send(413, {});
        const event = widgetReceipt.parse(JSON.parse(data));
        await diagnostics(db).receive("demo", { events: [event] });
        return send(200, { ok: true });
      }
      if (path === "/v1/widget") {
        if (req.headers.authorization !== "Bearer " + tokens.widget)
          return send(401, {});
        return send(200, await service().totals(true));
      }
      const op = path.slice(4);
      if (voiceRoute(op)) {
        if (
          req.method !== "POST" ||
          req.headers.authorization !==
            "Bearer " +
              (op === "voice_both"
                ? tokens.favorite + "." + tokens.log
                : op === "voice_favorite"
                  ? tokens.favorite
                  : tokens.log)
        )
          return send(401, {});
        const data = await previewBody(req, 8192);
        if (data === null) return send(413, {});
        return send(200, await voice(db, service())(op, JSON.parse(data)));
      }
      const siri =
        ["/v1/set_target", "/v1/remove_target"].includes(path) &&
        req.headers.authorization === "Bearer " + tokens.targets;
      if (path === "/v1/session" && req.method === "POST")
        return send(200, {
          ...tokens,
          created: !db
            .prepare("SELECT id FROM users WHERE id='demo'")
            .bind()
            .first("id"),
        });
      if (!siri && req.headers.authorization !== "Bearer demo")
        return send(401, { error: "Sign in again.", code: "signed_out" });
      if (path === "/v1/diagnostics" && req.method === "GET")
        return send(200, { events: await diagnostics(db).recent("demo") });
      if (path === "/v1/account")
        return send(200, await account(env, person()).read());
      if (path === "/v1/today") return send(200, await service().today());
      if (path === "/v1/changes") {
        const after = Number(
          new URL(req.url, "http://127.0.0.1:4187").searchParams.get("after"),
        );
        if (!Number.isSafeInteger(after) || after < 0) return send(400, {});
        return send(200, await service().changes(after));
      }
      const action = path.slice(4);
      if (
        req.method !== "POST" ||
        (action !== "diagnostics" &&
          action !== "welcome_goals" &&
          action !== "activity" &&
          !Object.hasOwn(schemas, action) &&
          !Object.hasOwn(accountRoutes, action))
      )
        return send(404, {});
      const body = await previewBody(req, 16384);
      if (body === null) return send(413, {});
      if (action === "diagnostics") {
        await diagnostics(db).receive("demo", JSON.parse(body));
        return send(200, { ok: true });
      }
      if (Object.hasOwn(accountRoutes, action))
        return send(
          200,
          await accountRoutes[action](account(env, person()), JSON.parse(body)),
        );
      if (action === "welcome_goals")
        return send(200, await service().welcomeGoals(JSON.parse(body)));
      if (action === "activity")
        return send(200, await service().saveActivity(JSON.parse(body)));
      const result = await service().apply(
        action,
        JSON.parse(body),
        undefined,
        false,
        true,
      );
      return send(
        200,
        siri
          ? { ...asShown(result), hasEntries: result.entries.length > 0 }
          : result,
      );
    }
    if (persistent) return send(404, {});
    const file =
      path === "/" ? "index.html" : decodeURIComponent(path.slice(1));
    if (!/^[@a-zA-Z0-9_./-]+$/.test(file) || file.includes(".."))
      return send(404, {});
    const data = await readFile(
      process.env.TODAY_ARTIFACTS
        ? join(process.env.TODAY_ARTIFACTS, "dist", file)
        : new URL("../mobile/dist/" + file, import.meta.url),
    );
    send(200, data, mime[file.split(".").pop()] || "application/octet-stream");
  } catch (e) {
    send(e instanceof Conflict ? 409 : 400, {
      error: e instanceof Conflict ? e.message : "Check your demo entry.",
    });
  }
}).listen(port, "127.0.0.1", () => console.log("Today demo at http://" + host));
