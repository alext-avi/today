import { version, discover } from "../scripts/mcp-catalog.mjs";
import versions from "../worker/mcp-catalog.json" with { type: "json" };

import assert from "node:assert/strict";
import test from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { server } from "../worker/mcp.mjs";

test("get_today reports only the tools offered to this connection", async () => {
  assert.notEqual(versions.read, versions.write);
  for (const write of [true, false]) {
    const [local, remote] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "catalog-test", version: "1" });
    const diary = { apply: async () => ({ calories: 320 }) };
    await server(diary, write).connect(remote);
    try {
      await client.connect(local);
      const { tools } = await client.listTools();
      const reply = await client.callTool({ name: "get_today", arguments: {} });
      const { mcpCatalog, calories } = reply.structuredContent;
      assert.equal(calories, 320);
      assert.deepEqual(
        JSON.parse(reply.content[0].text),
        reply.structuredContent,
      );
      assert.deepEqual(mcpCatalog.tools, tools.map((t) => t.name).sort());
      assert.equal(mcpCatalog.tools.includes("set_target"), write);
      assert.match(mcpCatalog.version, /^[a-f0-9]{16}$/);
      assert.equal(mcpCatalog.version, write ? versions.write : versions.read);
    } finally {
      await client.close();
    }
  }
});

test("catalog versions match both live MCP listings", async () => {
  assert.deepEqual(
    { read: await discover(false), write: await discover(true) },
    versions,
    "Run npm run mcp:catalog after changing advertised tools",
  );
});

test("catalog tracks advertised metadata but ignores key and tool ordering", () => {
  const a = {
    name: "a",
    description: "read",
    inputSchema: { type: "object", properties: {} },
  };
  const b = { name: "b" };
  const base = version([a, b], "instructions");
  assert.equal(
    version(
      [
        b,
        {
          inputSchema: { properties: {}, type: "object" },
          description: "read",
          name: "a",
        },
      ],
      "instructions",
    ),
    base,
  );
  for (const tools of [
    [a],
    [a, b, { name: "c" }],
    [{ ...a, name: "x" }, b],
    [{ ...a, description: "changed" }, b],
    [
      {
        ...a,
        inputSchema: { type: "object", properties: { id: { type: "string" } } },
      },
      b,
    ],
    [{ ...a, annotations: { readOnlyHint: true } }, b],
  ])
    assert.notEqual(version(tools, "instructions"), base);
  assert.notEqual(version([a, b], "updated"), base);
});
