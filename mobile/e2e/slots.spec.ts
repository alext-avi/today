import { test, expect } from "@playwright/test";
test("configure, share, detach and remove an optional slot", async ({
  page,
  request,
}, info) => {
  const headers = { authorization: "Bearer demo" };
  const today = async () =>
    (await request.get("/v1/today", { headers })).json();
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const slots = async () => {
    await page.getByLabel("Settings", { exact: true }).click();
    await page.getByRole("button", { name: "Goals", exact: true }).click();
    await click("Meal slots");
  };
  const meal = (name: string) =>
    page.getByRole("button", { name: "Meal, " + name, exact: true });
  const select = async (name: string) => {
    await page.getByRole("button", { name: /^Meal, / }).click();
    await page.getByRole("radio", { name, exact: true }).click();
    await expect(meal(name)).toBeVisible();
  };
  const close = () => page.getByLabel("Close", { exact: true }).click();
  await request.post("/v1/set_goals", {
    headers,
    data: { calories: 2200, protein: 150 },
  });
  await page.goto("/");
  await slots();
  await click("Add meal slot");
  await page.getByLabel("Slot name").fill("Brunch");
  await page.getByLabel("Usual time · 24h").fill("28:15");
  await expect(page.getByRole("button", { name: "Save slot" })).toBeDisabled();
  await page.getByLabel("Usual time · 24h").fill("10:30");
  await page.getByLabel("Remind if empty").click();
  await page.getByLabel("Reminder time · optional").fill("11:25");
  await click("Save slot");
  await expect(page.getByText("Food diary", { exact: true })).toBeVisible();
  const slot = (await today()).slots.find(
    (s: { name: string }) => s.name === "Brunch",
  );
  expect(slot.remind).toBeTruthy();
  for (const description of ["Brunch eggs", "Brunch coffee"]) {
    await page.getByRole("button", { name: /Quick add/ }).click();
    await expect(meal("No slot")).toBeVisible();
    await select("Brunch");
    await page.getByLabel("Food", { exact: true }).fill(description);
    await page.getByLabel("Calories · kcal").fill("100");
    await page.getByLabel("Protein · g").fill("9");
    await click("Log meal");
    await expect(page.getByText(description, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByRole("button", {
      name: /^Brunch, 2 items, (about )?200 kcal, 18 g protein/,
    }),
  ).toBeVisible();
  await slots();
  await expect(
    page.getByText(/2 logged today · Remind at 11:25/),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("slots.png") });
  await close();
  await page.getByText("Brunch eggs", { exact: true }).click();
  await expect(meal("Brunch")).toBeVisible();
  await select("No slot");
  await click("Save changes");
  await expect(page.getByText("Brunch eggs", { exact: true })).toBeVisible();
  await slots();
  await expect(
    page.getByText(/1 logged today · Remind at 11:25/),
  ).toBeVisible();
  await click("Edit Brunch");
  await click("Remove slot");
  await click("Confirm removal");
  await expect(page.getByText("Food diary", { exact: true })).toBeVisible();
  const result = await today();
  expect(
    result.slots.some((s: { id: string }) => s.id === slot.id),
  ).toBeFalsy();
  const entries = result.entries.filter((e: { description: string }) =>
    e.description.startsWith("Brunch "),
  );
  expect(entries).toHaveLength(2);
  for (const { id, revision, slotId } of entries) {
    expect(slotId).toBeNull();
    await request.post("/v1/remove_meal", { headers, data: { id, revision } });
  }
});
