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
    await context.addInitScript((z) => {
      if (!localStorage.getItem("zone")) localStorage.setItem("zone", z);
    }, last);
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
  // Settings has nothing to say about it.
  await page.getByLabel("Settings", { exact: true }).click();
  await expect(page.getByText(/time zone/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByText("Save name")).toBeVisible();
  await expect(page.getByText(/diary day|Switch to/)).toHaveCount(0);
  await page.context().close();
});
test("two phones in different zones don't switch the diary back and forth", async ({
  browser,
  request,
}) => {
  const traveler = await phone(browser, away, home);
  await expect.poll(() => stored(request)).toBe(away);
  // This one stayed at home, and its own zone hasn't changed.
  const other = await phone(browser, home, home);
  await expect(other.getByText(/Asia\/Tokyo/)).toBeVisible();
  expect(await stored(request)).toBe(away);
  await traveler.context().close();
  await other.context().close();
});
test("a zone change that fails is sent again at the next refresh", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ timezoneId: away });
  const page = await context.newPage();
  await page.route("**/v1/profile", (r) =>
    r.fulfill({ status: 409, json: { error: "Diary changed." } }),
  );
  const refused = page.waitForResponse("**/v1/profile");
  await page.goto("/");
  await refused;
  // The diary still works, in the old zone and without an error.
  await expect(page.getByText(/America\/New York/)).toBeVisible();
  await expect(page.getByText("Diary changed.")).toHaveCount(0);
  expect(await noted(page)).toBeNull();
  await page.unroute("**/v1/profile");
  await page.reload();
  await expect.poll(() => stored(request)).toBe(away);
  await expect.poll(() => noted(page)).toBe(away);
  await context.close();
});
