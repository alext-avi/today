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
