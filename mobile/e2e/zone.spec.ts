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
  const page = await phone(browser, away);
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
test("a zone change without a connection is sent again at the next refresh", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ timezoneId: away });
  const page = await context.newPage();
  await page.route("**/v1/profile", (r) => r.abort());
  const lost = page.waitForEvent("requestfailed");
  await page.goto("/");
  await lost;
  // The diary still works, in the old zone and without an error.
  await expect(page.getByText(/America\/New York/)).toBeVisible();
  await expect(page.getByText(/Connection lost/)).toHaveCount(0);
  expect(await noted(page)).toBeNull();
  await page.unroute("**/v1/profile");
  await page.reload();
  await expect.poll(() => stored(request)).toBe(away);
  await expect.poll(() => noted(page)).toBe(away);
  await context.close();
});
test("an open form is finished in the zone it was started in", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ timezoneId: away });
  const page = await context.newPage();
  await page.clock.install();
  await page.route("**/v1/profile", (r) => r.abort());
  await page.goto("/");
  await page.getByRole("button", { name: /Quick add/ }).click();
  await page.getByLabel("Food", { exact: true }).fill("Soup");
  await page.unroute("**/v1/profile");
  const refreshed = page.waitForResponse("**/v1/today");
  await page.clock.runFor(61000);
  await refreshed;
  expect(await stored(request)).toBe(home);
  await expect(page.getByLabel("Food", { exact: true })).toHaveValue("Soup");
  await page.getByLabel("Close", { exact: true }).click();
  await page.clock.runFor(61000);
  await expect.poll(() => stored(request)).toBe(away);
  await context.close();
});
