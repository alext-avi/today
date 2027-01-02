import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  android,
  areas,
  exitCode,
  markdown,
  notAvailable,
  phone,
  recovery,
  results,
  script,
  suites,
  suitesFor,
  unavailable,
} from "../scripts/regression.mjs";
import { cases } from "../scripts/phone/cases.mjs";

const two = {
  meal: {
    title: "A meal",
    suites: ["smoke"],
    steps: "read calories = *\nchanges\ntap Log\nfinally\nremove {test}",
  },
  widget: { title: "A widget", suites: ["widgets"], steps: "need Calories" },
};
const line = (result) =>
  `Test Case '-[Phone.Steps testSteps]' ${result} (12.300 seconds).`;
const passed = `@@ case meal
@@ keep test = Test 10000
@@ step read calories = *
@@ keep calories = 1,240
@@ step changes
@@ changes
@@ step time widget = {calories}
@@ time 9283 widget
@@ passed
@@ cleanup
@@ step remove {test}
@@ clean
${line("passed")}`;

test("a change chooses the suites for what it touches", () => {
  assert.deepEqual(suitesFor(["README.md", "worker/diary.ts"]), []);
  assert.deepEqual(
    suitesFor(["mobile/e2e/diary.spec.ts", "mobile/.maestro/diary.yaml"]),
    [],
  );
  assert.deepEqual(suitesFor(["mobile/app.json"]), ["smoke"]);
  assert.deepEqual(suitesFor(["mobile/targets/widget/Widget.swift"]), [
    "smoke",
    "widgets",
  ]);
  assert.deepEqual(suitesFor(["mobile/health.ts"]), [
    "smoke",
    "widgets",
    "health",
    "siri",
  ]);
  assert.deepEqual(suitesFor(["scripts/phone/Steps.swift"]), suites);
});

test("a change can choose only suites that exist, and all of them", () => {
  const named = new Set(areas.flatMap(([, names]) => names));
  assert.deepEqual([...named].sort(), [...suites].sort());
  assert.deepEqual(suitesFor(["mobile/App.tsx"]), [
    "smoke",
    "diary",
    "targets",
    "lifecycle",
    "accessibility",
  ]);
});

test("every step in a case is one that the phone knows, and clean-up can find its meals", () => {
  const swift = readFileSync(
    new URL("../scripts/phone/Steps.swift", import.meta.url),
    "utf8",
  );
  const known = new Set(
    [...swift.matchAll(/^ {4}case ((?:"\w+"(?:, )?)+):/gm)].flatMap((m) =>
      m[1].match(/\w+/g),
    ),
  );
  for (const [id, { steps }] of Object.entries(cases)) {
    const lines = steps.split("\n");
    for (const step of lines)
      assert.ok(
        known.has(step.split(" ")[0]) || /^(while .+|end|finally)$/.test(step),
        `${id}: ${step}`,
      );
    assert.equal(
      lines.filter((l) => l.startsWith("while ")).length,
      lines.filter((l) => l === "end").length,
      id,
    );
    assert.equal(lines.includes("changes"), lines.includes("finally"), id);
    // Until then, the app shows its saved copy, which can hide a change.
    assert.doesNotMatch(
      steps,
      /^quit (com\.alexanderjthomas\.today)\nopen \1\n(?!patience 30\nsee diary-current$)/m,
      id,
    );
    // It may run on a later day, when the totals are different.
    assert.doesNotMatch(
      steps.split(/^finally$/m)[1] ?? "",
      /^see \{(?!test\})/m,
      id,
    );
    for (const food of steps.matchAll(/^field Food = (.*)$/gm))
      assert.match(food[1], /^\{test\} /, id);
    // A goal or meal is only ever saved after "changes".
    const save = lines.findIndex((l) => /^tap (Log meal|Save goals)$/.test(l));
    if (save >= 0) assert.ok(lines.slice(0, save).includes("changes"), id);
  }
});

test("each outcome keeps its own name", () => {
  const log = `${passed}
@@ case widget
@@ step need Calories
@@ skipped
${line("skipped")}`;
  assert.deepEqual(results(["meal", "widget"], log, two), [
    {
      id: "meal",
      title: "A meal",
      status: "passed",
      seconds: 12,
      times: { widget: 9.283 },
    },
    {
      id: "widget",
      title: "A widget",
      status: "skipped",
      reason: "the phone doesn't have: Calories",
      seconds: 12,
    },
  ]);
  const cut = results(["meal", "widget"], "@@ case meal\n@@ step tap Log", two);
  assert.deepEqual(
    cut.map((c) => c.status),
    ["interrupted", "interrupted"],
  );
});

