import { test, expect, type Page } from "@playwright/test";
import type { Reading } from "../activity";
import { light } from "../ui/palettes";

const headers = { authorization: "Bearer demo" };
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
// Stands in for the iPhone's Health module, which the browser lacks. Made-up amounts.
async function phone(page: Page, reading: Reading | null | "locked") {
  await page.addInitScript((first) => {
    const state = Object.assign(globalThis, {
      reading: first,
      asked: 0,
      midnight: false,
      hourly: null as object | null,
      sentClosed: "",
      shift: 0,
      saved: "",
    });
    const calls: Record<string, unknown> = {
      outcomes: async () => [],
      voiceEstimates: () => false,
      slotAlertsEnabled: () => false,
      countHourly: (
        zone: string | null,
        id: string,
        share: Reading,
        day: string | null,
        sent: Reading | null,
      ) => {
        const now = { ...(state.hourly ?? {}), zone, id, share };
        state.hourly = !zone ? null : day ? { ...now, day, sent } : now;
        return state.sentClosed;
      },
      snapshot: async (text: string) => void (state.saved = text),
      authorize: async (_: boolean, __: string[], workouts: boolean) =>
        void (state.asked += workouts ? 1 : 0),
      activity: async () => {
        if (state.midnight) state.shift = 86400000;
        if (state.reading === "locked") throw Error("Locked");
        return state.reading;
      },
    };
    const native = new Proxy(calls, {
      get: (_, name: string) => calls[name] ?? (async () => null),
    });
    Object.assign(globalThis, {
      ExpoDomWebView: { expoModulesProxy: { TodayNative: native } },
    });
  }, reading);
}
const readAgain = (page: Page, reading: Reading | null | "locked") =>
  page.evaluate((next) => {
    Object.assign(globalThis, { reading: next });
    document.dispatchEvent(new Event("visibilitychange"));
  }, reading);

test.beforeEach(async ({ request }) => {
  await request.post("/v1/set_goals", {
    headers,
    data: { calories: 1800, protein: 120 },
  });
});
test.afterEach(async ({ request }) => {
  await request.post("/v1/set_activity", { headers, data: { level: "off" } });
});
// How much of the bar each part of the activity takes.
const shares = (page: Page, id: string) =>
  page.getByTestId(id).evaluateAll((parts) =>
    parts.map((el) => {
      const bar = el.parentElement!.getBoundingClientRect().width;
      return Math.round((el.getBoundingClientRect().width / bar) * 100);
    }),
  );
// How full each of them is.
const eaten = (page: Page) =>
  page
    .getByTestId("day-activity")
    .evaluateAll((parts) =>
      parts.map((el) =>
        Math.round(
          (el.firstElementChild!.getBoundingClientRect().width /
            el.getBoundingClientRect().width) *
            100,
        ),
      ),
    );
// The bar says both parts as one label. The day's card has them as text.
const parts = (page: Page, text: string | RegExp) =>
  page.getByLabel(text).or(page.getByText(text)).first();
// What 600 kcal from runs and 200 from the rest add.
const counted = /base \+ 100 movement \+ 540 workouts/;
const today = async (page: Page) =>
  (await page.request.get("/v1/today", { headers })).json();
async function turnOn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Review setup").click();
  await button(page, "Skip for now").click();
  await button(page, "Count my activity").click();
}

