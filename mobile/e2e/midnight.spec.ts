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
  const offset = (at: number) =>
    Date.parse(
      new Date(at).toLocaleString("sv", { timeZone: zone }).replace(" ", "T") +
        "Z",
    ) -
    Math.floor(at / 1000) * 1000;
  // The clocks may have changed since midnight.
  const day = Date.parse(now.day + "T00:00:00Z");
  const start = day - offset(day - offset(Date.parse(now.asOf))) - 120000;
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
      let refreshed = false;
      page.on("response", (r) => {
        if (r.url().endsWith("/v1/today")) refreshed = true;
      });
      // A refresh is skipped while the one before is still running.
      await expect(async () => {
        await page.clock.runFor(185000);
        expect(refreshed).toBe(true);
      }).toPass();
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
  await button(page, /^Meal,/).click();
  await page.getByRole("radio", { name: "Dinner", exact: true }).click();
  await expect(page.getByText(/You started this meal/)).toHaveCount(0);
  // The answer is lost before midnight, and the retry after it adds nothing.
  const sent: unknown[] = [];
  await page.route("**/v1/log_meal", async (r) => {
    sent.push(r.request().postDataJSON());
    const response = await r.fetch();
    if (sent.length === 1) await r.abort("connectionfailed");
    else await r.fulfill({ response });
  });
  await button(page, "Log meal").click();
  await expect(page.getByText(/Connection lost/).first()).toBeVisible();
  await pass();
  await expect(field(page, "Food")).toHaveValue("Late toast");
  await expect(
    page.getByText(/You started this meal on .* saved on that day/),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("late-meal.png") });
  // Typing the name again doesn't make it today's meal.
  for (const name of ["Food", "Calories · kcal"])
    await field(page, name).fill("");
  await field(page, "Food").fill("Late toast");
  await field(page, "Calories · kcal").fill("120");
  await expect(page.getByText(/You started this meal/)).toBeVisible();
  await button(page, "Log meal").click();
  await expect(field(page, "Food")).toHaveCount(0);
  await expect(
    page.getByText("Saved on the day you started it."),
  ).toBeVisible();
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
  const { entries } = await (
    await page.request.get("/v1/today", { headers })
  ).json();
  const { id, revision } = entries.find(
    (m: { description: string }) => m.description === "Early oats",
  );
  await page.request.post("/v1/remove_meal", {
    headers,
    data: { id, revision },
  });
});
test("a meal starts with whatever is typed first", async ({ page }) => {
  const { pass } = await evening(page);
  await button(page, /Quick add/).click();
  await field(page, "Amount in servings").fill("2");
  await pass();
  await field(page, "Food").fill("Late bread");
  await expect(page.getByText(/You started this meal/)).toBeVisible();
});
test("a meal also starts with the amount its nutrition is for", async ({
  page,
}) => {
  const { pass } = await evening(page);
  await button(page, /Quick add/).click();
  await field(page, "These values are for · servings").fill("2");
  await pass();
  await field(page, "Food").fill("Late soup");
  await expect(page.getByText(/You started this meal/)).toBeVisible();
});
test("the server decides whether a meal was saved on an earlier day", async ({
  page,
}) => {
  const { pass } = await evening(page);
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("Late rice");
  await field(page, "Calories · kcal").fill("90");
  await pass();
  // As when another phone has moved the diary to a zone where it is the same day.
  await page.route("**/v1/log_meal", async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      json: { ...(await response.json()), logged: [soup] },
    });
  });
  await button(page, "Log meal").click();
  await expect(field(page, "Food")).toHaveCount(0);
  // The form can log again once the save, and any text about it, is done.
  await button(page, /Quick add/).click();
  await field(page, "Food").fill("More rice");
  await field(page, "Calories · kcal").fill("90");
  await expect(button(page, "Log meal")).toBeEnabled();
  await expect(page.getByText(/^Saved on/)).toHaveCount(0);
});
test("an edit from the day before keeps its text and says it can't be saved", async ({
  page,
}, info) => {
  const { pass } = await evening(page);
  await page.getByTestId("meal-Soup").click();
  await field(page, "Food").fill("Soup with bread");
  await pass();
  await expect(field(page, "Food")).toHaveValue("Soup with bread");
  await expect(
    page.getByText(/you can’t save changes or remove it/),
  ).toBeVisible();
  await expect(button(page, "Save changes")).toBeDisabled();
  await expect(button(page, "Delete item")).toBeDisabled();
  await page.screenshot({ path: info.outputPath("late-edit.png") });
});
test("yesterday's meal opened from a screen that hasn't refreshed can't be saved", async ({
  page,
}) => {
  await evening(page);
  // The clock moves on, but no timer has run yet.
  await page.clock.setSystemTime(Date.now());
  await page.getByTestId("meal-Soup").click();
  await expect(
    page.getByText(/you can’t save changes or remove it/),
  ).toBeVisible();
  await expect(button(page, "Save changes")).toBeDisabled();
});
test("without a connection, no page shows yesterday's figures as today's", async ({
  page,
}) => {
  await evening(page);
  await page.route("**/v1/today", (r) => r.abort());
  await field(page, "Settings").click();
  await button(page, "Goals").click();
  await button(page, "Meal slots").click();
  await expect(page.getByText(/logged today/).first()).toBeVisible();
  await page.clock.runFor(185000);
  await expect(page.getByText(/Reminders off/).first()).toBeVisible();
  await expect(page.getByText(/logged today/)).toHaveCount(0);
  // A meal can still be put in a slot.
  await field(page, "Close").click();
  await button(page, /Quick add/).click();
  await button(page, /^Meal,/).click();
  await expect(page.getByRole("radio", { name: "Dinner" })).toBeVisible();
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
