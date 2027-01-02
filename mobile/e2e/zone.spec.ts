import {
  test,
  expect,
  type Browser,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
const home = "America/New_York",
  away = "Asia/Tokyo";
const headers = { Authorization: "Bearer demo" };
const stored = async (request: APIRequestContext) =>
  (await (await request.get("/v1/account", { headers })).json()).zone;
// Opens Today on a phone in this zone. `last` is the zone that phone sent before.
async function phone(browser: Browser, zone: string, last?: string) {
  const context = await browser.newContext({ timezoneId: zone });
  if (last)
    await context.addInitScript((z) => localStorage.setItem("zone", z), last);
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByText("Food diary")).toBeVisible();
  return page;
}
const noted = (page: Page) => page.evaluate(() => localStorage.getItem("zone"));
test.afterEach(async ({ request }) => {
  await request.post("/v1/profile", { headers, data: { zone: home } });
});
test("the diary follows the iPhone's time zone with nothing to tap", async ({
  browser,
  request,
}) => {
  expect(await stored(request)).toBe(home);
  const page = await phone(browser, away, home);
  await expect.poll(() => stored(request)).toBe(away);
  await expect(page.getByText(/Asia\/Tokyo/)).toBeVisible();
  await page.context().close();
});
test("two phones in different zones don't switch the diary back and forth", async ({
  browser,
  request,
}) => {
  const traveler = await phone(browser, away);
  await expect.poll(() => stored(request)).toBe(away);
  // This one stayed at home, and its own zone hasn't changed.
  const other = await phone(browser, home, home);
  await expect(other.getByText(/Asia\/Tokyo/)).toBeVisible();
  expect(await stored(request)).toBe(away);
  // It can take the diary back.
  await other.getByLabel("Settings", { exact: true }).click();
  await other.getByRole("button", { name: "Account", exact: true }).click();
  await other.getByText("Use this iPhone’s time zone").click();
  await expect.poll(() => stored(request)).toBe(home);
  await expect(other.getByText("Use this iPhone’s time zone")).toHaveCount(0);
  await traveler.context().close();
  await other.context().close();
});
test("a lost zone change is sent again, but not under an open form", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ timezoneId: away });
  const page = await context.newPage();
  await page.clock.install();
  let tries = 0;
  await page.route("**/v1/profile", (r) => (tries++, r.abort()));
  await page.goto("/");
  await expect.poll(() => tries).toBe(1);
  // The diary still works, in the old zone and without an error.
  await expect(page.getByText(/America\/New York/)).toBeVisible();
  await expect(page.getByText(/Connection lost/)).toHaveCount(0);
  expect(await noted(page)).toBeNull();
  await page.getByRole("button", { name: /Quick add/ }).click();
  await page.getByLabel("Food", { exact: true }).fill("Soup");
  // A refresh waits for the one before, so the second shows that the first sent nothing.
  for (let i = 0; i < 2; i++) {
    const refreshed = page.waitForResponse("**/v1/today");
    await page.clock.runFor(61000);
    await refreshed;
  }
  expect(tries).toBe(1);
  await expect(page.getByLabel("Food", { exact: true })).toHaveValue("Soup");
  await page.unroute("**/v1/profile");
  await page.getByLabel("Close", { exact: true }).click();
  await page.clock.runFor(61000);
  await expect.poll(() => stored(request)).toBe(away);
  await expect.poll(() => noted(page)).toBe(away);
  await context.close();
});
test("a phone that comes home after a lost answer brings the diary home", async ({
  browser,
  request,
}) => {
  const trip = await browser.newContext({ timezoneId: away });
  const abroad = await trip.newPage();
  // Its zone was noted at home, before the trip.
  await abroad.route("**/v1/profile", (r) => r.abort());
  await abroad.goto("/");
  await expect(abroad.getByText("Food diary")).toBeVisible();
  await abroad.evaluate((z) => localStorage.setItem("zone", z), home);
  await abroad.unroute("**/v1/profile");
  // The server stores the new zone, but the phone never hears back.
  await abroad.route("**/v1/profile", async (r) => {
    await r.fetch();
    await r.abort();
  });
  const lost = abroad.waitForEvent("requestfailed", (r) =>
    r.url().endsWith("/v1/profile"),
  );
  await abroad.reload();
  await lost;
  expect(await stored(request)).toBe(away);
  // The same phone, next opened at home.
  const context = await browser.newContext({
    timezoneId: home,
    storageState: await trip.storageState(),
  });
  await trip.close();
  const page = await context.newPage();
  await page.goto("/");
  await expect.poll(() => stored(request)).toBe(home);
  await expect.poll(() => noted(page)).toBe(home);
  await context.close();
});
test("a meal shows the time where it was logged", async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: away });
  const page = await context.newPage();
  await page.route("**/v1/today", async (r) => {
    const response = await r.fetch();
    const day = await response.json();
    day.entries = [
      {
        id: "logged-away",
        eaten: "2026-12-28T12:34:00-07:00",
        description: "Soup",
        serving: "1 bowl",
        calories: 200,
        protein: 5,
        estimated: false,
        revision: 1,
      },
    ];
    await r.fulfill({ response, json: day });
  });
  await page.goto("/");
  // "Updated" can show the same time, so look only at the meal.
  await expect(
    page.getByTestId("meal-Soup").getByText(/12:34 PM/),
  ).toBeVisible();
  await context.close();
});
