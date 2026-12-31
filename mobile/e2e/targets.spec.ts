import { test, expect } from "@playwright/test";
test("calorie minimum with optional fiber and saturated fat, including unknown", async ({
  page,
  request,
}, info) => {
  const headers = { authorization: "Bearer demo" };
  const configure = () =>
    request.post("/v1/set_goals", {
      headers,
      data: {
        calories: 2000,
        calorieDirection: "max",
        targets: [{ key: "protein", direction: "min", amount: 120 }],
      },
    });
  await configure();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const id = "targetstest13";
  try {
    await page.goto("/");
    await field("Settings").click();
    if (process.env.EXPO_PUBLIC_TODAY_BUILD)
      await expect(
        page.getByText("Build " + process.env.EXPO_PUBLIC_TODAY_BUILD, {
          exact: true,
        }),
      ).toBeVisible();
    await click("Goals");
    await click("Remove protein");
    await field("Calories minimum").click();
    for (const [name, value] of [
      ["Fiber", "25"],
      ["Saturated fat", "10"],
    ]) {
      await click("Add nutrient");
      await click(name);
      await field(name + " · g").fill(value);
    }
    await expect(page.getByText(/Without a bar there/)).toHaveCount(0);
    await click("Add nutrient");
    await click("Vitamin D");
    await field("Vitamin D · µg").fill("20");
    await expect(
      page.getByText(/Without a bar there: Vitamin D\./),
    ).toBeVisible();
    await field("Pin fiber to widget").click();
    await expect(page.getByText(/Without a bar there/)).toHaveCount(0);
    await field("Pin fiber to widget").click();
    // A blank goal isn't saved, so it doesn't take a place.
    await field("Fiber · g").fill("");
    await expect(page.getByText(/Without a bar there/)).toHaveCount(0);
    await field("Fiber · g").fill("25");
    await click("Remove vitamin d");
    await click("Save goals");
    await expect(page.getByLabel(/^Calories, min, by now/)).toBeVisible();
    await page.getByRole("button", { name: /Quick add/ }).click();
    await expect(field("Protein · g")).toHaveCount(0);
    await field("Food").fill("Bean bowl");
    await field("Calories · kcal").fill("410");
    await field("Fiber · g").fill("25");
    await field("Saturated fat · g").fill("9");
    await click("Log meal");
    await expect(page.getByText("Fiber ✓")).toBeVisible();
    await expect(page.getByLabel(/^Saturated fat, max.*nearing/)).toBeVisible();
    await request.post("/v1/log_meal", {
      headers,
      data: {
        id,
        description: "Fruit",
        serving: "1",
        estimated: true,
        calories: 1300,
        nutrients: { saturatedFat: 3 },
      },
    });
    // Just wide enough for one column. Long amounts move below the number in one piece.
    await page.setViewportSize({ width: 340, height: 800 });
    await page.reload();
    await expect(page.getByLabel(/meals? unknown/).first()).toBeVisible();
    await expect(page.getByText("known, over")).toBeVisible();
    await expect(page.getByText("logged ✓")).toBeVisible();
    const box = async (text: string | RegExp) =>
      (await page.getByText(text).boundingBox())!;
    const number = await box("logged ✓"),
      amounts = await box(/ \/ 2,000$/);
    expect(amounts.y).toBeGreaterThan(number.y + number.height);
    expect(amounts.height).toBe((await box(/ \/ 10 g$/)).height);
    await page.screenshot({ path: info.outputPath("targets.png") });
    const summary = await (await request.get("/v1/today", { headers })).json();
    for (const m of summary.entries.filter(
      (m: { id: string; description: string }) =>
        m.id === id || m.description === "Bean bowl",
    ))
      await request.post("/v1/remove_meal", {
        headers,
        data: { id: m.id, revision: m.revision },
      });
  } finally {
    await configure();
  }
});
