import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../mobile/targets/widget/Lines.swift", import.meta.url),
  "utf8",
);
const lines = JSON.parse(source.split('"""')[1]);
const pace = readFileSync(
  new URL("../mobile/targets/widget/_shared/Pace.swift", import.meta.url),
  "utf8",
);
// The names as Header fills them in.
const names = Object.fromEntries(
  [...pace.matchAll(/case \.(\w+): return "([A-Z][^"]+)"/g)].map((match) => [
    match[1],
    match[2].toLowerCase(),
  ]),
);
const minimum = ["behind", "standout", "met"];
const maximum = ["near", "at", "over"];

// Every set of lines, with its place in the catalog.
function* sets(node = lines, path = []) {
  for (const [key, value] of Object.entries(node))
    if (Array.isArray(value)) yield { path, size: key, copy: value };
    else yield* sets(value, [...path, key]);
}
const all = [...sets()].flatMap(({ path, size, copy }) =>
  copy.map((text) => ({ path, size, text })),
);

test("every widget line is distinct, short enough and uses known names", () => {
  assert.equal(Object.keys(names).length, 13);
  assert.equal(new Set(all.map(({ text }) => text)).size, all.length);
  for (const { path, size, text } of all) {
    assert.ok(text.trim() && text === text.trim(), text);
    assert.ok(["morning", "long", "short", "fallback"].includes(size), size);
    const named = text.match(/\{[^}]*\}/g) ?? [];
    const general = path.includes("any");
    if (path[0] === "pairs") {
      assert.equal(size, "long", text);
      // A pair names both goals, so a widget that hides one still makes sense.
      if (general) assert.deepEqual(named.sort(), ["{goal2}", "{goal}"]);
      else
        for (const goal of path.at(-1).split("/"))
          assert.ok(text.toLowerCase().includes(names[goal]), text);
    } else if (path[0] === "slot") {
      assert.match(text, /\blog\b/i);
      assert.deepEqual(named, size === "fallback" ? [] : ["{slot}"]);
    } else if (path[0] === "goals" && general) {
      assert.deepEqual(named, ["{goal}"], text);
    } else assert.deepEqual(named, [], text);
    if (!named.length)
      assert.ok(
        text.length <= (["morning", "long"].includes(size) ? 40 : 18),
        text,
      );
  }
});

test("every state has a line, and a plain one names any nutrient", () => {
  for (const state of [...minimum, ...maximum])
    for (const name of Object.values(names))
      assert.ok(
        lines.goals.any[state].short.every(
          (text) => text.replace("{goal}", name).length <= 40,
        ),
      );
  // A fallback fits a small widget with every name. Other plain lines may be too wide there
  // for a long name, and then the widget says nothing.
  for (const state of ["met", "over"])
    for (const name of Object.values(names))
      assert.ok(
        lines.goals.any[state].fallback.some(
          (text) => text.replace("{goal}", name).length <= 18,
        ),
        `${state} ${name}`,
      );
  for (const [goal, states] of Object.entries(lines.goals)) {
    assert.ok(goal === "any" || names[goal], goal);
    for (const state of Object.keys(states))
      assert.ok([...minimum, ...maximum].includes(state), state);
  }
  for (const goal of ["protein", "fiber"])
    for (const state of minimum)
      assert.ok(lines.goals[goal][state].short.length);
  // Otherwise VoiceOver, which goes on with the protein pace, would sound like it means protein.
  for (const state of ["near", "at"])
    for (const copy of Object.values(lines.goals.calories[state]))
      for (const text of copy) assert.match(text, /calorie/i);
  assert.ok(lines.all.met.short.length);
  for (const part of ["morning", "afternoon", "evening"])
    assert.ok(lines.empty[part].long.length);
  // Two nutrients with the longest names still get a line that names both.
  for (const [first, second] of [
    ["met", "behind"],
    ["met", "met"],
    ["over", "met"],
  ])
    assert.ok(
      lines.pairs[first][second].any.long.some(
        (text) =>
          text
            .replace("{goal}", names.saturatedFat)
            .replace("{goal2}", names.carbohydrate).length <= 40,
      ),
    );
});

test("the widget has no greetings, filler or blanket reassurance", () => {
  for (const { text } of all)
    assert.doesNotMatch(
      text,
      /\b(hello|hi|hey|good (morning|afternoon|evening)|no rush|no hurry|own pace|calm|weight|gold star|high fives?|spreadsheet|moving (right )?along|in progress|on track|nothing to report|no news)\b/i,
    );
});

test("only the Home Screen widgets leave out the plus after a total", () => {
  const amounts = (path) =>
    readFileSync(
      new URL(`../mobile/targets/${path}`, import.meta.url),
      "utf8",
    ).match(/\bt\.amounts(\(.*?\))?/g);
  assert.deepEqual(amounts("widget/Widget.swift"), [
    "t.amounts(plus: false)",
    "t.amounts(plus: false)",
  ]);
  assert.deepEqual(amounts("watch/TodayWatch.swift"), ["t.amounts"]);
  assert.deepEqual(amounts("watchface/Complications.swift"), ["t.amounts"]);
});
