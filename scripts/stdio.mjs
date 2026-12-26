// Local clients can use the same tools without exposing an owner key in their config.
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { server } from "../worker/mcp.mjs";
import { Conflict } from "../worker/diary.ts";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const { OWNER_KEY, TODAY_URL: configured = "" } = parseEnv(
  readFileSync(new URL("../.env.owner", import.meta.url), "utf8"),
);
const TODAY_URL = configured.replace(/\/+$/, "");
if (
  !OWNER_KEY ||
  OWNER_KEY.length < 32 ||
  !URL.canParse(TODAY_URL) ||
  new URL(TODAY_URL).protocol !== "https:"
)
  throw Error("Configure TODAY_URL and OWNER_KEY in .env.owner");
const mcp = server(
  {
    async apply(action, args) {
      const read = action === "get_today";
      const res = await fetch(TODAY_URL + "/v1/" + (read ? "today" : action), {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          "X-Today-Source": "stdio",
          Authorization: "Bearer " + OWNER_KEY,
          "content-type": "application/json",
        },
        method: read ? "GET" : "POST",
        body: read ? undefined : JSON.stringify(args),
      });
      const result = await res.json();
      if (!res.ok)
        throw new Conflict(
          (result.error || "Today is unavailable") +
            " · Ref " +
            (res.headers.get("x-today-request-id") || "").slice(0, 8),
        );
      return result;
    },
  },
  true,
);
await mcp.connect(new StdioServerTransport());
