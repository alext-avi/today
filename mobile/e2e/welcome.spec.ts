import { test, expect, type Page } from "@playwright/test";

const headers = { authorization: "Bearer demo" };
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name });

test("goals save the entered values and keep targets the screen hides", async ({
  page,
  request,
}) => {
  const read = async () => (await request.get("/v1/today", { headers })).json();
  const before = await read();
  const restore = {
    calories: before.goals?.calories ?? 2000,
    calorieDirection: before.goals?.calorieDirection ?? "max",
    targets: (
      before.targets as {
        key: string;
        amount: number;
        direction: string;
        pinned: boolean;
      }[]
    ).map(({ key, amount, direction, pinned }) => ({
      key,
      amount,
      direction,
      pinned,
    })),
  };
  try {
    await request.post("/v1/set_goals", {
      headers,
      data: {
        calories: 2000,
        targets: [
          { key: "fiber", amount: 25, direction: "min", pinned: false },
          { key: "protein", amount: 120, direction: "min" },
        ],
      },
    });
    await page.goto("/#welcome?name=Sam");
    await expect(heading(page, "Welcome, Sam")).toBeVisible();
    const calories = page.getByLabel("Calories · kcal", { exact: true });
    await expect(calories).toHaveValue("2000");
    await expect(page.getByText(/height|weight|\bage\b/i)).toHaveCount(0);
    await calories.fill("2100.5");
    await expect(page.getByText(/whole number/)).toBeVisible();
    await expect(button(page, "Save goals")).toBeDisabled();
    await calories.fill("2100");
    await page
      .getByLabel("Protein · g · optional", { exact: true })
      .fill("130");
    await page.route("**/v1/welcome_goals", (route) => route.abort(), {
      times: 1,
    });
    await button(page, "Save goals").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(calories).toHaveValue("2100");
    expect((await read()).goals.calories).toBe(2000);
    await button(page, "Save goals").click();
    await expect(heading(page, "Count your activity")).toBeVisible();
    const after = await read();
    expect(after.goals.calories).toBe(2100);
    expect(
      after.targets.map((t: { key: string; amount: number }) => [
        t.key,
        t.amount,
      ]),
    ).toEqual([
      ["fiber", 25],
      ["protein", 130],
    ]);
  } finally {
    await request.post("/v1/set_goals", { headers, data: restore });
  }
});

test("every screen can be skipped and shows its connection status", async ({
  page,
}, info) => {
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(name + ".png"), fullPage: true });
  let saved = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") saved++;
  });
  await page.route("**/v1/account", (route) =>
    route.fulfill({ json: { firstName: null, access: [] } }),
  );
  await page.goto("/#welcome?watch=paired&widgets=2");
  await expect(heading(page, "Welcome to Today")).toBeVisible();
  await shot("welcome-goals");
  await button(page, "Skip for now").click();
  await expect(heading(page, "Count your activity")).toBeVisible();
  await button(page, "No thanks").click();
  await expect(page.getByText("No chat app is connected yet")).toBeVisible();
  await expect(page.getByTestId("mcp-address")).toHaveText(
    "http://127.0.0.1:4187/mcp",
  );
  await expect(page.getByText(/two eggs and sourdough/)).toBeVisible();
  await shot("welcome-chat");
  await button(page, "Next").click();
  await expect(page.getByText("“Log a meal in Today”")).toBeVisible();
  await shot("welcome-siri");
  await button(page, "Next").click();
  await expect(page.getByText(/isn’t installed on it yet/)).toBeVisible();
  await shot("welcome-watch");
  await button(page, "Next").click();
  await expect(
    page.getByText("✓ 2 Today widgets on this iPhone"),
  ).toBeVisible();
  await shot("welcome-widgets");
  await button(page, "Back").click();
  await expect(heading(page, "See today on your wrist")).toBeVisible();
  await button(page, "Next").click();
  await button(page, "Finish").click();
  await expect(page.getByText("Welcome closed")).toBeVisible();
  expect(saved).toBe(0);
});

test("a failed check or refused Health access is never shown as connected", async ({
  page,
}) => {
  await page.goto("/#welcome?deny");
  await button(page, "Skip for now").click();
  await button(page, "No thanks").click();
  await expect(page.getByText("Couldn’t check your chat apps")).toBeVisible();
  await button(page, "Next").click();
  await button(page, "Next").click();
  await expect(page.getByText("Couldn’t check your Apple Watch")).toBeVisible();
  await button(page, "Next").click();
  await expect(page.getByText("Couldn’t check your widgets")).toBeVisible();
  await page.getByLabel("Export food diary").click();
  await expect(page.getByRole("alert")).toContainText("Health app");
  await expect(page.getByText(/Health is blocking Today/)).toBeVisible();
  await expect(page.getByLabel("Export food diary")).not.toBeChecked();
  await button(page, "Close setup").click();
  await expect(page.getByText("Welcome closed")).toBeVisible();
});

test("goals can't be saved before the diary loads", async ({ page }) => {
  await page.goto("/#welcome?loading");
  await expect(page.getByText(/diary hasn’t loaded/)).toBeVisible();
  await expect(button(page, "Save goals")).toBeDisabled();
  await button(page, "Skip for now").click();
  await button(page, "Next").click();
  await expect(heading(page, "Connect Claude or ChatGPT")).toBeVisible();
});

