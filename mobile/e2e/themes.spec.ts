import { test, expect } from "@playwright/test";
test("bad cache recovers and appearance persists independently of the diary", async ({
  page,
  request,
}, info) => {
  const get = async () =>
    (
      await request.get("/v1/today", {
        headers: { authorization: "Bearer demo" },
      })
    ).json();
  await request.post("/v1/set_goals", {
    headers: { authorization: "Bearer demo" },
    data: { calories: 2200, protein: 150 },
  });
  const before = await get();
  await page.addInitScript(() => localStorage.setItem("today", "{unfinished"));
  await page.goto("/");
  const settings = page.getByLabel("Settings", { exact: true });
  for (const name of ["Forest", "Coast", "Midnight"]) {
    await expect(page.getByLabel(/by now/)).toBeVisible();
    await settings.click();
    await page
      .getByRole("button", { name: "Siri and widgets", exact: true })
      .click();
    const option = page.getByRole("radio", { name, exact: true });
    await option.click();
    await expect(option).toBeChecked();
    await page.getByLabel("Close", { exact: true }).click();
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({
        path: info.outputPath(`${name}-${colorScheme}.png`),
      });
    }
    await page.reload();
    await expect(page.getByLabel(/by now/)).toBeVisible();
    await settings.click();
    await page
      .getByRole("button", { name: "Siri and widgets", exact: true })
      .click();
    await expect(option).toBeChecked();
    await page.getByLabel("Close", { exact: true }).click();
  }
  expect((await get()).entries).toEqual(before.entries);
  await page.getByRole("button", { name: /Quick add/ }).click();
  await page.getByLabel("Food", { exact: true }).fill("Snack");
  await page.getByLabel("Calories · kcal").fill("50001");
  await page.getByLabel("Protein · g").fill("7");
  await expect(page.getByRole("button", { name: "Log meal" })).toBeDisabled();
});

test("all palettes follow live OS appearance changes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const screen = page.getByTestId("today-screen");
  const black = "rgb(0, 0, 0)";
  await expect(screen).toHaveCSS("background-color", "rgb(238, 246, 251)");
  for (const name of ["Forest", "Midnight", "Coast"]) {
    await page.getByLabel("Settings", { exact: true }).click();
    await page
      .getByRole("button", { name: "Siri and widgets", exact: true })
      .click();
    await expect(
      page.getByRole("radio", { name: /^(System|Light|Night)$/ }),
    ).toHaveCount(0);
    await page.getByRole("radio", { name, exact: true }).click();
    await page.getByLabel("Close", { exact: true }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(screen).toHaveCSS("background-color", black);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(screen).not.toHaveCSS("background-color", black);
  }
});
test("legacy overrides are discarded without losing the palette", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() =>
    localStorage.setItem("appearance", "Midnight:Night"),
  );
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toHaveCSS(
    "background-color",
    "rgb(246, 243, 255)",
  );
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("appearance")))
    .toBe("Midnight");
});
