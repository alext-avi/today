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
  nutrients: (protein == null ? {} : { protein }) as Record<string, number>,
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
async function fixture(page: Page, name = brunch, meals = entries) {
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
    entries: structuredClone(meals),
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
  await expect(
    page.getByText(meals.length + " logged", { exact: true }),
  ).toBeVisible();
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
  data.entries[5].nutrients = { protein: 0.4 };
  await page.clock.fastForward(65000);
  await expect(card(page, "Midday")).toHaveAttribute("aria-expanded", "false");
  await expect(breakfast).toHaveAccessibleName(
    /3 items, 400 kcal, at least 19 g protein/,
  );
  await expect(
    page.getByText("400 kcal · 19 g logged", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("85 kcal · 0 g logged", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("meal-Apple")).toBeVisible();
  // A card that empties and fills again on the same day stays collapsed.
  const wrap = data.entries[2];
  wrap.slotId = "am";
  await page.clock.fastForward(65000);
  await expect(card(page, "Midday")).toHaveCount(0);
  wrap.slotId = "lunch";
  await page.clock.fastForward(65000);
  await expect(card(page, "Midday")).toHaveAttribute("aria-expanded", "false");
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

const long: ReturnType<typeof meal>[] = [
  {
    ...meal(
      "Slow roasted salmon with lemon, dill and new potatoes",
      "am",
      "08:10",
      1480,
    ),
    serving: "½ portion of the large family tray",
    estimated: true,
    nutrients: {
      protein: 9,
      fiber: 1,
      carbohydrate: 3,
      fat: 15,
      vitaminD: 1.5,
    },
  },
  {
    ...meal("Wholegrain toast with peanut butter", "am", "08:20", 310),
    nutrients: { protein: 11, fiber: 4, carbohydrate: 28, saturatedFat: 12 },
  },
];
for (const palette of ["Coast", "Forest", "Midnight"]) {
  test(
    "long names and many nutrients stay readable in " + palette,
    async ({ page }, info) => {
      await page.addInitScript(
        (name) => localStorage.setItem("appearance", name),
        palette,
      );
      const name = "W".repeat(40);
      await fixture(page, name, long);
      const heading = page.getByRole("heading", { name });
      const rows = page.getByTestId(/^meal-/);
      await expect(rows).toHaveCount(2);
      // 200 px has the same room as text at 200% on a 400 px phone.
      for (const width of [393, 343, 320, 200]) {
        await page.setViewportSize({ width, height: 852 });
        await page
          .getByText("Food diary", { exact: true })
          .evaluate((el) => el.scrollIntoView());
        // The app lays out again shortly after the window changes.
        const title = page.getByText(long[0].description, { exact: true });
        await expect
          .poll(
            async () =>
              (await title.boundingBox())!.width /
              (await rows.first().boundingBox())!.width,
            { message: width + " px" },
          )
          .toBeGreaterThan(width < 330 ? 0.75 : 0.55);
        for (const row of await rows.all()) {
          const problems = () =>
            row.evaluate(async (el, whole) => {
              await document.fonts.ready;
              const box = el.getBoundingClientRect();
              const found: string[] = [];
              const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
              const range = document.createRange();
              for (let n = walk.nextNode(); n; n = walk.nextNode()) {
                const text = n.textContent!;
                const unit =
                  whole && /\d\sg\s\w+\s·/.test(text)
                    ? /[^·]+(?=\s·|$)/g
                    : /\S+/g;
                for (const part of text.matchAll(unit)) {
                  const start =
                    part.index + part[0].length - part[0].trimStart().length;
                  range.setStart(n, start);
                  range.setEnd(n, part.index + part[0].trimEnd().length);
                  // A space at the end of a line may hang over the edge, so check words only.
                  const at = range.getBoundingClientRect();
                  if (at.left < box.left - 1 || at.right > box.right + 1)
                    found.push("outside the row: " + part[0]);
                  const lines = new Set(
                    Array.from(range.getClientRects(), (r) =>
                      Math.round(r.top),
                    ),
                  );
                  if (lines.size > 1) found.push("split: " + part[0]);
                }
              }
              return found;
            }, width > 260);
          await expect.poll(problems, { message: width + " px" }).toEqual([]);
        }
        expect
          .soft(
            await heading.evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth &&
                el.scrollHeight <= el.clientHeight,
            ),
            width + " px",
          )
          .toBe(true);
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await page.screenshot({
            path: info.outputPath(
              ["rows", palette, width, colorScheme].join("-") + ".png",
            ),
          });
        }
      }
      await expect(
        rows.first().getByText(/15 g fat · 1.5 µg vitamin D$/),
      ).toBeVisible();
      await expect(rows.first()).toHaveRole("button");
      await expect(rows.first()).toHaveAccessibleName(
        /^Slow roasted .* potatoes, about 1,480 kcal, 8:10 AM, ½ portion .* tray, 9 g protein · .* vitamin D$/,
      );
      await rows.first().click();
      await expect(page.getByLabel("Food", { exact: true })).toHaveValue(
        long[0].description,
      );
    },
  );
}
