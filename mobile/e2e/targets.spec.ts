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
    // Meets the calorie minimum. Its saturated fat is unknown.
    await request.post("/v1/log_meal", {
      headers,
      data: {
        id: id + "b",
        description: "Flatbread",
        serving: "1",
        estimated: true,
        calories: 300,
      },
    });
    // Just wide enough for one column. Long amounts move below the number in one piece.
    await page.setViewportSize({ width: 340, height: 800 });
    await page.reload();
    await expect(page.getByLabel(/^Saturated fat, max.*, over$/)).toBeVisible();
    await expect(page.getByText("logged, over")).toBeVisible();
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
        m.id.startsWith(id) || m.description === "Bean bowl",
    ))
      await request.post("/v1/remove_meal", {
        headers,
        data: { id: m.id, revision: m.revision },
      });
  } finally {
    await configure();
  }
});

test("totals with unknown amounts show and speak only the numbers", async ({
  page,
  request,
}, info) => {
  const headers = { authorization: "Bearer demo" };
  const post = async (action: string, data: unknown) => {
    const response = await request.post("/v1/" + action, { headers, data });
    expect(response.ok(), action).toBe(true);
  };
  const today = async () =>
    (await request.get("/v1/today", { headers })).json();
  const meals = [
    ["plaintotals1", { protein: 20, fiber: 32.4, iron: 1.44 }],
    ["plaintotals2", { protein: 11, fiber: 0.5 }],
    ["plaintotals3", { protein: 10 }],
  ] as const;
  const clear = async () => {
    for (const m of (await today()).entries)
      await post("remove_meal", { id: m.id, revision: m.revision });
  };
  try {
    // Meals that other tests left would count as unknown too.
    await clear();
    await post("set_goals", {
      calories: 2000,
      targets: [
        { key: "protein", direction: "min", amount: 120 },
        { key: "fiber", direction: "min", amount: 45 },
        { key: "iron", direction: "max", amount: 18 },
        { key: "vitaminD", direction: "min", amount: 20 },
      ],
    });
    for (const [id, nutrients] of meals)
      await post("log_meal", {
        id,
        description: "Made-up meal " + id.slice(-1),
        serving: "1",
        estimated: true,
        calories: 200,
        nutrients,
      });
    expect(
      (await today()).targets.map((t: { unknown: number }) => t.unknown),
    ).toEqual([0, 1, 2, 3]);
    await page.goto("/");
    await expect(page.getByLabel(/^Vitamin D, min/)).toBeVisible();
    await page.screenshot({ path: info.outputPath("plain-totals.png") });
    const rows = ["41 / 120 g", "32 / 45 g", "1.44 / 18 mg", "0 / 20 µg"];
    for (const row of rows)
      await expect(page.getByText(row, { exact: true })).toBeVisible();
    await expect(page.getByText("g logged", { exact: true })).toHaveCount(1);
    // VoiceOver reads the rows as they are written, then each bar.
    const speaksOnly = async (rows: string[]) => {
      const spoken = await page.locator("body").ariaSnapshot();
      for (const row of rows) expect(spoken).toContain(row);
      expect(spoken).not.toMatch(/\d\+|known|incomplete/i);
    };
    await expect(
      page.getByLabel("Fiber, min, at this intake 14 g"),
    ).toHaveCount(1);
    await speaksOnly(rows);

    // Nutrient targets can exist before the daily goals do.
    await page.route("**/v1/today", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), goals: null },
      });
    });
    await page.reload();
    const list = [
      "Protein · 41 / 120 g · min",
      "Fiber · 32 / 45 g · min",
      "Iron · 1.44 / 18 mg · max",
      "Vitamin D · 0 / 20 µg · min",
    ];
    for (const row of list)
      await expect(page.getByText(row, { exact: true })).toBeVisible();
    await speaksOnly(list);
  } finally {
    await clear();
    await post("set_goals", {
      calories: 2000,
      calorieDirection: "max",
      targets: [{ key: "protein", direction: "min", amount: 120 }],
    });
  }
});
