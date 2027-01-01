import { test, expect, type Page } from "@playwright/test";
import { consentPage, stopPage } from "../../worker/pages";
import { light, night } from "../ui/palettes";
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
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
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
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

    await page.getByText("New to nackly? Use an invite").click();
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
    await page.getByText("New to nackly? Use an invite").click();
    await expect(box).toHaveValue("ABCD-EFGH-JKMN-PQ29");
    const code = "ABCD-EFGH-JKMN-PQ29";
    expect(sent).toEqual([undefined, undefined, code, code, undefined]);

    await page.setViewportSize({ width: 320, height: 568 });
    await expect.poll(() => fits(page)).toEqual([]);
    await page.unroute("**/v1/session");
    await go();
    await expect(page.getByText("Food diary")).toBeVisible();
  });

for (const [colorScheme, palettes] of [
  ["light", light],
  ["dark", night],
] as const)
  test(`the welcome art takes each theme's colors in ${colorScheme} mode`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const art = page.getByRole("img", { name: "nackly", exact: true });
    for (const [name, { green, amber }] of Object.entries(palettes)) {
      await page.addInitScript(
        (n) => localStorage.setItem("appearance", n),
        name,
      );
      await signedOut(page);
      for (const screen of ["Welcome back", "Start your diary"]) {
        if (screen !== "Welcome back")
          await page.getByText("New to nackly? Use an invite").click();
        await expect(page.getByText(screen)).toBeVisible();
        await expect(art).toHaveCount(1);
        await expect(art).toHaveCSS("background-color", rgb(green));
        const cursor = page.getByTestId("cursor");
        await expect(cursor).toHaveCSS("background-color", rgb(amber));
        // Nothing of the word behind the clock, and all of it above the edge.
        const [band, mark] = await Promise.all([
          art.boundingBox(),
          cursor.boundingBox(),
        ]);
        expect(mark!.y).toBeGreaterThanOrEqual(60);
        expect(mark!.y + mark!.height).toBeLessThan(band!.height - 32);
        await page.screenshot({
          path: info.outputPath(
            `ready-${screen.split(" ")[0].toLowerCase()}-${name}-${colorScheme}.png`,
          ),
        });
      }
    }
  });
test("the cursor blinks twice, and not at all with Reduce Motion", async ({
  page,
}) => {
  await page.clock.install();
  for (const [reducedMotion, blinks] of [
    ["no-preference", 2],
    ["reduce", 0],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    await signedOut(page);
    // The invite screen opens with its clock stopped, so no blink is missed.
    await page.clock.pauseAt(
      (await page.evaluate(() => Date.now())) + 60 * 1000,
    );
    await page.getByText("New to nackly? Use an invite").click();
    await expect(page.getByText("Start your diary")).toBeVisible();
    const cursor = page.getByTestId("cursor");
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.clock.runFor(100);
      const now = await cursor.evaluate((el) => getComputedStyle(el).opacity);
      if (now !== seen.at(-1)) seen.push(now);
    }
    expect(seen.join("")).toBe("1" + "01".repeat(blinks));
    await page.clock.resume();
  }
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
    // Wait for the next page, or the next Tab can still land on this one.
    await Promise.all([
      page.waitForEvent("load"),
      page.keyboard.press("Enter"),
    ]);
    expect(posted.at(-1)).toContain("decision=" + decision);
    expect(posted.at(-1)).toContain("handle=made-up");
  }
});
test("the browser tries an early page again and goes back after a cancel, by itself", async ({
  page,
}) => {
  const answers = [
    () =>
      stopPage("early", { reload: { href: "/authorize?a=1&b=2", after: 3 } }),
    () => ask(true),
    () =>
      stopPage("cancelled", { reload: { href: "/back?a=1&b=2", after: 3 } }),
  ];
  const opened: string[] = [];
  await page.route(/\/(authorize|back)/, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    opened.push(route.request().method() + " " + pathname + search);
    const made =
      pathname === "/back" ? new Response("Back.") : answers.shift()!();
    await route.fulfill({
      status: made.status,
      headers: Object.fromEntries(made.headers),
      body: await made.text(),
    });
  });
  await page.goto("/authorize?a=1");
  await expect(page.getByText("One moment")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Nothing was connected")).toBeVisible();
  await expect(page.getByText("Back.")).toBeVisible();
  expect(opened).toEqual([
    "GET /authorize?a=1",
    "GET /authorize?a=1&b=2",
    "POST /authorize",
    "GET /back?a=1&b=2",
  ]);
});