test("setup asks for a base goal, then for Health, and the day shows both parts", async ({
  page,
}, info) => {
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(name + ".png"), fullPage: true });
  // 100 of the rest is a strength workout, which counts with the runs here.
  await phone(page, { moving: 600, other: 200, training: 100 });
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Review setup").click();
  await button(page, "Skip for now").click();
  const base = page.getByLabel(
    "Base if you barely move, not maintenance · kcal",
  );
  await expect(base).toHaveValue("1800");
  // Explanations wait for a tap, and saying no needs no scrolling on a small iPhone
  // with its status bar.
  await expect(page.getByText(/90% of the active calories/)).toHaveCount(0);
  const full = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 640 });
  for (const name of ["Count my activity", "No thanks"])
    await expect(button(page, name)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("activity-small.png") });
  // Display Zoom on the smallest iPhone.
  await page.setViewportSize({ width: 320, height: 548 });
  await expect(button(page, "No thanks")).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(full);
  await button(page, "How it works").click();
  for (const [level, text] of [
    ["Lower", /adds 70% of .* and 40% of/],
    ["Higher", /adds 100% of .* and 60% of/],
    ["Standard", /adds 90% of .* and 50% of/],
  ] as const) {
    await page.getByRole("radio", { name: level }).click();
    await expect(page.getByText(text)).toBeVisible();
  }
  await button(page, "How it works").click();
  // Nothing is asked or changed before the person chooses.
  expect(await page.evaluate("asked")).toBe(0);
  expect((await today(page)).activity).toBeNull();
  await shot("activity-setup");
  await base.fill("");
  await expect(button(page, "Count my activity")).toBeDisabled();
  await base.fill("1700");
  await button(page, "Count my activity").click();
  const added = parts(page, "1,700 base + 50 movement + 590 workouts");
  await expect(added).toBeVisible();
  expect(await page.evaluate("asked")).toBe(1);
  await shot("activity-setup-on");
  // 2%, and its outline.
  expect(await shares(page, "bar-activity")).toEqual([3, 25]);
  // Bright colors need an outline on a light page.
  await expect(page.getByTestId("dot-activity")).toHaveCount(2);
  for (const dot of await page.getByTestId("dot-activity").all())
    await expect(dot).toHaveCSS("border-top-width", "1px");
  await page.getByRole("radio", { name: "Lower" }).click();
  await expect(
    parts(page, "1,700 base + 40 movement + 460 workouts"),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Standard" }).click();
  await expect(added).toBeVisible();
  await button(page, "Back").click();
  await expect(page.getByLabel("Calories · kcal")).toHaveValue("1700");
  await button(page, "Close setup").click();
  await expect(added).toBeVisible();
  await expect(page.getByText("/ 2,340 kcal")).toBeVisible();
  await shot("activity-day");
  // Each palette has its own two colors.
  for (const name of ["Forest", "Midnight", "Coast"] as const) {
    await page.getByLabel("Settings", { exact: true }).click();
    await page.getByRole("radio", { name, exact: true }).click();
    await page.getByLabel("Close", { exact: true }).click();
    const bars = page.getByTestId("day-activity").locator("> *");
    for (const [i, hex] of [
      light[name].movement,
      light[name].workouts,
    ].entries()) {
      const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
      await expect(bars.nth(i)).toHaveCSS(
        "background-color",
        `rgb(${rgb.join(", ")})`,
      );
    }
  }
  expect(await shares(page, "day-activity")).toEqual([2, 25]);
  expect(await eaten(page)).toEqual([0, 0]);
  // What widgets and the Watch get.
  const saved = JSON.parse(await page.evaluate("saved"));
  expect(saved.goals.calories).toBe(2340);
  expect(saved.activity).toEqual({ calories: 640, workouts: 590 });
  // Settings edits the base, not the day's total.
  await page.getByLabel("Settings", { exact: true }).click();
  await expect(page.getByLabel("Calories · kcal")).toHaveValue("1700");
  await expect(button(page, "Stop counting activity")).toBeVisible();
  await page.getByLabel("Show active energy").scrollIntoViewIfNeeded();
  await page.waitForTimeout(500); // The panel slides in.
  await page.screenshot({ path: info.outputPath("activity-settings.png") });
  // Changing the level keeps Settings and its unsaved edits open.
  await page.getByLabel("Protein · g").fill("99");
  await page.getByRole("radio", { name: "Lower" }).click();
  await expect(
    parts(page, /base \+ 40 movement \+ 460 workouts/),
  ).toBeVisible();
  await expect(page.getByLabel("Protein · g")).toHaveValue("99");
  await button(page, "Stop counting activity").click();
  await expect(page.getByText("/ 1,700 kcal")).toBeVisible();
  await expect(added).toHaveCount(0);
  await expect(page.getByTestId("day-activity")).toHaveCount(0);
});