test("a failure names its step as written, without what was on the phone", () => {
  const log = `@@ case meal
@@ keep calories = 1,240
@@ changes
@@ step see {calories+120} / *
Steps.swift:9: error: failed - Not on the screen: see {calories+120} / *
@@ cleanup
@@ step remove {test}
@@ clean
${line("failed")}`;
  const [result] = results(["meal"], log, two);
  assert.equal(result.reason, "at: see {calories+120} / *");
  assert.equal(result.left, undefined);
  assert.doesNotMatch(JSON.stringify(result), /1,240/);
});

test("a case that passed but didn't clean up fails the run", () => {
  const log = `@@ case meal
@@ changes
@@ passed
@@ cleanup
@@ step remove {test}
${line("failed")}`;
  const [result] = results(["meal"], log, two);
  assert.equal(result.status, "passed");
  assert.equal(result.left, true);
  assert.equal(exitCode({ platforms: [{ cases: [result] }] }), 1);
});

test("an interrupted run is cleaned up by the next, and by the one after if that stops too", () => {
  const text = script(["meal", "widget"], 10000, "2027-01-02", two);
  assert.match(
    text,
    /^case meal\nset test = Test 10000\nset day = 2027-01-02\n/,
  );
  assert.match(text, /^case widget\nset test = Test 10001$/m);
  // Its name and what it kept come back, and only its clean-up runs.
  const first = recovery(
    text,
    "@@ case meal\n@@ keep test = Test 10000\n@@ keep calories = 1,240\n@@ changes",
  );
  assert.equal(
    first,
    "case recover-meal-10000\nset test = Test 10000\nset calories = 1,240\nchanges\nfinally\nremove {test}",
  );
  const next = [first, text].join("\n");
  assert.equal(recovery(next, ""), first);
  assert.equal(
    recovery(
      next,
      "@@ case recover-meal-10000\n@@ keep test = Test 10000\n@@ keep calories = 1,240\n@@ changes",
    ),
    first,
  );
  assert.equal(
    recovery(next, "@@ case recover-meal-10000\n@@ changes\n@@ clean"),
    "",
  );
  assert.equal(recovery(text, passed), "");
  assert.equal(recovery(text, "@@ case meal\n@@ step read calories = *"), "");
});

test("nothing turns on Airplane Mode while the Mac reaches the phone over Wi-Fi", () => {
  for (const [id, { steps, cable }] of Object.entries(cases))
    assert.equal(!!cable, /^turn Airplane Mode = on$/m.test(steps), id);
});

test("something that didn't run is never counted as passed", () => {
  const code = (...statuses) =>
    exitCode({
      platforms: [{ cases: statuses.map((status) => ({ status })) }],
    });
  assert.equal(code("passed", "skipped"), 0);
  assert.equal(code("passed", "unavailable"), 3);
  assert.equal(code("passed", "interrupted"), 3);
  assert.equal(code("unavailable", "failed"), 1);
});

// A phone that keeps what it was told, with a log for each run.
function fake({ wired = true, old, logs = [], day = "2027-01-02" } = {}) {
  const tools = {
    number: 10000,
    day,
    ran: [],
    saved: old,
    connected: () => ({ device: "iPhone", wired }),
    build: () => true,
    run(text) {
      tools.ran.push(text);
      return (tools.saved.log = logs.shift() ?? "");
    },
    journal: {
      read: () => tools.saved,
      write: (text) => (tools.saved = { text, log: "" }),
      remove: () => (tools.saved = undefined),
    },
  };
  return tools;
}
const meal = Object.keys(cases)[0];
const offline = "lifecycle-offline";
const cut = `@@ case ${meal}\n@@ keep test = Test 10000\n@@ keep day = 2027-01-02\n@@ changes`;

test("a phone on Wi-Fi is never sent the offline case", () => {
  const wireless = fake({ wired: false });
  const { cases: found } = phone([meal, offline], true, wireless);
  assert.doesNotMatch(wireless.ran.join(), /Airplane Mode = on/);
  assert.equal(found.find((c) => c.id === offline).status, "unavailable");
  const alone = fake({ wired: false });
  phone([offline], true, alone);
  assert.deepEqual(alone.ran, []);
  const cabled = fake();
  phone([offline], true, cabled);
  assert.match(cabled.ran[0], /Airplane Mode = on/);
});

