import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import assert from "node:assert/strict";
const client = new Client({ name: "today-check", version: "1" });
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--experimental-strip-types", "scripts/stdio.mjs"],
    }),
  );
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const name of [
    "get_today",
    "save_slot",
    "remove_slot",
    "attribute_meal",
  ])
    assert.ok(names.includes(name));
  const reply = await client.callTool({ name: "get_today", arguments: {} });
  assert.ok(!reply.isError && Array.isArray(reply.structuredContent.entries));
  console.log("Local MCP to hosted diary passed");
} finally {
  await client.close();
}
