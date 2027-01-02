const meals = [
  {
    description: "Slow roasted salmon with lemon, dill and new potatoes",
    serving: "½ portion of the large family tray",
    calories: 1480,
    nutrients: {
      protein: 9,
      fiber: 1,
      carbohydrate: 3,
      fat: 15,
      vitaminD: 1.5,
    },
    estimated: true,
  },
  {
    description: "Wholegrain toast with peanut butter",
    serving: "2 slices",
    calories: 310,
    nutrients: { protein: 11, fiber: 4, carbohydrate: 28, saturatedFat: 12 },
    estimated: false,
  },
];
// With REMOVE, takes them out again, because the checks after this flow need an empty diary.
for (const [i, meal] of meals.entries()) {
  const id = "long-row-fixture-" + i;
  const remove = typeof REMOVE !== "undefined";
  const answer = http.post(
    "http://127.0.0.1:4187/v1/" + (remove ? "remove_meal" : "log_meal"),
    {
      headers: {
        authorization: "Bearer demo",
        "content-type": "application/json",
      },
      body: JSON.stringify(remove ? { id, revision: 1 } : { id, ...meal }),
    },
  );
  if (!answer.ok) throw Error("The fixture was refused: " + answer.status);
}
