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
    await expect(heading(page, "Ask Siri")).toBeVisible();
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
  await page.goto("/#welcome?watch=paired&widgets=2");
  await expect(heading(page, "Welcome to Today")).toBeVisible();
  await shot("welcome-goals");
  await button(page, "Skip for now").click();
  await expect(page.getByText("“Log a meal in Today”")).toBeVisible();
  await shot("welcome-siri");
  await button(page, "Next").click();
  await expect(page.getByText(/isn’t installed on it yet/)).toBeVisible();
  await shot("welcome-watch");
  await button(page, "Next").click();
  await expect(
    page.getByText("✓ 2 Today widgets on this iPhone"),
  ).toBeVisible();
  await page.getByLabel("Show active energy").click();
  await expect(page.getByText("Active energy unavailable")).toBeVisible();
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
  await expect(heading(page, "Ask Siri")).toBeVisible();
});

test("every screen fits a narrow phone in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#welcome");
  await expect(page.getByLabel("Calories · kcal")).toBeVisible();
  for (const next of ["Skip for now", "Next", "Next", "Finish"]) {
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
});

test("Settings can reopen setup and close without changing goals", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Review setup").click();
  await expect(heading(page, "Welcome to Today")).toBeVisible();
  await button(page, "Skip for now").click();
  await expect(heading(page, "Ask Siri")).toBeVisible();
  await button(page, "Close setup").click();
  await expect(page.getByLabel("Settings", { exact: true })).toBeVisible();
});
