import assert from "node:assert/strict";
import { test } from "node:test";
import { brief, options } from "../scripts/codex-review.mjs";

test("Codex reviews read-only and without connected tools", () => {
  const line = options("/tmp/today", "/tmp/report.md").join(" ");
  for (const flag of [
    "--ignore-user-config",
    "--sandbox read-only",
    "--disable apps",
    "--disable plugins",
    'approval_policy="never"',
  ])
    assert.ok(line.includes(flag), flag);
});

test("Codex gets the request and test plan, not earlier conclusions", () => {
  const body =
    "For #7. Adds a goal.\n## Approach\nSmall.\n## Test plan\nTry zero.\n## Review\n- review-behavior: nothing\n## Not tested\nA phone";
  const text = brief(
    { title: "Goals", body },
    [{ number: 7, title: "Need a goal", body: "Because." }],
    "origin/main",
  );
  for (const part of ["Adds a goal", "Try zero", "Because.", "origin/main..."])
    assert.ok(text.includes(part), part);
  for (const part of ["review-behavior", "A phone", "Small."])
    assert.ok(!text.includes(part), part);
});
