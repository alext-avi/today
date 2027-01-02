import { test, expect } from "@playwright/test";
test("manage regulars and pantry, review ideas without logging", async ({
  page,
  request,
}, info) => {
  const headers = { authorization: "Bearer demo" };
  await request.post("/v1/set_goals", {
    headers,
    data: { calories: 2200, protein: 150 },
  });
  const before = await (await request.get("/v1/today", { headers })).json();
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const close = async () => page.getByLabel("Close", { exact: true }).click();
  await page.goto("/");
  for (const [tab, kind] of [
    ["Pantry", "pantry item"],
    ["Regulars", "regular meal"],
  ]) {
    await click(tab);
    await click("Add " + kind);
    await page.getByLabel("Name", { exact: true }).fill("Berry bowl");
    await page.getByLabel("Food", { exact: true }).fill("Yogurt and berries");
    await page.getByLabel("Calories · kcal").fill("200");
    await page.getByLabel("Protein · g").fill("20");
    await click("Save " + kind);
    await expect(page.getByText("Berry bowl", { exact: true })).toBeVisible();
    if (tab === "Pantry") {
      await click("Edit");
      await click("Edit nutrition");
      await page.getByLabel("Protein · g").fill("21");
      await click("Save pantry item");
      await close();
      await click("I’m hungry");
      await expect(page.getByText(/200 kcal · 21 g protein/)).toBeVisible();
      await page.screenshot({ path: info.outputPath("ideas.png") });
      await click("Review portion");
      await expect(page.getByLabel("Food", { exact: true })).toHaveValue(
        "Yogurt and berries",
      );
      await close();
      await click("Pantry");
    }
    await click("Edit");
    page.once("dialog", (d) => d.accept());
    await click("Remove from list");
    await expect(page.getByText("Berry bowl", { exact: true })).toHaveCount(0);
    await close();
  }
  const after = await (await request.get("/v1/today", { headers })).json();
  expect(after.entries).toEqual(before.entries);
  expect(after.pantry).toEqual(before.pantry);
  expect(after.saved).toEqual(before.saved);
});
