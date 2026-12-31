import { test, expect, type Page } from "@playwright/test";
import { consentPage, stopPage } from "../../worker/pages";
const signedOut = async (page: Page) => {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
};
const fits = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
      .map((el) => el.outerHTML.slice(0, 80)),
  );
for (const colorScheme of ["light", "dark"] as const)
  test(`welcome and invite screens in ${colorScheme} mode`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const picture = (name: string) =>
      page.screenshot({ path: info.outputPath(`${name}-${colorScheme}.png`) });
    await signedOut(page);
    await expect(page.getByText("http://127.0.0.1:4187")).toHaveCount(0);
    await picture("welcome-back");
    await page.getByRole("button", { name: "Connection details" }).click();
    await expect(page.getByText("http://127.0.0.1:4187")).toBeVisible();

    const sent: unknown[] = [];
    let answer = { status: 403, code: "invite_required" };
    let held = Promise.resolve();
    await page.route("**/v1/session", async (route) => {
      sent.push(route.request().postDataJSON().invite);
      await held;
      return route.fulfill({
        status: answer.status,
        json: { error: "From the server.", code: answer.code },
      });
    });
    const go = () => page.getByText("Open demo diary").click();
    await go();
    await expect(page.getByRole("alert")).toHaveText(/no diary for this/);

    await page.getByText("New to Today? Use an invite").click();
    await expect(page.getByText("Start your diary")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(/It works once/)).toBeVisible();
    await go();
    await expect(page.getByRole("alert")).toHaveText(/Enter your invite code/);
    const box = page.getByLabel("Invite code");
    await box.fill("abcdefghjkmnpq29");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await picture("invite");

    // A refused code stays in the box.
    answer = { status: 403, code: "invite_invalid" };
    let reply = () => {};
    held = new Promise((resolve) => (reply = resolve));
    await go();
    // Until the answer comes, the code it is about stays on screen.
    await expect(box).not.toBeEditable();
    const back = page.getByRole("button", { name: "I already have a diary" });
    await expect(back).toBeDisabled();
    reply();
    await expect(page.getByRole("alert")).toHaveText(
      "That code didn’t work. Check it, or ask for a new one.",
    );
    await expect(box).toHaveValue("ABCD-EFGH-JKMN-PQ29");
    await picture("invite-refused");
    answer = { status: 503, code: "unavailable" };
    await go();
    await expect(page.getByRole("alert")).toHaveText(/From the server/);

    // It also survives a look at the other screen, which never sends it.
    await back.click();
    await go();
    await expect(page.getByRole("alert")).toHaveText(/From the server/);
    await page.getByText("New to Today? Use an invite").click();
    await expect(box).toHaveValue("ABCD-EFGH-JKMN-PQ29");
    const code = "ABCD-EFGH-JKMN-PQ29";
    expect(sent).toEqual([undefined, undefined, code, code, undefined]);

    await page.setViewportSize({ width: 320, height: 568 });
    await expect.poll(() => fits(page)).toEqual([]);
    await page.unroute("**/v1/session");
    await go();
    await expect(page.getByText("Food diary")).toBeVisible();
  });

// The Worker's own pages, with its headers. The integration test covers how they are reached.
const address = "http://localhost:52814/callback";
const pages: Record<string, () => Response> = {
  "connect-write": () => ask(true),
  "connect-read-only": () => ask(false),
  "connect-long": () =>
    ask(
      true,
      "A client with quite a long name for one line",
      "https://chat.example/connections/callback/" + "a1b2c3d4".repeat(24),
    ),
  "stop-early": () =>
    stopPage("early", { next: { href: "/authorize?x", text: "Try now" } }),
  "stop-unknown": () =>
    stopPage("unknown", { next: { href: "/authorize?x", text: "Try now" } }),
  "stop-browser": () => stopPage("browser"),
  "stop-expired": () => stopPage("expired", { client: "Claude Code" }),
  "stop-account": () => stopPage("account"),
  "stop-tries": () => stopPage("hour"),
  "stop-cancelled": () =>
    stopPage("cancelled", {
      client: "Claude Code",
      next: { href: address, text: "Go back now" },
    }),
};
const ask = (write: boolean, client = "Claude Code", redirectUri = address) =>
  consentPage({ client, redirectUri, write, handle: "made-up" }, new Headers());
for (const colorScheme of ["light", "dark"] as const)
  test(`connect and error pages in ${colorScheme} mode`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    for (const [name, make] of Object.entries(pages)) {
      await page.route("**/authorize", async (route) => {
        const made = make();
        await route.fulfill({
          status: 200,
          headers: Object.fromEntries(made.headers),
          body: await made.text(),
        });
      });
      await page.setViewportSize({ width: 393, height: 852 });
      await page.goto("/authorize");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.screenshot({
        path: info.outputPath(`${name}-${colorScheme}.png`),
        fullPage: true,
      });
      // The smallest phone, with text at twice its size.
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(
        () => (document.documentElement.style.fontSize = "200%"),
      );
      expect.soft(await fits(page), name).toEqual([]);
      if (name === "connect-write")
        await page.screenshot({
          path: info.outputPath(`${name}-large-text-${colorScheme}.png`),
          fullPage: true,
        });
      await page.unroute("**/authorize");
    }
    expect(problems).toEqual([]);
  });
test("the connect page works by keyboard, with Continue first", async ({
  page,
}) => {
  const posted: string[] = [];
  await page.route("**/authorize", async (route) => {
    if (route.request().method() === "POST")
      posted.push(route.request().postData()!);
    const made = ask(true);
    await route.fulfill({
      headers: Object.fromEntries(made.headers),
      body: await made.text(),
    });
  });
  await page.goto("/authorize");
  for (const [presses, name, decision] of [
    [1, "Continue with Apple", "allow"],
    [2, "Cancel", "deny"],
  ] as const) {
    for (let i = 0; i < presses; i++) await page.keyboard.press("Tab");
    const button = page.getByRole("button", { name });
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect.poll(() => posted.at(-1)).toContain("decision=" + decision);
    expect(posted.at(-1)).toContain("handle=made-up");
    await page.waitForLoadState();
  }
});