test("a goal below one unit still has a whole bar", async ({
  page,
  request,
}) => {
  const iron = { key: "iron", amount: 0.5, direction: "min", pinned: true };
  await request.post("/v1/set_target", { headers, data: iron });
  await page.goto("/");
  await expect(page.getByText("Iron · min")).toBeVisible();
  // Calories, protein and iron.
  expect(await shares(page, "day-base")).toEqual([100, 100, 100]);
  await request.post("/v1/remove_target", { headers, data: { key: "iron" } });
});

test("a bar's activity fills once the day's food reaches it", async ({
  page,
  request,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  const id = crypto.randomUUID();
  const { calories } = await today(page);
  await request.post("/v1/log_meal", {
    headers,
    data: {
      id,
      description: "Pasta",
      serving: "1 plate",
      calories: 2170 - calories,
      nutrients: {},
      estimated: false,
    },
  });
  await page.reload();
  await expect(page.getByText("2,170 / 2,440 kcal")).toBeVisible();
  // The base and the movement are used up, and half of the workouts.
  expect(await eaten(page)).toEqual([100, 50]);
  await request.post("/v1/remove_meal", { headers, data: { id, revision: 1 } });
});

for (const [name, reading, text] of [
  [
    "energy without workouts",
    { moving: 0, other: 800 },
    /base \+ 400 activity/,
  ],
  [
    "workouts without energy",
    { moving: 500, other: 0 },
    /base \+ 450 workouts/,
  ],
  ["nothing readable", null, "No activity found in Apple Health yet."],
  ["a locked phone", "locked", /Couldn’t read Apple Health/],
] as const)
  test("the day is true with " + name, async ({ page }, info) => {
    await phone(page, reading);
    await turnOn(page);
    await expect(parts(page, text)).toBeVisible();
    if (reading === null) {
      await button(page, "Missing a workout?").click();
      await expect(page.getByText(/iOS doesn’t tell Today/)).toBeVisible();
      await page.screenshot({
        path: info.outputPath("activity-no-data.png"),
        fullPage: true,
      });
      expect((await today(page)).remaining.calories).toBe(
        1800 - (await today(page)).calories,
      );
    }
  });

test("only a real change is sent, and a locked phone keeps the last total", async ({
  page,
}) => {
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/v1/activity")) sent.push(r.postDataJSON().reading);
  });
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  await button(page, "Close setup").click();
  const again = async (reading: Reading | null | "locked") => {
    const done = page.waitForResponse((r) => r.url().endsWith("/v1/today"));
    await readAgain(page, reading);
    await done;
  };
  await again({ moving: 600, other: 200 });
  for (const reading of [{ moving: 600, other: 230 }, "locked"] as const) {
    await again(reading);
    await expect(parts(page, counted)).toBeVisible();
  }
  expect(sent).toEqual([{ moving: 600, other: 200, training: 0 }]);
  // The workout was deleted in Health.
  await again({ moving: 0, other: 200 });
  await expect(parts(page, /base \+ 100 activity/)).toBeVisible();
  await again(null);
  await expect(page.getByText("Activity isn’t included yet")).toBeVisible();
  expect(sent).toEqual([
    { moving: 600, other: 200, training: 0 },
    { moving: 0, other: 200, training: 0 },
    null,
  ]);
});

