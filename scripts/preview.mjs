import { previewBody } from "./preview-body.mjs";
import { voice, voiceRoute, voiceToken } from "../worker/voice.ts";
import { join } from "node:path";
// Loopback only. The persistent simulator and ephemeral tests never use hosted credentials.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { database } from "../test/database.mjs";
import { diagnostics } from "../worker/diagnostics.ts";
import { Conflict, diary, schemas } from "../worker/diary.ts";
const persistent = process.argv.includes("--simulator");
const port = persistent ? 4189 : 4187;
const host = "127.0.0.1:" + port;
const db = database(
  persistent ? new URL("../today-preview.sqlite", import.meta.url) : ":memory:",
);
const service = () => diary(db, "America/New_York");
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
  const send = (status, data, type = "application/json") => {
    const op = path.slice(4);
    if (
      status === 200 &&
      (["widget", "today", "changes"].includes(op) ||
        Object.hasOwn(schemas, op))
    ) {
      const source =
        op === "widget"
          ? req.headers["x-today-source"] === "siri"
            ? "siri"
            : "widget"
          : "app";
      void diagnostics(db).record(
        crypto.randomUUID(),
        source,
        op,
        status,
        Date.now() - started,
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
      if (path === "/v1/widget") {
        const token = createHash("sha256").update("widget:demo").digest("hex");
        if (req.headers.authorization !== "Bearer " + token)
          return send(401, {});
        return send(200, await service().totals());
      }
      const op = path.slice(4);
      if (voiceRoute(op)) {
        if (
          req.method !== "POST" ||
          req.headers.authorization !== "Bearer " + voiceToken(op, "demo")
        )
          return send(401, {});
        const data = await previewBody(req, 8192);
        if (data === null) return send(413, {});
        return send(200, await voice(db, service())(op, JSON.parse(data)));
      }
      const siri =
        ["/v1/set_target", "/v1/remove_target"].includes(path) &&
        req.headers.authorization ===
          "Bearer " + createHash("sha256").update("targets:demo").digest("hex");
      if (!siri && req.headers.authorization !== "Bearer demo")
        return send(401, { error: "Use demo in the simulator." });
      if (path === "/v1/diagnostics" && req.method === "GET")
        return send(200, { events: await diagnostics(db).recent() });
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
        (action !== "diagnostics" && !Object.hasOwn(schemas, action))
      )
        return send(404, {});
      const body = await previewBody(req, 16384);
      if (body === null) return send(413, {});
      if (action === "diagnostics") {
        await diagnostics(db).receive(JSON.parse(body));
        return send(200, { ok: true });
      }
      const result = await service().apply(action, JSON.parse(body));
      if (siri) {
        const { day, zone, asOf, goals, calories, protein, targets } = result;
        return send(200, {
          day,
          zone,
          asOf,
          goals,
          calories,
          protein,
          targets,
        });
      }
      return send(200, result);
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
      error: "Check your demo entry.",
    });
  }
}).listen(port, "127.0.0.1", () => console.log("Today demo at http://" + host));
