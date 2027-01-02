import { test, expect } from "@playwright/test";
import { light, night } from "../ui/palettes";

function luminance(hex: string, background = "#000000") {
  const rgb = [1, 3, 5].map((i) => {
    const channel = (color: string) =>
      parseInt(color.slice(i, i + 2), 16) / 255;
    const alpha = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1;
    const c = channel(hex) * alpha + channel(background) * (1 - alpha);
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
test("text tokens meet 4.5:1 in both appearances", () => {
  const check = (fg: string, bg: string) => {
    const a = luminance(fg, bg),
      b = luminance(bg);
    expect
      .soft((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), fg + " on " + bg)
      .toBeGreaterThanOrEqual(4.5);
  };
  // Links in the app. The connect page has the colors of Coast.
  for (const p of Object.values(light))
    for (const bg of [p.paper, p.soft]) check(p.green, bg);
  for (const p of Object.values(night))
    for (const bg of [p.paper, p.soft]) check(p.mint, bg);
  for (const colors of [light, night])
    for (const p of Object.values(colors)) {
      for (const bg of [p.paper, p.surface, p.soft])
        for (const fg of [p.ink, p.dim]) check(fg, bg);
      check(p.warning, p.warnBg);
      check(p.warning, p.surface);
      check("#ffffff", p.green);
      for (const bg of p.card)
        for (const fg of [p.amber, p.mint, "#ffffff", "#ffffffde"])
          check(fg, bg);
    }
});

test("200% text fits a 320px dashboard, settings and meal form", async ({
  page,
  request,
}) => {
  await request.post("/v1/set_goals", {
    headers: { authorization: "Bearer demo" },
    data: { calories: 2200, protein: 150 },
  });
  // Long totals with unknown amounts, in the widest units.
  await page.route("**/v1/today", async (route) => {
    const response = await route.fetch();
    const extra = { remaining: 0, pace: null, status: "over", pinned: false };
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        targets: [
          ["fiber", "min", 45, 32.4, 1],
          ["potassium", "max", 3400, 4200.44, 2],
          ["vitaminD", "min", 20, 0, 3],
        ].map(([key, direction, amount, total, unknown]) => ({
          ...extra,
          key,
          direction,
          amount,
          total,
          unknown,
        })),
      },
    });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await expect(page.getByLabel(/by now/)).toBeVisible();
  await expect(page.getByText("4,200.44 / 3,400 mg")).toBeVisible();
  const check = async () => {
    const failures = await page.evaluate(async () => {
      await document.fonts.ready;
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>("div,input"),
      ).filter(
        (el) =>
          el.matches("input") ||
          Array.from(el.childNodes).some(
            (n) => n.nodeType === 3 && n.textContent?.trim(),
          ),
      );
      for (const el of nodes) {
        if (el.dataset.scaled) continue;
        const css = getComputedStyle(el);
        const line = parseFloat(css.lineHeight);
        el.style.fontSize = parseFloat(css.fontSize) * 2 + "px";
        if (line) el.style.lineHeight = line * 2 + "px";
        el.dataset.scaled = "true";
      }
      return nodes
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.width > 0 &&
            (box.left < -1 ||
              box.right > innerWidth + 1 ||
              el.scrollWidth > el.clientWidth + 1 ||
              el.scrollHeight > el.clientHeight + 1)
          );
        })
        .map((el) => el.textContent || el.getAttribute("aria-label"));
    });
    expect.soft(failures).toEqual([]);
  };
  await check();
  await page.getByLabel("Settings", { exact: true }).click();
  for (const name of ["Goals", "Siri and widgets", "Connections", "Account"]) {
    await check();
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByLabel("Back", { exact: true })).toBeVisible();
    const loaded = {
      Connections: "Make a secret key",
      Account: "Save name",
    }[name];
    if (loaded) await expect(page.getByText(loaded)).toBeVisible();
    await check();
    await page.getByLabel("Back", { exact: true }).click();
  }
  await page.getByLabel("Close", { exact: true }).click();
  await page.getByRole("button", { name: /Quick add/ }).click();
  await expect(page.getByLabel("Food", { exact: true })).toBeVisible();
  await check();
});