test("a phone sends nothing until its owner chooses that here", async ({
  page,
  request,
}) => {
  // Turned on by a chat app. This phone already shows active energy, for which an
  // earlier version asked iOS about energy but not workouts.
  await request.post("/v1/set_activity", {
    headers,
    data: { level: "standard", calories: 1800 },
  });
  await phone(page, { moving: 300, other: 0 });
  await page.addInitScript(() => localStorage.setItem("activity", "1"));
  await page.goto("/");
  await expect(page.getByText("300 kcal", { exact: true })).toBeVisible();
  await expect(page.getByText("Activity isn’t included yet")).toBeVisible();
  await page.getByLabel("Settings", { exact: true }).click();
  const missing = page.getByText("This iPhone isn’t sending your activity.");
  await expect(missing).toBeVisible();
  // Changing what counts isn't a yes to sharing from here.
  await page.getByRole("radio", { name: /^Higher/ }).click();
  await expect(page.getByRole("radio", { name: /^Higher/ })).toBeChecked();
  await expect(missing).toBeVisible();
  expect(await page.evaluate("asked")).toBe(0);
  expect((await today(page)).activity.calories).toBe(null);
  await button(page, "Read activity on this iPhone").click();
  await expect(missing).toHaveCount(0);
  await expect(parts(page, /base \+ 300 workouts/)).toBeVisible();
  expect(await page.evaluate("asked")).toBe(1);
  // Showing the number is this phone's choice, and doesn't change counting.
  await page.getByLabel("Show active energy").click();
  await expect(page.getByLabel("Show active energy")).not.toBeChecked();
  expect((await today(page)).activity.calories).toBe(300);
});

