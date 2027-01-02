import { test, expect, type Page } from "@playwright/test";
const headers = { authorization: "Bearer demo" };
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string | RegExp) =>
  page.getByLabel(name, { exact: true });
const total = (page: Page) => page.getByTestId("nutrition-total");
const read = async (page: Page) =>
  (await page.request.get("/v1/today", { headers })).json();
const post = async (page: Page, action: string, data: unknown) => {
  const r = await page.request.post("/v1/" + action, { headers, data });
  expect(r.ok()).toBe(true);
  return r.json();
};
const named = async (page: Page, description: string) =>
  (await read(page)).entries.filter(
    (e: { description: string }) => e.description === description,
  );
test.beforeEach(({ page }) =>
  post(page, "set_goals", {
    calories: 2200,
    targets: [
      { key: "protein", direction: "min", amount: 150 },
      { key: "fiber", direction: "min", amount: 25 },
    ],
  }),
);
test.afterEach(async ({ page }) => {
  await page.unrouteAll();
  await post(page, "remove_saved", { name: "Test oats" });
  for (const e of (await read(page)).entries)
    if (/^Test /.test(e.description))
      await post(page, "remove_meal", { id: e.id, revision: e.revision });
  await post(page, "set_goals", {
    calories: 2200,
    targets: [{ key: "protein", direction: "min", amount: 150 }],
  });
});

test("add by hand, change the amount with buttons and typing, cancel and delete", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, /Quick add/).click();
  await expect(button(page, "Log meal")).toBeDisabled();
  await field(page, "Food").fill("Test chicken");
  await button(page, "Unit, serving").click();
  await page.getByRole("radio", { name: "g", exact: true }).click();
  // Weighed food starts from what labels give.
  await expect(field(page, "Amount in g")).toHaveValue("100");
  await expect(field(page, "These values are for · g")).toHaveValue("100");
  // Nutrition given for one unit says nothing about another, so it is asked for again.
  const use = async (from: string, to: string) => {
    await button(page, "Unit, " + from).click();
    await page.getByRole("radio", { name: to, exact: true }).click();
  };
  await field(page, "Calories · kcal").fill("165");
  await field(page, "Protein · g").fill("31");
  await use("g", "g");
  await expect(total(page)).toContainText("165 kcal");
  await button(page, "Hide nutrition fields").click();
  await use("g", "cup");
  await expect(field(page, "Calories · kcal")).toHaveValue("");
  await expect(field(page, "Protein · g")).toHaveValue("");
  await expect(total(page)).toContainText("Add calories");
  await expect(button(page, "Log meal")).toBeDisabled();
  await field(page, "Calories · kcal").fill("200");
  await use("cup", "slice");
  await expect(button(page, "Log meal")).toBeDisabled();
  await field(page, "Calories · kcal").fill("80");
  await field(page, "Amount in slices").fill("2");
  // Changing from pieces to weight starts both amounts again.
  await use("slice", "g");
  await expect(field(page, "Amount in g")).toHaveValue("100");
  await expect(button(page, "Log meal")).toBeDisabled();
  // Nor does a wrong choice turn 170 g into 170 cups.
  await field(page, "Amount in g").fill("170");
  await use("g", "mL");
  await use("mL", "cup");
  await expect(field(page, "Amount in cups")).toHaveValue("1");
  await use("cup", "serving");
  // An amount typed before the unit stays.
  await field(page, "Amount in servings").fill("170");
  await use("serving", "g");
  await expect(field(page, "Amount in g")).toHaveValue("170");
  await field(page, "Calories · kcal").fill("165");
  await field(page, "Protein · g").fill("31");
  await field(page, "Amount in g").fill("170");
  await expect(total(page)).toContainText("281 kcal");
  await expect(total(page)).toContainText("53 g protein");
  await expect(total(page)).toContainText("Fiber unknown");
  await page.screenshot({ path: info.outputPath("add.png") });
  for (const bad of ["0", "", "-5", "1.2345"]) {
    await field(page, "Amount in g").fill(bad);
    await expect(total(page)).toContainText("Enter an amount above 0");
    await expect(button(page, "Log meal")).toBeDisabled();
  }
  await field(page, "Amount in g").fill("167");
  await button(page, "Log meal").click();
  await expect(page.getByText(/· 167 g$/)).toBeVisible();

  await page.getByTestId("meal-Test chicken").click();
  // Saved food opens on its amount, and its unit stays.
  await expect(button(page, /^Unit,/)).toHaveCount(0);
  await expect(field(page, "Calories · kcal")).toHaveCount(0);
  await button(page, "Increase amount").click();
  await expect(field(page, "Amount in g")).toHaveValue("172");
  await expect(total(page)).toContainText("284 kcal");
  await page.screenshot({ path: info.outputPath("edit.png") });
  await button(page, "Cancel").click();
  expect((await named(page, "Test chicken"))[0]).toMatchObject({
    revision: 1,
    serving: "167 g",
    calories: 276,
  });

  await page.getByTestId("meal-Test chicken").click();
  await field(page, "Amount in g").fill("100");
  await button(page, "Save changes").click();
  await expect(page.getByText(/· 100 g$/)).toBeVisible();
  expect((await named(page, "Test chicken"))[0]).toMatchObject({
    calories: 165,
    nutrients: { protein: 31 },
  });

  await page.getByTestId("meal-Test chicken").click();
  page.once("dialog", (d) => d.dismiss());
  await button(page, "Delete item").click();
  expect(await named(page, "Test chicken")).toHaveLength(1);
  page.once("dialog", (d) => d.accept());
  await button(page, "Delete item").click();
  await expect(page.getByTestId("meal-Test chicken")).toHaveCount(0);
});

