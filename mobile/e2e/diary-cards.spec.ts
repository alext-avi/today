import { test, expect, type Page } from "@playwright/test";

const brunch = "Weekend brunch";
const meal = (
  description: string,
  slotId: string | null,
  at: string,
  calories: number,
  protein?: number,
) => ({
  id: description,
  description,
  revision: 1,
  slotId,
  eaten: "2026-12-28T" + at + ":00-05:00",
  serving: "1 serving",
  calories,
  protein: protein ?? 0,
  nutrients: protein == null ? {} : { protein },
  estimated: description === "Chicken wrap",
});
const entries = [
  meal("Apple", "lunch", "12:26", 95, 1),
  meal("Toast", "am", "08:15", 140, 4),
  meal("Chicken wrap", "lunch", "12:20", 480, 33),
  meal("Tea", null, "18:40", 5),
  meal("Eggs", "am", "08:15", 165, 15),
  meal("Orange", "gone", "18:00", 80),
];
async function fixture(page: Page, name = brunch) {
  const slot = (id: string, name: string, time: string) => ({
    id,
    name,
    time,
    revision: 1,
    remind: false,
    remindAt: time,
    customTime: false,
    missing: false,
    count: 0,
  });
  const data = {
    day: "2026-12-28",
    zone: "America/New_York",
    asOf: "2026-12-29T04:55:00.000Z",
    slots: [
      slot("am", name, "08:00"),
      slot("lunch", "Lunch", "12:00"),
      slot("empty", "Dinner", "18:00"),
    ],
    entries: structuredClone(entries),
  };
  await page.clock.install({ time: Date.parse(data.asOf) });
  await page.route("**/v1/today", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), ...data },
    });
  });
  await page.goto("/");
  await expect(page.getByText("6 logged", { exact: true })).toBeVisible();
  return data;
}
const card = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp("^" + name + ",") });

test("meal cards follow diary time, keep independent toggles through refresh and reset tomorrow", async ({
  page,
}, info) => {
  const data = await fixture(page);
  const breakfast = card(page, brunch),
    lunch = card(page, "Lunch"),
    other = card(page, "Unassigned");
  await expect(breakfast).toHaveAttribute("aria-expanded", "true");
  await expect(breakfast).toHaveAccessibleName(
    /2 items, 305 kcal, 19 g protein/,
  );
  await expect(lunch).toHaveAccessibleName(
    /2 items, about 575 kcal, 34 g protein/,
  );
  await expect(other).toHaveAccessibleName(/2 items, 85 kcal, protein unknown/);
  await expect(card(page, "Dinner")).toHaveCount(0);
  await expect(page.getByTestId(/^meal-/)).toHaveCount(6);
  expect(
    await page
      .getByTestId(/^meal-/)
      .evaluateAll((rows) =>
        rows.map((row) => row.getAttribute("data-testid")),
      ),
  ).toEqual([
    "meal-Toast",
    "meal-Eggs",
    "meal-Chicken wrap",
    "meal-Apple",
    "meal-Orange",
    "meal-Tea",
  ]);
  await expect(
    page.getByText("12:20 PM · 1 serving", { exact: true }),
  ).toBeVisible();
  await breakfast.click();
  await expect(page.getByTestId("meal-Eggs")).toHaveCount(0);
  await expect(lunch).toHaveAttribute("aria-expanded", "true");
  await page
    .getByText("Food diary", { exact: true })
    .evaluate((el) => el.scrollIntoView());
  await page.screenshot({ path: info.outputPath("meal-cards.png") });
  await lunch.click();
  await expect(breakfast).toHaveAttribute("aria-expanded", "false");
  await breakfast.click();
  await expect(lunch).toHaveAttribute("aria-expanded", "false");
  data.slots[1].name = "Midday";
  data.entries[0].slotId = "am";
  data.entries[0].nutrients = {};
  await page.clock.fastForward(65000);
  await expect(card(page, "Midday")).toHaveAttribute("aria-expanded", "false");
  await expect(breakfast).toHaveAccessibleName(
    /3 items, 400 kcal, at least 19 g protein/,
  );
  await expect(page.getByTestId("meal-Apple")).toBeVisible();
  data.day = "2026-12-29";
  data.asOf = "2026-12-29T05:01:00.000Z";
  data.entries = [meal("New meal", "lunch", "00:01", 10, 0)];
  data.entries[0].eaten = data.asOf;
  await page.clock.fastForward(300000);
  await expect(card(page, "Midday")).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "Midday")).toHaveAccessibleName(
    /1 item, 10 kcal, 0 g protein/,
  );
  await expect(
    page.getByText("12:01 AM · 1 serving", { exact: true }),
  ).toBeVisible();
  data.entries = [];
  await page.clock.fastForward(65000);
  await expect(page.getByText(/Your first meal will show up/)).toBeVisible();
  await expect(card(page, "Midday")).toHaveCount(0);
});

for (const palette of ["Coast", "Forest", "Midnight"]) {
  test(
    "narrow diary wraps long slot names in " + palette,
    async ({ page }, info) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addInitScript(
        (name) => localStorage.setItem("appearance", name),
        palette,
      );
      const name = "W".repeat(40);
      await fixture(page, name);
      const title = page.getByRole("heading", { name });
      await page
        .getByText("Food diary", { exact: true })
        .evaluate((el) => el.scrollIntoView());
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        expect(
          await title.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              el.scrollHeight <= el.clientHeight &&
              el.clientHeight > 40,
          ),
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath(palette + "-" + colorScheme + "-diary.png"),
        });
      }
    },
  );
}