test("setup offers the choice again when it was turned off elsewhere", async ({
  page,
  request,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  await request.post("/v1/set_activity", { headers, data: { level: "off" } });
  await page.getByRole("radio", { name: /^Lower/ }).click();
  await expect(button(page, "Count my activity")).toBeVisible();
  await expect(page.getByText(/Couldn’t change this/)).toHaveCount(0);
});

test("an unreadable choice on the phone still opens the diary", async ({
  page,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await page.addInitScript(() =>
    localStorage.setItem("counting", "2026-01-02"),
  );
  await page.goto("/");
  await expect(page.getByLabel("Settings", { exact: true })).toBeVisible();
  await expect(page.getByText(/JSON|Unexpected/)).toHaveCount(0);
});

test("another phone's total stays when this one can't read Health", async ({
  page,
  request,
}) => {
  await request.post("/v1/set_activity", {
    headers,
    data: { level: "standard", calories: 1800 },
  });
  const { day, zone, activity } = await today(page);
  const { id } = activity;
  await request.post("/v1/activity", {
    headers,
    data: { id, day, zone, reading: { moving: 0, other: 1000 } },
  });
  await phone(page, null);
  await page.addInitScript(
    (saved) => localStorage.setItem("counting", saved),
    JSON.stringify({ id, day: "" }),
  );
  await page.goto("/");
  await expect(parts(page, /base \+ 500 activity/)).toBeVisible();
  await readAgain(page, null);
  expect((await today(page)).activity.calories).toBe(500);
});

test("a saved diary whose total doesn't add up isn't shown", async ({
  page,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  await page.route("**/v1/today", (route) => route.abort());
  await page.reload();
  await expect(parts(page, counted)).toBeVisible();
  const saved = await page.evaluate(() => localStorage.getItem("today")!);
  for (const wrong of [{ goal: 9000 }, { workouts: 900 }, { workouts: true }]) {
    const diary = JSON.parse(saved);
    Object.assign(diary.activity, wrong);
    await page.evaluate(
      (text) => localStorage.setItem("today", text),
      JSON.stringify(diary),
    );
    await page.reload();
    await expect(page.getByText("Food diary")).toBeVisible();
    await expect(page.getByText(/ base \+ /)).toHaveCount(0);
  }
});

test("saving other goals in Settings keeps a base goal set there", async ({
  page,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await page.goto("/");
  await page.getByLabel("Settings", { exact: true }).click();
  await page
    .getByLabel("Base if you barely move, not maintenance · kcal")
    .fill("1500");
  await button(page, "Count my activity").click();
  await expect(parts(page, /1,500 base/)).toBeVisible();
  await page.getByLabel("Protein · g").fill("99");
  await button(page, "Save goals").click();
  await expect(page.getByText(/ \/ 99 g$/)).toBeVisible();
  expect((await today(page)).goals.calories).toBe(1500);
});

test("nothing is sent when the day changes during the reading", async ({
  page,
}) => {
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/v1/activity")) sent.push(r.postDataJSON());
  });
  await phone(page, { moving: 600, other: 200 });
  await page.addInitScript(() => {
    const state = Object.assign(globalThis, { midnight: true, shift: 0 });
    const proto = Intl.DateTimeFormat.prototype;
    const { get } = Object.getOwnPropertyDescriptor(proto, "format")!;
    Object.defineProperty(proto, "format", {
      get() {
        const shift =
          this.resolvedOptions().locale === "en-CA" ? state.shift : 0;
        return (date?: Date) =>
          get!.call(this)(new Date(+(date ?? Date.now()) + shift));
      },
    });
  });
  await turnOn(page);
  await page.waitForFunction("shift");
  // The next reading, on one day, is the first to be sent.
  await page.evaluate("midnight = false; shift = 0");
  await expect(async () => {
    await readAgain(page, { moving: 100, other: 0 });
    expect(sent.at(-1)).toMatchObject({ reading: { moving: 100, other: 0 } });
  }).toPass();
  expect(sent).toHaveLength(1);
});

for (const how of ["stopping", "a chat app stopping it"])
  test(
    "after " + how + ", sending takes a new choice here",
    async ({ page, request }) => {
      await phone(page, { moving: 600, other: 200 });
      await turnOn(page);
      await expect(parts(page, counted)).toBeVisible();
      if (how === "stopping") {
        await button(page, "Stop counting activity").click();
        await expect(button(page, "Count my activity")).toBeVisible();
      } else {
        await request.post("/v1/set_activity", {
          headers,
          data: { level: "off" },
        });
        await button(page, "Close setup").click();
        await expect(page.getByText("/ 1,800 kcal")).toBeVisible();
      }
      expect(await page.evaluate(() => localStorage.getItem("counting"))).toBe(
        null,
      );
      await request.post("/v1/set_activity", {
        headers,
        data: { level: "standard", calories: 1800 },
      });
      await page.reload();
      await expect(page.getByText("Activity isn’t included yet")).toBeVisible();
      expect((await today(page)).activity.calories).toBeNull();
    },
  );

test("off and on again while Today is closed takes a new choice here", async ({
  page,
  request,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  await page.goto("about:blank");
  for (const data of [{ level: "off" }, { level: "standard", calories: 1800 }])
    await request.post("/v1/set_activity", { headers, data });
  await page.goto("/");
  await expect(page.getByText("Activity isn’t included yet")).toBeVisible();
  expect((await today(page)).activity.calories).toBeNull();
  await page.getByLabel("Settings", { exact: true }).click();
  await button(page, "Read activity on this iPhone").click();
  await expect(parts(page, counted)).toBeVisible();
});

test("activity that was read but not sent isn't called missing", async ({
  page,
}) => {
  await phone(page, { moving: 0, other: 800 });
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  const sent = page.waitForRequest("**/v1/activity");
  await page.route("**/v1/activity", async (route) => {
    await held;
    await route.fulfill({ status: 503, body: "{}" });
  });
  await turnOn(page);
  await sent;
  const problem = page.getByText(
    "Couldn’t update your activity. Today will try again.",
  );
  await expect(button(page, "Stop counting activity")).toBeVisible();
  await expect(problem).toHaveCount(0);
  answer();
  await expect(problem).toBeVisible();
  await expect(page.getByText(/No activity found/)).toHaveCount(0);
  // The same goes for a later change, while the last total is still shown.
  await page.unroute("**/v1/activity");
  await readAgain(page, { moving: 0, other: 800 });
  await expect(parts(page, /base \+ 400 activity/)).toBeVisible();
  await expect(problem).toHaveCount(0);
  await page.route("**/v1/activity", (route) =>
    route.fulfill({ status: 503, body: "{}" }),
  );
  await readAgain(page, null);
  await expect(problem).toBeVisible();
  await expect(parts(page, /base \+ 400 activity/)).toBeVisible();
});

test("a little activity is never called zero", async ({ page }) => {
  await phone(page, { moving: 0, other: 6 });
  await turnOn(page);
  const text = "1,800 base + less than 10 activity";
  await expect(parts(page, text)).toBeVisible();
  await button(page, "Close setup").click();
  await expect(page.getByLabel(text)).toHaveText(
    "1,800 base + ● less than 10 activity",
  );
});

test("hourly updates run only while this phone counts activity", async ({
  page,
  request,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await page.goto("/");
  await expect(page.getByText("/ 1,800 kcal")).toBeVisible();
  expect(await page.evaluate("hourly")).toBeNull();
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  const { zone, day, activity } = await today(page);
  await page.waitForFunction("hourly?.sent");
  const plan = {
    zone,
    day,
    id: activity.id,
    sent: { moving: 600, other: 200, training: 0 },
  };
  const standard = { moving: 0.9, other: 0.5 };
  expect(await page.evaluate("hourly")).toEqual({ ...plan, share: standard });
  // The next choice changes what is worth sending.
  await page.getByRole("radio", { name: "Lower" }).click();
  await page.waitForFunction("hourly.share.moving === 0.7");
  const lower = { moving: 0.7, other: 0.4 };
  expect(await page.evaluate("hourly")).toEqual({ ...plan, share: lower });
  // Turned off by a chat app. The phone notices the next time it's opened.
  await request.post("/v1/set_activity", { headers, data: { level: "off" } });
  await readAgain(page, { moving: 600, other: 200 });
  await page.waitForFunction("hourly === null");
});

test("a reply for a newer choice made elsewhere doesn't start hourly updates", async ({
  page,
}) => {
  await phone(page, { moving: 600, other: 200 });
  // Off and on again from chat just before the server answers.
  let before: unknown;
  await page.route("**/v1/activity", async (route) => {
    before = await page.evaluate("hourly");
    const reply = await route.fetch();
    const body = await reply.json();
    body.activity.id = crypto.randomUUID();
    await route.fulfill({ response: reply, json: body });
  });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  await page.waitForFunction("hourly === null");
  // They had started, and already knew about a total whose answer could get lost.
  expect(before).toMatchObject({ day: (await today(page)).day, sent: null });
});

test("an answer from after midnight isn't noted as the new day's total", async ({
  page,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await page.route("**/v1/activity", async (route) => {
    const reply = await route.fetch();
    const body = await reply.json();
    body.day = "2099-01-01";
    await route.fulfill({ response: reply, json: body });
  });
  const { day } = await today(page);
  await turnOn(page);
  await page.waitForFunction("saved.includes('2099-01-01')");
  expect(await page.evaluate("hourly")).toMatchObject({ day, sent: null });
});

test("signing out ends hourly updates", async ({ page }) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await page.waitForFunction("hourly?.sent");
  await button(page, "Close setup").click();
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByText("Account and connections").click();
  await page.getByText("Sign out", { exact: true }).click();
  await page.waitForFunction("hourly === null");
});

test("a total sent while Today was closed can still be withdrawn", async ({
  page,
  request,
}) => {
  await phone(page, { moving: 600, other: 200 });
  await turnOn(page);
  await expect(parts(page, counted)).toBeVisible();
  const { day, activity } = await today(page);
  // As if this phone last sent yesterday from the app, and today by itself.
  await page.evaluate(
    (saved) => localStorage.setItem("counting", saved),
    JSON.stringify({ id: activity.id, day: "2026-01-01" }),
  );
  await page.addInitScript((day) => {
    Object.assign(globalThis, { reading: null, sentClosed: day });
  }, day);
  await page.reload();
  await expect(
    page.getByText("Activity isn’t included yet").first(),
  ).toBeVisible();
  expect((await today(page)).activity.calories).toBeNull();
});

test("starting in the background waits until Today is open", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/v1/")) calls.push(r.url());
  });
  await phone(page, { moving: 600, other: 200 });
  await page.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => ("opened" in globalThis ? "visible" : "hidden"),
    });
  });
  await page.goto("/");
  await page.waitForTimeout(1500);
  expect(calls).toEqual([]);
  await page.evaluate(() => {
    Object.assign(globalThis, { opened: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText("/ 1,800 kcal")).toBeVisible();
});
