import { test, expect } from "@playwright/test";
test("names, secret keys, sign-out and account deletion", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  const open = async () => {
    await page.getByLabel("Settings", { exact: true }).click();
    await page.getByText("Account and connections").click();
  };
  await page.goto("/");
  await open();
  await page.getByLabel("First name").fill("Sam");
  await page.getByLabel("Last name").fill("");
  await page.getByText("Save name").click();
  await expect(page.getByText("This iPhone", { exact: false })).toBeVisible();
  await expect(page.getByText("Create key")).toBeVisible();

  await page.getByLabel("Key name").fill("Desk script");
  await page.getByText("Create key").click();
  const secret = page.getByTestId("secret-key");
  await expect(secret).toHaveText(/^today_mcp_[\w-]{43}$/);
  const key = await secret.textContent();
  await expect(page.getByTestId("access-Desk script")).toContainText(
    "Read only",
  );
  // The key is shown once. Reopening the screen can't bring it back.
  await page.getByLabel("Close").click();
  await open();
  await expect(page.getByLabel("First name")).toHaveValue("Sam");
  await expect(page.getByTestId("access-Desk script")).toBeVisible();
  await expect(page.getByText(key!)).toHaveCount(0);
  await page.getByText("Revoke Desk script").click();
  await expect(page.getByTestId("access-Desk script")).toHaveCount(0);

  await page.getByText("Sign out").click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  await expect(page.getByText("Food diary")).toHaveCount(0);
  await page.getByText("Open demo diary").click();
  await expect(page.getByText("Food diary")).toBeVisible();
  await open();
  await page.getByText("Delete account").click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
});
test("a revoked session clears the diary from the screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Food diary")).toBeVisible();
  await page.route("**/v1/account", (r) =>
    r.fulfill({
      status: 401,
      json: { error: "Sign in again.", code: "signed_out" },
    }),
  );
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByText("Account and connections").click();
  await expect(page.getByText(/signed out/)).toBeVisible();
  await expect(page.getByText("Food diary")).toHaveCount(0);
});
