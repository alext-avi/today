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
    await expect(page.getByText(/By now/)).toBeVisible();
    await settings.click();
    const option = page.getByRole("radio", { name, exact: true });
    await option.click();
    await expect(option).toBeChecked();
    await page.getByLabel("Close", { exact: true }).click();
    await page.screenshot({ path: info.outputPath(name + ".png") });
    await page.reload();
    await expect(page.getByText(/By now/)).toBeVisible();
    await settings.click();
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

test("Coast follows the system and every palette can pin true black", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const screen = page.getByTestId("today-screen");
  const black = "rgb(0, 0, 0)";
  const coast = "rgb(238, 246, 251)";
  const pick = (name: string) => page.getByRole("radio", { name, exact: true });
  const settings = page.getByLabel("Settings", { exact: true });
  const close = page.getByLabel("Close", { exact: true });
  await expect(screen).toHaveCSS("background-color", coast);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(screen).toHaveCSS("background-color", black);
  await settings.click();
  await pick("Light").click();
  await close.click();
  await expect(screen).toHaveCSS("background-color", coast);
  await page.emulateMedia({ colorScheme: "light" });
  for (const name of ["Midnight", "Forest", "Coast"]) {
    await settings.click();
    await pick("Night").click();
    await pick(name).click();
    await close.click();
    await page.reload();
    await expect(screen).toHaveCSS("background-color", black);
    await expect(settings).toBeVisible();
    await page.screenshot({ path: info.outputPath(name + "-night.png") });
    await settings.click();
    await expect(pick(name)).toBeChecked();
    await expect(pick("Night")).toBeChecked();
    await close.click();
  }
});

test("legacy Midnight stays dark on a light device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() =>
    localStorage.setItem("appearance", "Midnight"),
  );
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toHaveCSS(
    "background-color",
    "rgb(0, 0, 0)",
  );
  await page.getByLabel("Settings", { exact: true }).click();
  for (const name of ["Night", "Midnight"])
    await expect(page.getByRole("radio", { name, exact: true })).toBeChecked();
});
