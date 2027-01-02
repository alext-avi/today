import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  android,
  casesIn,
  exitCode,
  markdown,
  reachable,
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
    android: true,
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

test("every suite that a change can choose has cases", () => {
  for (const suite of suites) assert.ok(casesIn([suite]).length, suite);
  assert.ok(casesIn(["smoke"]).length < casesIn(suites).length);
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
    for (const food of steps.matchAll(/^field Food = (.*)$/gm))
      assert.match(food[1], /^\{test\} /, id);
    // A goal or meal is only ever saved after "changes".
    const save = lines.findIndex((l) => /^tap (Log meal|Save goals)$/.test(l));
    if (save >= 0) assert.ok(lines.indexOf("changes") < save, id);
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
  const text = script(["meal", "widget"], 10000, two);
  assert.match(text, /^case meal\nset test = Test 10000\n/);
  assert.match(text, /^case widget\nset test = Test 10001$/m);
  // Its name and what it kept come back, and only its clean-up runs.
  const first = recovery(
    text,
    "@@ case meal\n@@ keep test = Test 10000\n@@ keep calories = 1,240\n@@ changes",
  );
  assert.equal(
    first,
    "case recover-meal\nset test = Test 10000\nset calories = 1,240\nchanges\nfinally\nremove {test}",
  );
  const next = [first, text].join("\n");
  assert.equal(recovery(next, ""), first);
  assert.equal(
    recovery(
      next,
      "@@ case recover-meal\n@@ keep test = Test 10000\n@@ keep calories = 1,240\n@@ changes",
    ),
    first,
  );
  assert.equal(
    recovery(next, "@@ case recover-meal\n@@ changes\n@@ clean"),
    "",
  );
  assert.equal(recovery(text, passed), "");
  assert.equal(recovery(text, "@@ case meal\n@@ step read calories = *"), "");
});

test("nothing turns on Airplane Mode while the Mac reaches the phone over Wi-Fi", () => {
  for (const [id, { steps, cable }] of Object.entries(cases))
    assert.equal(!!cable, /^turn Airplane Mode = on$/m.test(steps), id);
  const ids = ["lifecycle-background", "lifecycle-offline"];
  const [run, away] = reachable(ids, false);
  assert.deepEqual(run, ["lifecycle-background"]);
  assert.deepEqual(
    away.map((c) => [c.id, c.status]),
    [["lifecycle-offline", "unavailable"]],
  );
  assert.deepEqual(reachable(ids, true), [ids, []]);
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

test("Android says what is missing, and runs its flow once it can", () => {
  const status = (options) =>
    android(["meal", "widget"], options, two).cases.map((c) => [
      c.status,
      c.reason,
    ]);
  const never = () => assert.fail("It ran");
  const missing = "the Android app isn't on this branch";
  assert.deepEqual(status({ scripts: {}, emulator: true, run: never }), [
    ["unavailable", missing],
    ["unavailable", missing],
  ]);
  const scripts = { "test:android": "x" };
  assert.match(
    status({ scripts, emulator: false, run: never })[0][1],
    /emulator isn't running/,
  );
  const other = ["unavailable", "not written for Android yet"];
  assert.deepEqual(status({ scripts, emulator: true, run: () => true }), [
    ["passed", undefined],
    other,
  ]);
  const [failed] = status({ scripts, emulator: true, run: () => false });
  assert.equal(failed[0], "failed");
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
