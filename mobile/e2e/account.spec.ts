import { test, expect } from "@playwright/test";
test("names, secret keys, sign-out and account deletion", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  const open = async (name: string) => {
    await page.getByLabel("Settings", { exact: true }).click();
    await page.getByRole("button", { name, exact: true }).click();
  };
  await page.goto("/");
  await open("Account");
  await page.getByLabel("First name").fill("Sam");
  await page.getByLabel("Last name").fill("");
  await page.getByText("Save name").click();
  await expect(page.getByText("Save name")).toBeEnabled();
  await page.getByLabel("Back").click();
  await page.getByRole("button", { name: "Connections" }).click();
  await expect(page.getByText(/^This iPhone · Signed in/)).toBeVisible();
  // Claude and ChatGPT need only the address, so the key form stays out of the way.
  await expect(page.getByText(/You don’t need a key/)).toBeVisible();
  await expect(page.getByText("Create key")).toHaveCount(0);
  await page.getByText("Make a secret key").click();
  await page.getByLabel("Key name").fill("Desk script");
  await page.getByText("Create key").click();
  const secret = page.getByTestId("secret-key");
  await expect(secret).toHaveText(/^today_mcp_[\w-]{43}$/);
  const key = await secret.textContent();
  await expect(page.getByTestId("access-Desk script")).toContainText(
    "Read only",
  );
  // The key is shown once. Reopening the screen can't bring it back.
  await page.getByLabel("Back").click();
  await page.getByRole("button", { name: "Connections" }).click();
  await expect(page.getByTestId("access-Desk script")).toBeVisible();
  await expect(page.getByText(key!)).toHaveCount(0);
  await page.getByText("Revoke Desk script").click();
  await expect(page.getByTestId("access-Desk script")).toHaveCount(0);

  await page.getByLabel("Close").click();
  await open("Account");
  await expect(page.getByLabel("First name")).toHaveValue("Sam");
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  await expect(page.getByText("Food diary")).toHaveCount(0);
  await page.getByText("Open demo diary").click();
  await expect(page.getByText("Food diary")).toBeVisible();
  await open("Account");
  await page.getByText("Delete account").click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  await expect(page.getByText("Your diary is deleted")).toBeVisible();
  await expect(page.getByText(/right where you left it/)).toHaveCount(0);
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
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByText(/signed out/)).toBeVisible();
  await expect(page.getByText(/right where you left it/)).toHaveCount(0);
  await expect(page.getByText("Food diary")).toHaveCount(0);
});
test("signing out works without a connection", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByText("Save name")).toBeVisible();
  await page.route("**/v1/sign_out", (r) => r.abort());
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  await expect(page.getByText("Food diary")).toHaveCount(0);
});
test("signing out works when the account never loaded", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.route("**/v1/account", (r) => r.abort());
  await page.route("**/v1/sign_out", (r) => r.abort());
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByText("Load account")).toBeVisible();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  await expect(page.getByText("Food diary")).toHaveCount(0);
});
test("a confirmed revoke waits for a refresh already running", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await page.getByText("Make a secret key").click();
  await page.getByLabel("Key name").fill("Lost laptop");
  await page.getByText("Create key").click();
  await expect(page.getByTestId("access-Lost laptop")).toBeVisible();
  let refreshing = false;
  await page.route("**/v1/today", async (r) => {
    refreshing = true;
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  // Start a refresh while the question is on screen, then confirm.
  await page.evaluate(() => {
    window.confirm = () => {
      document.dispatchEvent(new Event("visibilitychange"));
      return true;
    };
  });
  await page.getByText("Revoke Lost laptop").click();
  await expect(page.getByTestId("access-Lost laptop")).toHaveCount(0);
  expect(refreshing).toBe(true);
});

test("a key issued while the panel closes is shown once on reopening", async ({
  page,
}) => {
  await page.goto("/");
  const open = async () => {
    await page.getByLabel("Settings", { exact: true }).click();
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
  };
  await open();
  let permit!: () => void;
  const ready = new Promise<void>((resolve) => {
    permit = resolve;
  });
  await page.route("**/v1/create_key", async (route) => {
    await ready;
    await route.continue();
  });
  await page.getByText("Make a secret key").click();
  await page.getByLabel("Key name").fill("Delayed key");
  const started = page.waitForRequest("**/v1/create_key");
  await page.getByText("Create key").click();
  await started;
  await page.getByLabel("Close").click();
  const loaded = page.waitForResponse("**/v1/account");
  permit();
  await loaded;
  await open();
  await expect(page.getByTestId("secret-key")).toHaveText(
    /^today_mcp_[\w-]{43}$/,
  );
  await page.getByLabel("Close").click();
  await open();
  await expect(page.getByTestId("access-Delayed key")).toBeVisible();
  await expect(page.getByTestId("secret-key")).toHaveCount(0);
});
