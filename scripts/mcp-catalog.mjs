// Compute these during development and CI. Worker requests only read the two short versions.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { server } from "../worker/mcp.mjs";

export function version(tools, instructions) {
  // Key and tool order do not affect discovery. Keep array order inside schemas.
  const sorted = [...tools].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const json = JSON.stringify({ tools: sorted, instructions }, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(json).digest("hex").slice(0, 16);
}

export async function discover(write) {
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "today-catalog", version: "1" });
  await server({}, write).connect(remote);
  try {
    await client.connect(local);
    const { tools } = await client.listTools();
    return version(tools, client.getInstructions());
  } finally {
    await client.close();
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const actual = { read: await discover(false), write: await discover(true) };
  writeFileSync(
    new URL("../worker/mcp-catalog.json", import.meta.url),
    JSON.stringify(actual, null, 2) + "\n",
  );
  console.log("MCP catalog", actual);
}
