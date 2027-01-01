import { test, expect } from "@playwright/test";
test("a regular with several foods logs each one and survives a lost reply", async ({
  page,
  request,
}, info) => {
  const headers = { authorization: "Bearer demo" };
  const read = async () => (await request.get("/v1/today", { headers })).json();
  const post = async (action: string, data: unknown) => {
    const r = await request.post("/v1/" + action, { headers, data });
    expect(r.ok()).toBe(true);
    return r.json();
  };
  const before = await read();
  await post("save_items", {
    name: "Usual breakfast",
    slotId: "breakfast",
    items: [
      ["Cereal", 150],
      ["Banana", 105],
      ["Almond milk", 30],
    ].map(([description, calories]) => ({
      description,
      calories,
      serving: "1 portion",
      nutrients: { protein: 2 },
      estimated: true,
    })),
  });
  await page.goto("/");
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await click("Regulars");
  await click("Review foods");
  for (const name of ["Cereal", "Banana", "Almond milk"])
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("regular.png") });
  // The server saves the meal but the phone never hears back.
  const ids: string[] = [];
  await page.route("**/v1/log_items", async (route) => {
    ids.push(route.request().postDataJSON().id);
    if (ids.length === 2)
      return route.fulfill({ status: 429, json: { error: "Slow down." } });
    const response = await route.fetch();
    if (ids.length === 1) await route.abort("connectionfailed");
    else await route.fulfill({ response });
  });
  await click("Log 3 foods");
  await expect(page.getByText(/Connection lost/).first()).toBeVisible();
  // It may be saved already, so a retry has to be the same request.
  const meal = page.getByRole("button", {
    name: "Meal, Breakfast",
    exact: true,
  });
  await expect(meal).toBeDisabled();
  // A rejected retry says nothing about the first request.
  await click("Log 3 foods");
  await expect(page.getByText("Slow down.").first()).toBeVisible();
  await expect(meal).toBeDisabled();
  await click("Log 3 foods");
  await expect(page.getByRole("button", { name: "Log 3 foods" })).toHaveCount(
    0,
  );
  expect(ids).toEqual([ids[0], ids[0], ids[0]]);
  const after = await read();
  const added = after.entries.filter(
    (e: { id: string }) =>
      !before.entries.some((b: { id: string }) => b.id === e.id),
  );
  expect(added.map((e: { description: string }) => e.description)).toEqual([
    "Cereal",
    "Banana",
    "Almond milk",
  ]);
  expect(added.every((e: { slotId: string }) => e.slotId === "breakfast")).toBe(
    true,
  );
  expect(after.calories).toBe(before.calories + 285);
  // The saved diary with its list of foods still opens offline.
  await page.route("**/v1/today", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("Cereal", { exact: true }).first()).toBeVisible();
  for (const e of added)
    await post("remove_meal", { id: e.id, revision: e.revision });
  await post("remove_saved", { name: "Usual breakfast" });
});
test("a usual slot applies to its own regular, not the next one tapped", async ({
  page,
  request,
}) => {
  const headers = { authorization: "Bearer demo" };
  const post = (action: string, data: unknown) =>
    request.post("/v1/" + action, { headers, data });
  const usual = { Early: "breakfast", Late: "dinner" };
  for (const [name, slotId] of Object.entries(usual))
    await post("save_items", {
      name,
      slotId,
      items: [
        {
          description: name + " food",
          serving: "1",
          calories: 10,
          nutrients: {},
          estimated: false,
        },
      ],
    });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const chosen = (name: string) =>
    expect(button("Meal, " + name)).toBeVisible();
  const pick = async (name: string) => {
    await page.getByRole("button", { name: /^Meal, / }).click();
    await page.getByRole("radio", { name, exact: true }).click();
  };
  await button("＋  Quick add").click();
  await button("Early").click();
  await chosen("Breakfast");
  await button("Late").click();
  await chosen("Dinner");
  // A slot someone picks stays put.
  await pick("Lunch");
  await button("Early").click();
  await chosen("Lunch");
  // So does choosing no slot at all.
  await pick("No slot");
  await button("Late").click();
  await chosen("No slot");
  for (const name of Object.keys(usual)) await post("remove_saved", { name });
});
