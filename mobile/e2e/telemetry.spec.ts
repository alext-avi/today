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
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
  await expect(page.getByText(/App · decoded · .* ms/).first()).toBeVisible();
  await page.getByRole("button", { name: "watch", exact: true }).click();
  await expect(page.getByText("watch · sync")).toBeVisible();
  await expect(page.getByText("app · today")).toHaveCount(0);
});
