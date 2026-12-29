import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { test } from "node:test";
import { answer, options } from "../scripts/antigravity-review.mjs";

test("Antigravity's agents only read files, and never in the home folder", () => {
  const args = options("review-docs", "Look");
  const { permissions } = JSON.parse(args[args.indexOf("--settings") + 1]);
  assert.deepEqual(permissions.deny, [`read_file(${homedir()})`]);
  assert.ok(!args.includes("--dangerously-skip-permissions"));
  for (const name of ["review-docs", "review-screens"]) {
    const file = new URL(`../.agents/agents/${name}.md`, import.meta.url);
    assert.match(
      readFileSync(file, "utf8"),
      /\ntools:\n {2}- read_file\nexcludeDefaultComponents: true\n---\n/,
    );
  }
});

test("a report has no local paths, and a failed run is not a report", () => {
  const json = (value) => JSON.stringify({ status: "SUCCESS", ...value });
  assert.equal(
    answer(
      json({ response: "[a](file:///t/today/a.ts) and /t/today/b.ts\n" }),
      "/t/today",
    ),
    "[a](a.ts) and b.ts",
  );
  for (const bad of ["", json({}), json({ response: " " })])
    assert.throws(() => answer(bad, "/t/today"));
  assert.throws(
    () => answer('{"status":"ERROR","error":"No quota"}', "/t/today"),
    /No quota/,
  );
});