test("eggs logged by chat change by halves, and minus never removes them", async ({
  page,
}) => {
  const food = { calories: 140, estimated: false, nutrients: { protein: 12 } };
  await post(page, "log_meal", {
    ...food,
    id: "test-eggs-1",
    description: "Test eggs",
    serving: "2 eggs",
  });
  await page.goto("/");
  await page.getByTestId("meal-Test eggs").click();
  const less = button(page, "Decrease amount");
  await less.click();
  await expect(total(page)).toContainText("105 kcal");
  await expect(total(page)).toContainText("9 g protein");
  await less.click();
  await less.click();
  await expect(field(page, "Amount in eggs")).toHaveValue("0.5");
  await expect(less).toBeDisabled();
  for (let i = 0; i < 4; i++) await button(page, "Increase amount").click();
  await expect(total(page)).toContainText("175 kcal");
  await button(page, "Save changes").click();
  await expect(page.getByText(/· 2.5 eggs$/)).toBeVisible();
  const [saved] = await named(page, "Test eggs");
  expect(saved.nutrients).toEqual({ protein: 15 });
  expect(saved.portion.reference).toEqual({
    amount: 2,
    calories: 140,
    nutrients: { protein: 12 },
  });
});

test("text that isn't an amount stays until someone says how much it is", async ({
  page,
}, info) => {
  await post(page, "log_meal", {
    id: "test-soup-1",
    description: "Test soup",
    serving: "a small bowl",
    calories: 200,
    nutrients: { protein: 10 },
    estimated: true,
  });
  await page.goto("/");
  await page.getByTestId("meal-Test soup").click();
  await expect(field(page, "Portion")).toHaveValue("a small bowl");
  await expect(button(page, "Increase amount")).toHaveCount(0);
  await field(page, "Food").fill("Test soup two");
  await button(page, "Save changes").click();
  await expect(page.getByText(/· a small bowl$/)).toBeVisible();
  await page.getByTestId("meal-Test soup two").click();
  await button(page, "Set an amount").click();
  await expect(button(page, "Use this amount")).toBeDisabled();
  await field(page, "Portion amount").fill("400");
  await page.screenshot({ path: info.outputPath("measure.png") });
  await button(page, "Use this amount").click();
  await expect(total(page)).toContainText("200 kcal");
  await field(page, "Amount in g").fill("300");
  await expect(total(page)).toContainText("150 kcal");
  await button(page, "Save changes").click();
  await expect(page.getByText(/· 300 g$/)).toBeVisible();
});

