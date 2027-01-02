import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";

test("widget sees only totals and header data and the HealthKit change feed needs the session", async ({
  request,
}) => {
  const owner = { authorization: "Bearer demo" };
  const widget = {
    authorization:
      "Bearer " + createHash("sha256").update("widget:demo").digest("hex"),
  };
  const read = (path: string, headers: typeof owner) =>
    request.get("/v1/" + path, { headers });
  const today = await (await read("today", owner)).json();
  const summary = await (await read("widget", widget)).json();
  expect(summary.hasEntries).toBe(today.entries.length > 0);
  expect(summary.missingSlots).toEqual([]);
  expect(summary.calories).toBe(today.calories);
  expect(summary.protein).toBe(today.protein);
  expect(summary).not.toHaveProperty("entries");
  expect((await read("changes?after=0", widget)).status()).toBe(401);
  expect((await read("changes?after=-1", owner)).status()).toBe(400);
  const changes = await (await read("changes?after=0", owner)).json();
  const last = changes.at(-1)?.seq ?? 0;
  expect(await (await read("changes?after=" + last, owner)).json()).toEqual([]);
});
