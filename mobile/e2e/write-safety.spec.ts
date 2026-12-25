import { test, expect } from "@playwright/test";

test("concurrent diary edit cannot replace a regular and malformed cache recovers offline", async ({
  page,
  request,
}) => {
  const headers = { authorization: "Bearer demo" };
  const post = async (action: string, data: object) => {
    const result = await request.post("/v1/" + action, { headers, data });
    expect(result.ok()).toBeTruthy();
    return result.json();
  };
  const food = {
    description: "Test toast",
    serving: "1 slice",
    calories: 100,
    protein: 4,
    estimated: true,
  };
  const id = "test-stale-01";
  await post("save_meal", { ...food, name: "Standard", calories: 800 });
  await post("log_meal", { ...food, id });
  await page.goto("/");
  await page.getByText(food.description, { exact: true }).click();
  await page.getByLabel(/Save as a favorite/).fill("Standard");
  await post("update_meal", { ...food, id, revision: 1, calories: 200 });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  const d = await (await request.get("/v1/today", { headers })).json();
  expect(
    d.saved.find((f: { name: string }) => f.name === "Standard").calories,
  ).toBe(800);
  expect(d.entries.find((e: { id: string }) => e.id === id).calories).toBe(200);
  d.entries[0].description = { invalid: true };
  await page.evaluate(
    (data) => localStorage.setItem("today", JSON.stringify(data)),
    d,
  );
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await page.route("**/v1/today", (r) => r.abort("internetdisconnected"), {
    times: 1,
  });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Refresh today" }).click();
  await expect(page.getByText(food.description, { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
