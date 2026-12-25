import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
const { OWNER_KEY, TODAY_URL } = parseEnv(
  readFileSync(new URL("../.env.owner", import.meta.url), "utf8"),
);
const url = new URL("/v1/diagnostics", TODAY_URL);
if (url.protocol !== "https:" || !OWNER_KEY || OWNER_KEY.length < 32)
  throw Error("Configure the private .env.owner file.");
for (const arg of process.argv.slice(2)) {
  if (arg === "--issues") url.searchParams.set("issues", "1");
  else if (/^[a-f0-9]{8}$/.test(arg)) url.searchParams.set("ref", arg);
  else
    throw Error(
      "Use npm run diagnostics -- [--issues] [eight-character reference]",
    );
}
const r = await fetch(url, {
  headers: { Authorization: "Bearer " + OWNER_KEY },
  redirect: "error",
  signal: AbortSignal.timeout(12000),
});
if (!r.ok) throw Error("Diagnostic query failed (HTTP " + r.status + ")");
const { events } = await r.json();
console.table(
  events.map(({ at, id, source, operation, status, duration }) => ({
    utc: new Date(at).toISOString(),
    ref: id.slice(0, 8),
    source,
    operation,
    status,
    ms: duration,
  })),
);