test("a lost reply keeps what was typed and logs once, and an older server gets no portion", async ({
  page,
}) => {
  await page.goto("/");
  const sent: { id: string; portion?: unknown }[] = [];
  await page.route("**/v1/log_meal", async (r) => {
    sent.push(r.request().postDataJSON());
    const response = await r.fetch();
    if (sent.length === 1) await r.abort("connectionfailed");
    else await r.fulfill({ response });
  });
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Test toast");
  await field(page, "Calories · kcal").fill("80");
  await button(page, "Increase amount").click();
  // Two quick taps send one request.
  await button(page, "Log meal").dblclick();
  await expect(page.getByRole("alert")).toContainText("Connection lost");
  await expect(page.getByRole("alert")).toBeInViewport();
  await expect(field(page, "Amount in servings")).toHaveValue("1.5");
  await expect(field(page, "Amount in servings")).toBeEditable();
  expect(sent).toHaveLength(1);
  await button(page, "Log meal").click();
  await expect(page.getByText(/· 1.5 servings$/)).toBeVisible();
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].portion).toBeTruthy();
  expect(await named(page, "Test toast")).toHaveLength(1);

  // The saved diary still says that the server takes portions. The answer that says
  // otherwise arrives after the form has opened.
  let answer = () => {};
  const opened = new Promise<void>((r) => (answer = r));
  await page.route("**/v1/today", async (r) => {
    await opened;
    const response = await r.fetch();
    const { portions, ...old } = await response.json();
    await r.fulfill({ response, json: old });
  });
  await page.reload();
  await button(page, /Quick add/).click();
  answer();
  await field(page, "Food").fill("Test bread");
  await field(page, "Calories · kcal").fill("80");
  await button(page, "Increase amount").click();
  await button(page, "Log meal").click();
  await expect(page.getByTestId("meal-Test bread")).toBeVisible();
  expect(sent[2]).toMatchObject({ serving: "1.5 servings", calories: 120 });
  expect(sent[2]).not.toHaveProperty("portion");
});

test("a slow save can't be canceled, and doesn't close a food opened since", async ({
  page,
}) => {
  await page.goto("/");
  let answer = () => {};
  const waited = new Promise<void>((r) => (answer = r));
  await page.route("**/v1/log_meal", async (r) => {
    await waited;
    await r.continue();
  });
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Test slow");
  await field(page, "Calories · kcal").fill("80");
  await button(page, "Log meal").click();
  await expect(button(page, "Cancel")).toBeDisabled();
  // A change now would be lost when the answer closes the form.
  await expect(button(page, "Increase amount")).toBeDisabled();
  await expect(button(page, "Unit, serving")).toBeDisabled();
  await expect(page.getByLabel("Estimated values")).toBeDisabled();
  for (const name of [
    "Amount in servings",
    "Food",
    "Calories · kcal",
    "Save as a favorite · optional",
  ])
    await expect(field(page, name)).not.toBeEditable();
  await page.getByLabel("Close", { exact: true }).click();
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Test next");
  await expect(button(page, "Cancel")).toBeEnabled();
  await expect(button(page, "Increase amount")).toBeEnabled();
  answer();
  await expect(page.getByTestId("meal-Test slow")).toBeAttached();
  await expect(field(page, "Food")).toHaveValue("Test next");
});

test("a favorite keeps its reference, and changing it leaves the diary alone", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Regulars").click();
  await button(page, "Add regular meal").click();
  await field(page, "Name").fill("Test oats");
  await field(page, "Food").fill("Test oats");
  await field(page, "Calories · kcal").fill("300");
  await button(page, "Save regular meal").click();
  const own = page
    .locator("div")
    .filter({ has: page.getByText("Test oats", { exact: true }) })
    .filter({ has: button(page, "Edit") })
    .last();
  await own.getByRole("button", { name: "Review portion" }).click();
  await button(page, "Decrease amount").click();
  await button(page, "Log meal").click();
  await expect(page.getByText(/· 0.5 serving$/)).toBeVisible();
  await button(page, "Regulars").click();
  await own.getByRole("button", { name: "Edit" }).click();
  await field(page, "Amount in servings").fill("2");
  let answer = () => {};
  const waited = new Promise<void>((r) => (answer = r));
  await page.route("**/v1/save_meal", async (r) => {
    await waited;
    await r.continue();
  });
  await button(page, "Save regular meal").click();
  await expect(button(page, "Increase amount")).toBeDisabled();
  await expect(field(page, "Amount in servings")).not.toBeEditable();
  answer();
  await expect(page.getByText(/2 servings/)).toBeVisible();
  const day = await read(page);
  expect(
    day.saved.find((f: { name: string }) => f.name === "Test oats"),
  ).toMatchObject({ calories: 600, portion: { reference: { calories: 300 } } });
  expect((await named(page, "Test oats"))[0].calories).toBe(150);
});