test("the next run finishes what a cut-off one left, and then forgets it", () => {
  const tools = fake({ logs: [cut] });
  phone([meal], true, tools);
  assert.ok(tools.saved);
  const id = `recover-${meal}-10000`;
  // Cut off again before its turn came, then cleaned up.
  const again = fake({
    old: tools.saved,
    logs: [
      "",
      `@@ case ${id}\n@@ keep test = Test 10000\n@@ changes\n@@ clean`,
    ],
  });
  assert.match(phone([meal], true, again).left, /failed/);
  assert.match(again.ran[0], new RegExp(`^case ${id}\n`));
  assert.ok(again.saved);
  // Nothing new starts until then: a case could read a goal that wasn't put back.
  assert.equal(again.ran.length, 1);
  assert.equal(phone([meal], true, again).left, undefined);
  assert.match(again.ran[1], new RegExp(`^case ${id}\n`));
  assert.equal(again.saved, undefined);
});

test("a phone that waits for its passcode is unavailable, and keeps the last run's record", () => {
  const waits = "Timed out while enabling automation mode.";
  const [found] = phone([meal], true, fake({ logs: [waits] })).cases;
  assert.equal(found.status, "unavailable");
  assert.match(found.reason, /passcode/);
  const old = { text: script([meal], 10000, "2027-01-02"), log: cut };
  const tools = fake({ old, logs: [waits] });
  const later = phone([meal], true, tools);
  assert.match(later.cases[0].reason, /passcode/);
  assert.match(later.left, /still waiting/);
  assert.match(tools.saved.text, /^case recover-/);
  // A case that had started keeps its own result.
  const begun = phone([meal], true, fake({ logs: [`${cut}\n${waits}`] }));
  assert.equal(begun.cases[0].status, "interrupted");
  assert.ok(begun.cases[0].left);
});

test("a meal from a day that is over is reported, however many runs the clean-up takes", () => {
  const id = `recover-${meal}-10000`;
  const tools = fake({
    day: "2027-01-03",
    old: { text: script([meal], 10000, "2027-01-02"), log: cut },
    logs: ["", `@@ case ${id}\n@@ changes\n@@ clean`],
  });
  assert.match(phone([meal], true, tools).left, /2027-01-02.* failed/);
  assert.match(phone([meal], true, tools).left, /2027-01-02/);
  assert.equal(tools.saved, undefined);
  assert.equal(phone([meal], true, tools).left, undefined);
});

test("each run has calories of its own for Apple Health", () => {
  const of = (number) => script(["health-export"], number, "2027-01-02");
  assert.match(of(10000), /^see \{calories\+500\} /m);
  assert.match(of(10000), /^time .* = 500, \*$/m);
  assert.match(of(10001), /^gone 501, \*$/m);
});

test("a cut-off run whose log is gone is reported", () => {
  const text = script([meal], 10000, "2027-01-02");
  const gone = fake({ old: { text } });
  assert.match(phone([meal], true, gone).left, /log is gone/);
  // A clean-up that never had its turn doesn't need the log.
  const waiting = fake({ old: { text: recovery(text, cut) } });
  phone([meal], true, waiting);
  assert.match(waiting.ran[0], /^case recover-/);
});

test("a build that fails runs nothing and keeps the last run's record", () => {
  const old = { text: script([meal], 10000, "2027-01-02"), log: cut };
  const tools = { ...fake(), build: () => false };
  tools.journal.read = () => old;
  const { cases: found, left } = phone([meal], false, tools);
  assert.equal(found[0].status, "unavailable");
  assert.match(left, /still waiting/);
  assert.deepEqual(tools.ran, []);
});

test("phone.py's reason reaches the report, and Android is never a pass", () => {
  assert.equal(
    notAvailable("x\nPHONE NOT AVAILABLE: its screen is locked.\n"),
    "its screen is locked",
  );
  assert.equal(notAvailable("Running 2 cases on the phone.\n"), undefined);
  assert.equal(exitCode({ platforms: [android([meal])] }), 3);
});

test("the report says which device and commit, and every reason", () => {
  const text = markdown({
    commit: "0123456789abcdef",
    dirty: true,
    suites: ["smoke"],
    platforms: [
      {
        device: "iPhone XS Max (physical), iOS 18.7",
        cases: results(["meal"], passed, two),
      },
      {
        device: "Android emulator",
        cases: unavailable(["meal"], "no | emulator", undefined, two),
      },
    ],
  });
  assert.match(text, /012345678 with local changes: smoke/);
  assert.match(text, /\| A meal \| passed; widget: 9\.3 s \| 12 \|/);
  assert.match(text, /unavailable; no \\\| emulator/);
  assert.doesNotMatch(text, /1,240/);
});
