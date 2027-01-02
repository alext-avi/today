import { test, expect } from "@playwright/test";
test("set fixed goals, add a favorite, edit, reload, remove and reuse", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const text = (s: string) => page.getByText(s, { exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const amounts = async (cal: string, pro: string) => {
    await page.getByLabel("Calories · kcal").fill(cal);
    await page.getByLabel("Protein · g").fill(pro);
  };
  await page.goto("/");
  await button("Set daily goals").click();
  await amounts("2200", "150");
  await button("Save goals").click();
  await expect(text("2,200")).toBeVisible();
  await page.getByRole("button", { name: /Quick add/ }).click();
  await page.getByLabel("Food", { exact: true }).fill("Eggs on toast");
  await amounts("-1", "18");
  await expect(button("Log meal")).toBeDisabled();
  await amounts("360", "18.462");
  await page.getByLabel(/Save as a favorite/).fill("Breakfast");
  await button("Log meal").click();
  await expect(text("1,840")).toBeVisible();
  // Shown whole, but editing still has the exact amount.
  await expect(text("132")).toBeVisible();
  await expect(text("18 / 150 g")).toBeVisible();
  await expect(page.getByText(/18\.4/)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("dashboard.png") });
  await text("Eggs on toast").click();
  await button("Edit nutrition").click();
  await expect(page.getByLabel("Protein · g")).toHaveValue("18.462");
  await amounts("430", "25");
  await button("Save changes").click();
  await expect(text("1,770")).toBeVisible();
  await page.reload();
  await expect(text("125")).toBeVisible();
  await text("Eggs on toast").click();
  page.once("dialog", (d) => d.accept());
  await button("Delete item").click();
  await expect(text("0 logged")).toBeVisible();
  await page.getByRole("button", { name: /Quick add/ }).click();
  await button("Breakfast").click();
  await page.route(
    "**/v1/log_meal",
    async (r) => {
      await r.fetch();
      await r.abort("connectionreset");
    },
    { times: 1 },
  );
  await button("Log meal").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await button("Log meal").click();
  await expect(text("1,840")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(
    page.getByRole("button", { name: /Quick add/ }),
  ).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  // The phone cases wait for this, so it must never be on the saved copy.
  const live = page.getByTestId("diary-current");
  await expect(live).toBeVisible();
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(
    "**/v1/today",
    async (r) => {
      await held;
      await r.continue();
    },
    { times: 1 },
  );
  await page.reload();
  await expect(text("1,840")).toBeVisible();
  await expect(live).toHaveCount(0);
  answer();
  await expect(live).toBeVisible();
  await page.route("**/v1/today", (r) => r.abort("internetdisconnected"));
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(text("1,840")).toBeVisible();
  await expect(live).toHaveCount(0);
  expect(errors).toEqual([]);
});
