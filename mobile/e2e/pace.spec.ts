import { test, expect } from "@playwright/test";
test("set and persist a waking window", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Goals", exact: true }).click();
  const wake = page.getByLabel("Wake · 24h"),
    bed = page.getByLabel("Bedtime · 24h");
  await wake.fill("06:00");
  await bed.fill("05:00");
  const calories = page.getByLabel("Calories · kcal");
  await calories.fill("2000");
  await page.getByLabel("Protein · g").fill("150");
  const save = page.getByRole("button", { name: "Save goals" });
  await expect(save).toBeDisabled();
  await bed.fill("23:00");
  await save.click();
  await expect(page.getByLabel(/at this intake/)).toBeVisible();
  await expect(page.getByText(/ \/ 2,000$/)).toBeVisible();
  await page.reload();
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Goals", exact: true }).click();
  await expect(wake).toHaveValue("06:00");
  await expect(bed).toHaveValue("23:00");
  // The demo day has at least 360 kcal.
  await calories.fill("350");
  await save.click();
  await expect(page.getByText("over", { exact: true })).toBeVisible();
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Goals", exact: true }).click();
  await calories.fill("2000");
  await save.click();
  await expect(page.getByText(/ \/ 2,000$/)).toBeVisible();
});