test("a pantry item changes by its amount, and a broken saved portion is not trusted", async ({
  page,
}) => {
  await post(page, "save_pantry", {
    name: "Test rice",
    description: "Test rice",
    serving: "100 g",
    calories: 130,
    nutrients: { protein: 3 },
    estimated: false,
    available: true,
  });
  await page.goto("/");
  await button(page, "Pantry").click();
  await button(page, "Edit").click();
  await field(page, "Amount in g").fill("150");
  await button(page, "Save pantry item").click();
  await expect(page.getByText(/· 150 g$/)).toBeVisible();
  const day = await read(page);
  expect(day.pantry[0]).toMatchObject({
    calories: 195,
    portion: { amount: 150, reference: { amount: 100, calories: 130 } },
  });
  await post(page, "remove_pantry", { name: "Test rice" });
  await page.route("**/v1/today", (r) => r.abort());
  for (const [portion, opens] of [
    [day.pantry[0].portion, false],
    [{ ...day.pantry[0].portion, amount: "150" }, true],
    // More decimals than the editor and the server take.
    [
      {
        ...day.pantry[0].portion,
        reference: {
          amount: 100.0001,
          calories: 130,
          nutrients: { protein: 3 },
        },
      },
      true,
    ],
    // Well formed, but not what the item shows.
    [
      {
        ...day.pantry[0].portion,
        reference: { amount: 100, calories: 200, nutrients: { protein: 3 } },
      },
      true,
    ],
  ]) {
    day.pantry[0].portion = portion;
    await page.evaluate(
      (d) => localStorage.setItem("today", JSON.stringify(d)),
      day,
    );
    await page.reload();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(button(page, "Refresh today")).toHaveCount(opens ? 1 : 0);
  }
});

for (const colorScheme of ["light", "dark"] as const)
  test(
    "a small phone keeps the whole editor in reach, " + colorScheme,
    async ({ page }, info) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto("/");
      await button(page, /Quick add/).click();
      for (const name of ["Log meal", "Cancel"])
        await expect(button(page, name)).toBeInViewport();
      await field(page, "Food").fill("Test rice");
      await field(page, "Calories · kcal").fill("130");
      await field(page, "Amount in servings").fill("1000.125");
      for (const name of ["Decrease amount", "Increase amount"]) {
        const box = (await button(page, name).boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(320);
      const stepper = page.getByTestId("portion-stepper");
      expect((await stepper.boundingBox())!.height).toBeLessThanOrEqual(48);
      await page.screenshot({ path: info.outputPath("small.png") });
      await page.getByTestId("Amount").fill("2");
      await page.getByTestId("Amount").blur();
      const number = page.getByTestId("Amount");
      const label = stepper.getByText("servings", { exact: true });
      expect((await label.boundingBox())!.x).toBeGreaterThan(
        (await number.boundingBox())!.x,
      );
      await stepper.screenshot({ path: info.outputPath("short.png") });
      await button(page, "Unit, serving").click();
      await page.getByRole("radio", { name: "Custom", exact: true }).click();
      await field(page, "Unit name").fill("small wedge");
      await page.getByTestId("Amount").fill("1.5");
      await stepper.scrollIntoViewIfNeeded();
      expect((await stepper.boundingBox())!.height).toBeLessThanOrEqual(48);
      await page.getByTestId("Amount").blur();
      const long = stepper.getByText("small wedge", { exact: true });
      const amountBox = (await number.boundingBox())!;
      expect((await long.boundingBox())!.y).toBeGreaterThanOrEqual(
        amountBox.y + amountBox.height - 1,
      );
      await long.click();
      await expect(page.getByTestId("Amount")).toBeFocused();
      await page.getByTestId("Amount").blur();
      await stepper.screenshot({ path: info.outputPath("compact.png") });
    },
  );

test("a custom unit stays with its amount and scales from the reference", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Test dough");
  await button(page, "Unit, serving").click();
  await page.getByRole("radio", { name: "Custom", exact: true }).click();
  await page.getByTestId("Amount").fill("2");
  await field(page, "Unit name").pressSequentially("glass");
  await expect(field(page, "Amount in glass")).toHaveValue("2");
  await field(page, "Amount in glass").fill("1");
  await field(page, "Unit name").fill("small wedge");
  await field(page, "Calories · kcal").fill("120");
  await field(page, "Protein · g").fill("4");
  await button(page, "Increase amount").click();
  await expect(total(page)).toContainText("180 kcal");
  await button(page, "Log meal").click();
  await page.getByTestId("meal-Test dough").click();
  await expect(field(page, "Amount in small wedge")).toHaveValue("1.5");
  await button(page, "Decrease amount").click();
  await expect(total(page)).toContainText("120 kcal");
  await expect(total(page)).toContainText("4 g protein");
  await page.screenshot({ path: info.outputPath("custom.png") });
});
