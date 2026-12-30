import { test, expect } from "@playwright/test";
test("settings pages lead back to where they were opened", async ({ page }) => {
  await page.goto("/");
  const title = (name: string) =>
    expect(page.getByText(name, { exact: true }).last()).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const menu = page.getByRole("button", { name: "Connections", exact: true });
  await page.getByLabel("Settings", { exact: true }).click();
  // Apple Health needs the iPhone app.
  await expect(page.getByText("Activity and Health")).toHaveCount(0);
  await expect(page.getByLabel("Back", { exact: true })).toHaveCount(0);
  for (const [name, inside] of [
    ["Goals", "Waking hours"],
    ["Siri and widgets", "Color palette"],
    ["Connections", "New secret key"],
    ["Account", "Save name"],
  ]) {
    await click(name);
    await title(inside);
    await click("Back");
    await expect(menu).toBeVisible();
  }
  for (const [name, inner] of [
    ["Goals", "Meal slots"],
    ["Account", "Diagnostics"],
  ]) {
    await click(name);
    await click(inner);
    const link = page.getByRole("button", { name: inner, exact: true });
    await expect(link).toHaveCount(0);
    await click("Back");
    await expect(link).toBeVisible();
    await click("Back");
    await expect(menu).toBeVisible();
  }
});

test("goals that aren't saved are never dropped without asking", async ({
  page,
  request,
}) => {
  await request.post("/v1/set_goals", {
    headers: { authorization: "Bearer demo" },
    data: { calories: 2200, protein: 150 },
  });
  let answer = false;
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    return answer ? d.accept() : d.dismiss();
  });
  await page.goto("/");
  await expect(page.getByText(/By now/)).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const calories = page.getByLabel("Calories · kcal");
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Goals");
  await click("Back");
  await click("Goals");
  await page.getByLabel("Close", { exact: true }).click();
  expect(asked).toEqual([]);
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Goals");
  await calories.fill("1900");
  for (const name of ["Back", "Close", "Meal slots"]) {
    await page
      .getByLabel(name, { exact: true })
      .or(page.getByRole("button", { name, exact: true }))
      .first()
      .click();
    await expect(calories).toHaveValue("1900");
  }
  expect(asked).toEqual(Array(3).fill("Discard your changes?"));
  // Typing the old goal again leaves nothing to lose.
  await calories.fill("2200");
  await click("Back");
  expect(asked).toHaveLength(3);
  await click("Goals");
  await calories.fill("1900");
  answer = true;
  await click("Back");
  await click("Goals");
  await expect(calories).toHaveValue("2200");
  await calories.fill("1900");
  await click("Save goals");
  await expect(page.getByText(/ \/ 1,900 kcal/)).toBeVisible();
  expect(asked).toHaveLength(4);
});
