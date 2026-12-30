import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
test("owner can filter diagnostic sources without diary content", async ({
  page,
  request,
}) => {
  await request.post("/v1/diagnostics", {
    headers: { authorization: "Bearer demo" },
    data: {
      events: [
        { source: "watch", operation: "sync", at: Date.now(), status: 503 },
      ],
    },
  });
  const headers = {
    authorization:
      "Bearer " + createHash("sha256").update("widget:demo").digest("hex"),
  };
  const widget = await request.get("/v1/widget", { headers });
  const report = await request.post("/v1/widget", {
    headers: { ...headers, "X-Today-Receipt": "report" },
    data: {
      requestId: widget.headers()["x-today-request-id"],
      source: "widget",
      result: "cached",
      at: Date.now(),
      ms: 317,
    },
  });
  expect(report.ok()).toBeTruthy();
  expect(report.headers()["x-today-request-id"]).toBeUndefined();
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
  await expect(page.getByText(/App · decoded · .* ms/).first()).toBeVisible();
  await expect(
    page.getByText("Widget · cached · 317 ms").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "watch", exact: true }).click();
  await expect(page.getByText("watch · sync")).toBeVisible();
  await expect(page.getByText("app · today")).toHaveCount(0);
});
