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
    ["Connections", "Connect another tool"],
    ["Account", "Save name"],
    ["Diagnostics", "Refresh diagnostics"],
  ]) {
    await click(name);
    await title(inside);
    await click("Back");
    await expect(menu).toBeVisible();
  }
  await click("Goals");
  await click("Meal slots");
  await title("Add meal slot");
  await click("Back");
  await title("Waking hours");
  await click("Back");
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
  await calories.fill("2200");
  for (const [field, typed] of [
    ["Protein · g", "160"],
    ["Wake · 24h", "05:15"],
  ]) {
    const input = page.getByLabel(field);
    const old = await input.inputValue();
    await input.fill(typed);
    await click("Back");
    await expect(input).toHaveValue(typed);
    await input.fill(old);
  }
  expect(asked.splice(3)).toHaveLength(2);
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

test("a slow save can't close a page opened since, and Goals waits for it", async ({
  page,
  request,
}) => {
  await request.post("/v1/set_goals", {
    headers: { authorization: "Bearer demo" },
    data: { calories: 2200, protein: 150 },
  });
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    return d.dismiss();
  });
  let answer = () => {};
  const hold = (route: string) =>
    page.route("**/v1/" + route, async (r) => {
      await new Promise<void>((done) => (answer = done));
      await r.continue();
    });
  await hold("save_slot");
  await hold("set_goals");
  await page.goto("/");
  await expect(page.getByText(/By now/)).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const back = page.getByLabel("Back", { exact: true });
  const calories = page.getByLabel("Calories · kcal");
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Goals");
  await click("Meal slots");
  // Back leaves the slot first, then the list.
  await click("Edit Lunch");
  await back.click();
  await expect(page.getByText("Add meal slot")).toBeVisible();
  await click("Edit Lunch");
  let sent = page.waitForRequest("**/v1/save_slot");
  await click("Save slot");
  await sent;
  await expect(back).toBeDisabled();
  await page.getByLabel("Close", { exact: true }).click();
  await page.getByLabel("Settings", { exact: true }).click();
  const goals = page.getByRole("button", { name: "Goals", exact: true });
  await expect(goals).toBeDisabled();
  answer();
  // The answer leaves the menu open.
  await goals.click();
  await calories.fill("1900");
  // Goals on their way aren't unsaved, so closing asks nothing.
  sent = page.waitForRequest("**/v1/set_goals");
  await click("Save goals");
  await sent;
  await expect(back).toBeDisabled();
  await page.getByLabel("Close", { exact: true }).click();
  await expect(calories).toHaveCount(0);
  answer();
  await expect(page.getByText(/ \/ 1,900 kcal/)).toBeVisible();
  expect(asked).toEqual([]);
  // An edit made after tapping Save goals stays, still unsaved.
  await page.getByLabel("Settings", { exact: true }).click();
  await goals.click();
  await calories.fill("1800");
  sent = page.waitForRequest("**/v1/set_goals");
  await click("Save goals");
  await sent;
  await calories.fill("1700");
  await page.getByLabel("Close", { exact: true }).click();
  answer();
  await expect(back).toBeEnabled();
  await back.click();
  await expect(calories).toHaveValue("1700");
  expect(asked).toEqual(Array(2).fill("Discard your changes?"));
  // Neither are goals that couldn't be saved.
  await page.unroute("**/v1/set_goals");
  await page.route("**/v1/set_goals", (r) => r.abort());
  await click("Save goals");
  await expect(back).toBeEnabled();
  await back.click();
  await expect(calories).toHaveValue("1700");
  expect(asked).toHaveLength(3);
});

test("diagnostics opened while an account page loads still arrive", async ({
  page,
}) => {
  let answer = () => {};
  await page.route("**/v1/account", async (r) => {
    await new Promise<void>((done) => (answer = done));
    await r.continue();
  });
  await page.goto("/");
  await expect(page.getByText(/By now/)).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Settings", { exact: true }).click();
  const asked = page.waitForRequest("**/v1/account");
  await click("Account");
  await asked;
  await click("Back");
  await click("Diagnostics");
  const events = page.waitForResponse("**/v1/diagnostics");
  answer();
  await events;
});

test("a page that waited keeps the error of a failed save", async ({
  page,
}) => {
  let fail = () => {};
  await page.route("**/v1/set_goals", async (r) => {
    await new Promise<void>((done) => (fail = done));
    await r.fulfill({ status: 500, json: { error: "Not saved. Try again." } });
  });
  await page.goto("/");
  await expect(page.getByText(/By now/)).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Goals");
  const sent = page.waitForRequest("**/v1/set_goals");
  await click("Save goals");
  await sent;
  await page.getByLabel("Close", { exact: true }).click();
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Account");
  fail();
  await expect(page.getByText("Save name")).toBeVisible();
  await expect(page.getByText(/Not saved/).first()).toBeVisible();
});

test("diagnostics opened during a sign-out don't load", async ({ page }) => {
  let answer = () => {};
  await page.route("**/v1/sign_out", async (r) => {
    await new Promise<void>((done) => (answer = done));
    await r.continue();
  });
  let loaded = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().endsWith("/v1/diagnostics")) loaded++;
  });
  await page.goto("/");
  await expect(page.getByText(/By now/)).toBeVisible();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Settings", { exact: true }).click();
  await click("Account");
  await expect(page.getByText("Save name")).toBeVisible();
  const asked = page.waitForRequest("**/v1/sign_out");
  await click("Sign out");
  await asked;
  await click("Back");
  await click("Diagnostics");
  answer();
  await expect(page.getByText("Open demo diary")).toBeVisible();
  // Longer than the wait between tries.
  await page.waitForTimeout(500);
  expect(loaded).toBe(0);
  await expect(page.getByText(/been signed out/)).toHaveCount(0);
});
