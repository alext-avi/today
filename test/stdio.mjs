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
  assert.equal((await client.listTools()).tools.length, 11);
  const reply = await client.callTool({ name: "get_today", arguments: {} });
  assert.ok(!reply.isError && Array.isArray(reply.structuredContent.entries));
  console.log("Local MCP to hosted diary passed");
} finally {
  await client.close();
}
