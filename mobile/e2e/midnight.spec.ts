import { test, expect, type Page } from "@playwright/test";
const headers = { Authorization: "Bearer demo" };
const zone = "America/New_York";
const soup = {
  id: "yesterday-soup",
  revision: 1,
  description: "Soup",
  serving: "1 bowl",
  calories: 200,
  protein: 5,
  estimated: false,
};
// Opens the diary two minutes before the server's current day begins. `pass` moves on
// to that day.
async function evening(page: Page) {
  const now = await (await page.request.get("/v1/today", { headers })).json();
  const local = new Date(now.asOf).toLocaleString("sv", { timeZone: zone });
  const offset =
    Date.parse(local.replace(" ", "T") + "Z") -
    Math.floor(Date.parse(now.asOf) / 1000) * 1000;
  const start = Date.parse(now.day + "T00:00:00Z") - offset - 120000;
  const eaten = new Date(start).toISOString();
  let over = false;
  await page.route("**/v1/today", async (r) => {
    if (over) return r.continue();
    const response = await r.fetch();
    const day = new Date(start).toLocaleDateString("sv", { timeZone: zone });
    await r.fulfill({
      response,
      json: { ...(await response.json()), day, entries: [{ ...soup, eaten }] },
    });
  });
  await page.clock.install({ time: start });
  await page.goto("/");
  await expect(page.getByText("Soup", { exact: true })).toBeVisible();
  return {
    pass: async () => {
      over = true;
      const refreshed = page.waitForResponse("**/v1/today");
      await page.clock.runFor(185000);
      await refreshed;
    },
    // How long before midnight a meal was eaten, in minutes. Below zero is after it.
    early: async (description: string) => {
      const feed = await page.request.get("/v1/changes?after=0", { headers });
      const meal = (await feed.json()).find(
        (m: { description: string }) => m.description === description,
      );
      return (start + 120000 - Date.parse(meal.eaten)) / 60000;
    },
  };
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string | RegExp) =>
  page.getByLabel(name, { exact: true });
test("a meal typed before midnight stays and is saved on its day", async ({
  page,
}, info) => {
  const { pass, early } = await evening(page);
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Late toast");
  await field(page, "Calories · kcal").fill("120");
  await page.getByRole("radio", { name: "Dinner", exact: true }).click();
  await expect(page.getByText(/You started this meal/)).toHaveCount(0);
  await pass();
  await expect(field(page, "Food")).toHaveValue("Late toast");
  await expect(
    page.getByText(/You started this meal on .* saved on that day/),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("late-meal.png") });
  // The answer is lost, and the retry adds nothing.
  const sent: unknown[] = [];
  await page.route("**/v1/log_meal", async (r) => {
    sent.push(r.request().postDataJSON());
    const response = await r.fetch();
    if (sent.length === 1) await r.abort("connectionfailed");
    else await r.fulfill({ response });
  });
  await button(page, "Log meal").click();
  await expect(page.getByText(/Connection lost/).first()).toBeVisible();
  await button(page, "Log meal").click();
  await expect(field(page, "Food")).toHaveCount(0);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0]).toMatchObject({ slotId: "dinner" });
  await expect(page.getByText("Late toast", { exact: true })).toHaveCount(0);
  expect(await early("Late toast")).toBeGreaterThan(0);
});
test("an empty form left open overnight logs a meal today", async ({
  page,
}) => {
  const { pass, early } = await evening(page);
  await button(page, /Quick add/).click();
  await pass();
  await field(page, "Food").fill("Early oats");
  await field(page, "Calories · kcal").fill("150");
  await expect(page.getByText(/You started this meal/)).toHaveCount(0);
  await button(page, "Log meal").click();
  await expect(page.getByText("Early oats", { exact: true })).toBeVisible();
  expect(await early("Early oats")).toBeLessThan(0);
});
test("an edit from the day before keeps its text and says it can't be saved", async ({
  page,
}, info) => {
  const { pass } = await evening(page);
  await page.getByTestId("meal-Soup").click();
  await field(page, "Food").fill("Soup with bread");
  await pass();
  await expect(field(page, "Food")).toHaveValue("Soup with bread");
  await expect(page.getByText(/changes can’t be saved/)).toBeVisible();
  await expect(button(page, "Save changes")).toBeDisabled();
  await expect(button(page, "Remove meal")).toBeDisabled();
  await page.screenshot({ path: info.outputPath("late-edit.png") });
});
test("a regular opened before midnight is logged on its day", async ({
  page,
}) => {
  const post = (action: string, data: unknown) =>
    page.request.post("/v1/" + action, { headers, data });
  const food = { serving: "1", nutrients: {}, estimated: false };
  await post("save_items", {
    name: "Night snack",
    items: [
      { ...food, description: "Late crackers", calories: 70 },
      { ...food, description: "Late cheese", calories: 90 },
    ],
  });
  const { pass, early } = await evening(page);
  await button(page, "Regulars").click();
  await button(page, "Review foods").first().click();
  await pass();
  await expect(page.getByText(/You started this meal/)).toBeVisible();
  await button(page, "Log 2 foods").click();
  await expect(button(page, "Log 2 foods")).toHaveCount(0);
  for (const name of ["Late crackers", "Late cheese"])
    expect(await early(name)).toBeGreaterThan(0);
  await post("remove_saved", { name: "Night snack" });
});
test("goals being edited stay when the day ends without a connection", async ({
  page,
}) => {
  await evening(page);
  await field(page, "Settings").click();
  await button(page, "Goals").click();
  await field(page, "Calories · kcal").fill("1950");
  await page.route("**/v1/today", (r) => r.abort());
  await page.clock.runFor(185000);
  await expect(field(page, "Calories · kcal")).toHaveValue("1950");
});