test("every screen fits a narrow phone in dark mode", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#welcome");
  await expect(page.getByLabel("Calories · kcal")).toBeVisible();
  for (const next of [
    "Skip for now",
    "Count my activity",
    "Next",
    "Next",
    "Next",
    "Next",
    "Finish",
  ]) {
    await expect(button(page, next)).toBeVisible();
    // The page scrolls inside a view, so measure elements, not the document.
    const outside = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#root *"))
        .filter((e) => {
          const { left, right, width } = e.getBoundingClientRect();
          return width > 0 && (left < -1 || right > window.innerWidth + 1);
        })
        .map((e) => e.textContent?.slice(0, 60)),
    );
    expect(outside).toEqual([]);
    const color = await page
      .getByRole("heading")
      .evaluate((e) => getComputedStyle(e).color.match(/\d+/g)!.map(Number));
    expect(Math.min(...color.slice(0, 3))).toBeGreaterThan(150);
    await button(page, next).click();
  }
  await request.post("/v1/set_activity", {
    headers: { authorization: "Bearer demo" },
    data: { level: "off" },
  });
});

test("Settings can reopen setup and close without changing goals", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Review setup").click();
  await expect(heading(page, "Welcome, Demo")).toBeVisible();
  await button(page, "Skip for now").click();
  await button(page, "Next").click();
  await expect(heading(page, "Connect Claude or ChatGPT")).toBeVisible();
  await expect(page.getByText(/Missing meal or nutrient tools/)).toBeVisible();
  const refreshed = page.waitForResponse(
    (response) => response.url().endsWith("/v1/today") && response.ok(),
  );
  await button(page, "Close setup").click();
  await refreshed;
  await expect(page.getByLabel("Settings", { exact: true })).toBeVisible();
});

test("the chat step copies the address and shows what is connected", async ({
  page,
  request,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const made = await request.post("/v1/create_key", {
    headers,
    data: { name: "Test client", write: false, days: 30 },
  });
  const { id } = await made.json();
  try {
    await page.goto("/#welcome");
    await button(page, "Skip for now").click();
    await button(page, "No thanks").click();
    await expect(
      page.getByText(/Secret key “Test client” · Read only, .* · Added/),
    ).toBeVisible();
    await button(page, "Copy address").click();
    await expect(button(page, "Copied")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "http://127.0.0.1:4187/mcp",
    );
  } finally {
    await request.post("/v1/revoke_access", { headers, data: { id } });
  }
  // Coming back to the app checks again.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(page.getByText(/Test client/)).toHaveCount(0);
});

test("a saved Health choice isn't reported as failed when the diary can't refresh", async ({
  page,
}) => {
  // Stands in for the iPhone's Health module, which the browser lacks.
  await page.addInitScript(() => {
    const native = new Proxy(
      {},
      {
        get: (_, name) =>
          name === "outcomes"
            ? async () => []
            : name === "voiceEstimates" || name === "slotAlertsEnabled"
              ? () => false
              : async () => (name === "activity" ? 1234.4 : null),
      },
    );
    Object.assign(globalThis, {
      ExpoDomWebView: { expoModulesProxy: { TodayNative: native } },
    });
  });
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Review setup").click();
  await button(page, "Skip for now").click();
  await button(page, "No thanks").click();
  for (let i = 0; i < 3; i++) await button(page, "Next").click();
  const diary = page.getByLabel("Export food diary");
  await expect(diary).not.toBeChecked();
  await page.route("**/v1/today", (route) => route.abort());
  await diary.click();
  await expect(diary).toBeChecked();
  await expect(page.getByRole("alert")).toHaveText(/Your choice is saved/);
});

test("a slow old account check can't undo a newer one", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let calls = 0;
  await page.route("**/v1/account", async (route) => {
    const json = { firstName: null, access: [] };
    if (++calls > 1) return route.fulfill({ json });
    await held;
    await route.abort();
  });
  await page.goto("/#welcome");
  await button(page, "Skip for now").click();
  await button(page, "No thanks").click();
  await expect(page.getByText("Checking…")).toBeVisible();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  const status = page.getByText("No chat app is connected yet");
  await expect(status).toBeVisible();
  const failed = page.waitForEvent("requestfailed");
  release();
  await failed;
  await page.waitForTimeout(200);
  await expect(status).toBeVisible();
});

test("a connection made on a computer shows up while the step is open", async ({
  page,
}) => {
  await page.clock.install();
  let access: object[] = [];
  await page.route("**/v1/account", (route) =>
    route.fulfill({ json: { firstName: null, access } }),
  );
  await page.goto("/#welcome");
  await button(page, "Skip for now").click();
  await button(page, "No thanks").click();
  const none = page.getByText("No chat app is connected yet");
  await expect(none).toBeVisible();
  await expect(none).toHaveAttribute("aria-live", "polite");
  const now = await page.evaluate(() => Date.now());
  access = [
    {
      id: "1",
      kind: "connection",
      name: "Claude",
      write: true,
      createdAt: now,
      usedAt: now,
      expiresAt: now + 30 * 86400000,
      current: false,
    },
  ];
  await page.clock.runFor(11000);
  await expect(page.getByText(/✓ Claude is connected/)).toBeVisible();
  await button(page, "Skip chat setup").click();
  await expect(heading(page, "Ask Siri")).toBeVisible();
});

test("copying says so when the browser has no clipboard", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.goto("/#welcome");
  await button(page, "Skip for now").click();
  await button(page, "No thanks").click();
  await button(page, "Copy address").click();
  await expect(page.getByRole("alert")).toHaveText(/Couldn’t copy/);
});

test("a session revoked during setup signs the person out", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.route("**/v1/account", (route) =>
    route.fulfill({ status: 401, json: { code: "signed_out", error: "" } }),
  );
  await button(page, "Review setup").click();
  await expect(page.getByText(/You’ve been signed out/)).toBeVisible();
  await expect(heading(page, "Welcome to Today")).toHaveCount(0);
});
